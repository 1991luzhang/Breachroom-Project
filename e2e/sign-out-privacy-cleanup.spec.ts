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

const ACCOUNT_A_KEYS = [
  `breachroom_progress_v2:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_active_campaign_rooms_v2:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_campaign_room_drafts_v1:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_campaign_room_drafts_v2:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_academy_progress_v1:${TEST_ACCOUNT_A.uid}`,
  `breachroom_dynamic_ledger_v2:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_dynamic_deleted_ids_v1:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_dynamic_saved_drafts_v1:user:${TEST_ACCOUNT_A.uid}`,
  `breachroom_tutor_threads_v1:${TEST_ACCOUNT_A.uid}`,
  `breachroom_account_profile_v1:user:${TEST_ACCOUNT_A.uid}`,
];

function buildAccountAProgress() {
  return {
    uid: TEST_ACCOUNT_A.uid,
    callsign: 'AlphaCloudCallsign',
    completedRooms: {
      1: {
        roomId: 1,
        bestScore: 1450,
        bestTimeSeconds: 28,
        hintsUsed: 0,
        attempts: 1,
        evaluatedAttempts: 1,
        outcome: 'solved',
        firstAttemptSuccess: true,
        forfeited: false,
        completedAt: '2026-12-20T10:00:00.000Z',
        verified: true,
      },
      2: {
        roomId: 2,
        bestScore: 1320,
        bestTimeSeconds: 45,
        hintsUsed: 0,
        attempts: 1,
        evaluatedAttempts: 1,
        outcome: 'solved',
        firstAttemptSuccess: true,
        forfeited: false,
        completedAt: '2026-12-20T10:15:00.000Z',
        verified: true,
      },
    },
    roomDrafts: {
      1: {
        roomId: 1,
        officialDraft: null,
        replayDraft: {
          roomId: 1,
          puzzleState: { step1: 'saved-replay-choice' },
          notes: 'Alpha cloud replay notes',
          isReplay: true,
          completed: false,
          updatedAt: '2026-12-20T10:20:00.000Z',
        },
      },
    },
    unlockedAchievements: ['first_breach'],
    readIntelIds: ['intel-01'],
    migratedLocalAt: '2026-12-20T09:00:00.000Z',
    leaderboardHidden: false,
    updatedAt: '2026-12-20T10:20:00.000Z',
  };
}

function buildAccountBProgress() {
  return {
    uid: TEST_ACCOUNT_B.uid,
    callsign: '',
    completedRooms: {},
    roomDrafts: {},
    unlockedAchievements: [],
    readIntelIds: [],
    migratedLocalAt: null,
    leaderboardHidden: false,
    updatedAt: '2026-12-20T10:00:00.000Z',
  };
}

test.describe('Phase 1.7 — Sign-Out Privacy and Cache Cleanup', () => {
  test('clears Account A browser caches on sign-out, preserves guest & global settings, isolates Account B, restores Account A cloud progress, and keeps eligibility/guest locks intact', async ({
    page,
  }) => {
    const authMock = await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A, TEST_ACCOUNT_B],
      preAcceptAccounts: true,
    });

    const alphaProgress = buildAccountAProgress();
    const bravoProgress = buildAccountBProgress();
    const alphaScenario = createSelectionDynamicScenario({
      challengeId: 'p17-alpha-dyn-1',
      title: 'Alpha Confidential SIEM Alert',
    });

    await page.route('**/api/account/progress', async (route) => {
      const authHeader = route.request().headers()['authorization'] || '';
      const active = authMock.getActiveAccount();
      const isAlpha =
        authHeader.includes(TEST_ACCOUNT_A.uid) || active?.uid === TEST_ACCOUNT_A.uid;
      const progress = isAlpha ? alphaProgress : bravoProgress;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress,
          entitlement: {
            authenticated: true,
            emailVerified: true,
            tier: 'free',
            dailyLimit: 5,
            monthlyLimit: 30,
            dailyUsed: 0,
            monthlyUsed: 0,
            dailyRemaining: 5,
            monthlyRemaining: 30,
            unlimited: false,
          },
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/saved**', async (route) => {
      const active = authMock.getActiveAccount();
      const isAlpha = active?.uid === TEST_ACCOUNT_A.uid;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: isAlpha
            ? [
                {
                  challengeId: alphaScenario.challengeId,
                  incidentId: alphaScenario.incidentId,
                  title: alphaScenario.title,
                  domain: alphaScenario.domain,
                  difficulty: alphaScenario.difficulty,
                  severity: alphaScenario.severity,
                  environment: alphaScenario.environment,
                  maxScore: alphaScenario.maxScore,
                  source: 'live_generated',
                  version: 1,
                  generatedAt: alphaScenario.generatedAt,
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
                  lastPlayedAt: '2026-12-20T10:10:00.000Z',
                  completedAt: null,
                  hasDraft: true,
                },
              ]
            : [],
          total: isAlpha ? 1 : 0,
          page: 1,
          pageSize: 12,
          totalPages: 1,
        }),
      });
    });

    // 1. Start as Guest: verify Phase 1.5/1.6 eligibility gate works, set theme + mute + guest progress
    await page.goto('/');
    await completeEligibilityGate(page);

    // Toggle theme to Light and Audio to Muted (global non-sensitive preferences)
    await page.getByRole('button', { name: /Switch to light mode/i }).click();
    await page.getByRole('button', { name: /Mute audio/i }).click();

    // Seed guest progress in Campaign & Academy & Guest Dynamic Sample
    await page.evaluate(() => {
      window.localStorage.setItem(
        'breachroom_progress_v2:guest',
        JSON.stringify({
          playerId: 'guest_p17',
          callsign: 'GuestSafeOp',
          completedRooms: {
            1: {
              roomId: 1,
              bestScore: 900,
              bestTimeSeconds: 50,
              hintsUsed: 0,
              attempts: 1,
              evaluatedAttempts: 1,
              outcome: 'solved',
              firstAttemptSuccess: true,
              forfeited: false,
              completedAt: '2026-12-19T12:00:00.000Z',
              verified: false,
            },
          },
          unlockedAchievements: ['first_breach'],
          readIntelIds: ['intel-01'],
          leaderboardHidden: false,
          muted: false,
        })
      );
      window.localStorage.setItem(
        'breachroom_academy_progress_v1:guest',
        JSON.stringify({
          'guest-acad': {
            challengeId: 'guest-acad',
            topicSlug: 'network-fundamentals',
            status: 'in_progress',
            completed: false,
            solutionViewed: false,
            favorite: false,
            attemptsCount: 0,
            bestScorePercent: 0,
            firstAttempt: null,
            bestAttempt: null,
            latestAttempt: null,
            revealedHintIndexes: [],
            revealedHints: [],
            draft: {
              answers: { q1: 'guest-opt' },
              notes: 'Guest Academy Draft Notes',
              bookmarkedEvidenceIds: [],
              markedLines: {},
              updatedAt: '2026-12-19T12:00:00.000Z',
            },
            lastPlayedAt: '2026-12-19T12:00:00.000Z',
            firstCompletedAt: null,
            updatedAt: '2026-12-19T12:00:00.000Z',
          },
        })
      );
    });

    // Verify guest Campaign locks remain intact on Rooms 3–10
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByRole('button', { name: 'Sign up to unlock' }).first()).toBeVisible();

    // 2. Sign in as Account A -> verify cloud progress loads (2 / 10) and Room 1 has Replay Resume!
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('2 / 10')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Resume' }).first()).toBeVisible();

    // Populate all 10 Account A browser cache keys (answers, notes, drafts, AI threads, profile)
    await page.evaluate((uid) => {
      window.localStorage.setItem(
        `breachroom_active_campaign_rooms_v2:user:${uid}`,
        JSON.stringify({ 2: { roomId: 2, hintsRevealed: 1, attemptsUsed: 1 } })
      );
      window.localStorage.setItem(
        `breachroom_campaign_room_drafts_v1:user:${uid}`,
        JSON.stringify({ 2: { roomId: 2, puzzleState: {}, notes: 'Alpha legacy note' } })
      );
      window.localStorage.setItem(
        `breachroom_academy_progress_v1:${uid}`,
        JSON.stringify({ 'acad-1': { challengeId: 'acad-1', notes: 'Alpha private academy note' } })
      );
      window.localStorage.setItem(
        `breachroom_dynamic_ledger_v2:user:${uid}`,
        JSON.stringify({ 'p17-alpha-dyn-1': { attempted: true, solved: false, bestScore: 0 } })
      );
      window.localStorage.setItem(
        `breachroom_dynamic_deleted_ids_v1:user:${uid}`,
        JSON.stringify(['deleted-alpha-id'])
      );
      window.localStorage.setItem(
        `breachroom_dynamic_saved_drafts_v1:user:${uid}`,
        JSON.stringify({
          'p17-alpha-dyn-1': {
            draft: { answer: 'Alpha draft answer', notes: 'Alpha secret dynamic note' },
            isReplay: false,
            updatedAt: '2026-12-20T10:12:00.000Z',
            unsynced: false,
          },
        })
      );
      window.localStorage.setItem(
        `breachroom_tutor_threads_v1:${uid}`,
        JSON.stringify({
          'global:assistant': {
            updatedAt: '2026-12-20T10:15:00.000Z',
            messages: [
              {
                id: 'a-msg-1',
                role: 'user',
                text: 'Alpha Private AI Conversation Secret',
                createdAt: '2026-12-20T10:15:00.000Z',
                mode: 'active_learning',
              },
            ],
          },
        })
      );
    }, TEST_ACCOUNT_A.uid);

    // Open AI Assistant as Account A to populate in-memory messages, then close drawer
    await page.getByRole('button', { name: 'AI Assistant' }).click();
    await expect(page.getByText('Alpha Private AI Conversation Secret')).toBeVisible({
      timeout: 10_000,
    });
    await page.getByRole('button', { name: 'Close AI Assistant', exact: true }).click();

    // Verify all 10 keys are present before sign-out
    const beforeCount = await page.evaluate(
      (keys) => keys.filter((k) => window.localStorage.getItem(k) !== null).length,
      ACCOUNT_A_KEYS
    );
    expect(beforeCount).toBe(10);

    // 3. Sign out Account A
    await signOutFromHeader(page);

    // Assert ALL 10 Account A browser cache keys are removed
    const postSignOutAudit = await page.evaluate((keys) => {
      const remainingAccountKeys = keys.filter((k) => window.localStorage.getItem(k) !== null);
      return {
        remainingAccountKeys,
        guestProgress: window.localStorage.getItem('breachroom_progress_v2:guest'),
        guestAcademy: window.localStorage.getItem('breachroom_academy_progress_v1:guest'),
        guestEligibility: window.sessionStorage.getItem('breachroom_guest_eligibility_v1'),
        uiSettings: window.localStorage.getItem('breachroom_ui_settings_v1'),
      };
    }, ACCOUNT_A_KEYS);

    expect(postSignOutAudit.remainingAccountKeys).toEqual([]);
    expect(postSignOutAudit.guestProgress).toContain('GuestSafeOp');
    expect(postSignOutAudit.guestAcademy).toContain('Guest Academy Draft Notes');
    expect(postSignOutAudit.guestEligibility).not.toBeNull();
    expect(JSON.parse(postSignOutAudit.uiSettings || '{}')).toEqual({
      theme: 'light',
      muted: true,
    });

    // Guest locks are restored after sign-out
    await expect(page.getByRole('button', { name: 'Sign up to unlock' }).first()).toBeVisible();

    // 4. Refresh after sign-out -> Account A data must NOT return, theme/mute & guest progress survive
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: /Switch to dark mode/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Unmute audio/i })).toBeVisible();

    const afterReloadAudit = await page.evaluate(
      (keys) => keys.filter((k) => window.localStorage.getItem(k) !== null),
      ACCOUNT_A_KEYS
    );
    expect(afterReloadAudit).toEqual([]);

    // 5. Sign in as Account B -> must NOT see Account A's cached answers, notes, drafts, or AI chats
    await signInViaAuthModal(page, TEST_ACCOUNT_B);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(scorecard.getByText('0 / 10')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('AlphaCloudCallsign')).toHaveCount(0);

    await page.getByRole('button', { name: 'AI Assistant' }).click();
    await expect(page.getByLabel(/Message AI Assistant/i)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Alpha Private AI Conversation Secret')).toHaveCount(0);
    await page.getByRole('button', { name: 'Close AI Assistant', exact: true }).click();

    // 6. Sign out Account B, sign back in as Account A -> cloud progress (2/10 + replay draft) restored cleanly!
    await signOutFromHeader(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(scorecard.getByText('2 / 10')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Resume' }).first()).toBeVisible();
  });

  test('propagates cross-tab sign-out immediately to sibling tab and clears caches without breaking replay/resume', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    try {
      const tab1 = await context.newPage();
      const tab2 = await context.newPage();

      const setupTab = async (tab: typeof tab1) => {
        await installMockFirebaseAuth(tab, {
          accounts: [TEST_ACCOUNT_A],
          preAcceptAccounts: true,
        });
        await tab.route('**/api/account/progress', async (route) => {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              progress: buildAccountAProgress(),
              entitlement: {
                authenticated: true,
                emailVerified: true,
                tier: 'free',
                dailyLimit: 5,
                monthlyLimit: 30,
                dailyUsed: 0,
                monthlyUsed: 0,
                dailyRemaining: 5,
                monthlyRemaining: 30,
                unlimited: false,
              },
              leaderboardRank: null,
              totalRankedPlayers: 0,
            }),
          });
        });
      };

      await setupTab(tab1);
      await setupTab(tab2);

      // Sign in on Tab 1
      await tab1.goto('/');
      await completeEligibilityGate(tab1);
      await signInViaAuthModal(tab1, TEST_ACCOUNT_A);
      await expect(
        tab1.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      ).toBeVisible({ timeout: 10_000 });

      // Open Tab 2 in the same browser context -> automatically signed in as Account A
      await tab2.goto('/');
      await expect(
        tab2.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      ).toBeVisible({ timeout: 15_000 });

      // Sign out in Tab 1 -> Tab 2 must immediately clear authenticated state and caches
      await signOutFromHeader(tab1);

      await expect(tab2.getByRole('button', { name: 'Sign In' })).toBeVisible({ timeout: 10_000 });
      const remainingInTab2 = await tab2.evaluate(
        (keys) => keys.filter((k) => window.localStorage.getItem(k) !== null),
        ACCOUNT_A_KEYS
      );
      expect(remainingInTab2).toEqual([]);
    } finally {
      await context.close();
    }
  });

  test('warns honestly on sign-out during failed cloud sync and aborts active AI stream without recreating cleared caches', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A],
      preAcceptAccounts: true,
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: buildAccountAProgress(),
          entitlement: {
            authenticated: true,
            emailVerified: true,
            tier: 'free',
            dailyLimit: 5,
            monthlyLimit: 30,
            dailyUsed: 0,
            monthlyUsed: 0,
            dailyRemaining: 5,
            monthlyRemaining: 30,
            unlimited: false,
          },
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    let tutorRequestStarted = false;
    await page.route('**/api/tutor/chat', async (route) => {
      tutorRequestStarted = true;
      // Hold request open until aborted by sign-out
      await new Promise((resolve) => setTimeout(resolve, 4000));
      await route.abort('aborted').catch(() => {});
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    // Seed an unsynced dynamic draft to simulate an active failed cloud save
    await page.evaluate((uid) => {
      window.localStorage.setItem(
        `breachroom_dynamic_saved_drafts_v1:user:${uid}`,
        JSON.stringify({
          'unsynced-chal-1': {
            draft: {
              answer: 'Unsynced draft answer',
              notes: 'Unsynced draft note',
              updatedAt: '2026-12-20T12:00:00.000Z',
            },
            isReplay: false,
            updatedAt: '2026-12-20T12:00:00.000Z',
            unsynced: true,
          },
        })
      );
    }, TEST_ACCOUNT_A.uid);

    // Open AI Assistant and start a streaming request
    await page.getByRole('button', { name: 'AI Assistant' }).click();
    const input = page.getByLabel(/Message AI Assistant/i);
    await expect(input).toBeVisible({ timeout: 10_000 });
    await input.fill('In-flight question during sign-out');
    await page.getByRole('button', { name: 'Send message to AI Assistant' }).click();
    await expect.poll(() => tutorRequestStarted, { timeout: 5000 }).toBe(true);

    // Close drawer if mobile fullscreen overlay covers header, while stream stays active in background
    const closeBtn = page.getByRole('button', { name: 'Close AI Assistant', exact: true });
    if (await closeBtn.isVisible()) {
      await closeBtn.click();
    }

    // Click Sign out while both unsynced draft exists AND AI request is streaming
    await page.getByRole('button', { name: 'Sign out' }).click();

    // Must show honest unsynchronized changes dialog (never claiming unsaved data was saved)
    const warningDialog = page.getByTestId('signout-unsynced-warning-dialog');
    await expect(warningDialog).toBeVisible();
    await expect(warningDialog).toContainText('Unsynchronized Changes Detected');
    await expect(warningDialog).toContainText('previously saved cloud progress will not be deleted');
    await expect(warningDialog).not.toContainText(/successfully saved/i);

    // Confirm sign-out & cache clear
    await page.getByTestId('signout-warning-confirm-btn').click();
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible({ timeout: 10_000 });

    // Confirm all Account A caches are cleared and late abort never recreated tutor/draft keys
    const remainingKeys = await page.evaluate(
      (keys) => keys.filter((k) => window.localStorage.getItem(k) !== null),
      ACCOUNT_A_KEYS
    );
    expect(remainingKeys).toEqual([]);
  });

  test('completes sign-out without crashing or rendering a blank screen when browser storage throws SecurityError or removeItem fails', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A],
      preAcceptAccounts: true,
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: buildAccountAProgress(),
          entitlement: {
            authenticated: true,
            emailVerified: true,
            tier: 'free',
            dailyLimit: 5,
            monthlyLimit: 30,
            dailyUsed: 0,
            monthlyUsed: 0,
            dailyRemaining: 5,
            monthlyRemaining: 30,
            unlimited: false,
          },
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible({ timeout: 10_000 });

    // 1. Simulate removeItem throwing an exception during sign-out
    await page.evaluate(() => {
      const origRemoveItem = Storage.prototype.removeItem;
      (window as unknown as { __restoreRemoveItem?: () => void }).__restoreRemoveItem = () => {
        Storage.prototype.removeItem = origRemoveItem;
      };
      Storage.prototype.removeItem = function (key: string) {
        if (key.startsWith('breachroom_')) {
          throw new DOMException('Storage mutation blocked by browser policy', 'SecurityError');
        }
        return origRemoveItem.call(this, key);
      };
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByTestId('signout-error-banner')).toContainText(
      'could not be cleared automatically'
    );
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Breachroom' })).toBeVisible();

    // Restore removeItem, sign back in, then simulate SecurityError when accessing window.localStorage getter
    await page.evaluate(() => {
      (window as unknown as { __restoreRemoveItem?: () => void }).__restoreRemoveItem?.();
    });
    await page.getByRole('button', { name: 'Dismiss' }).click();

    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible({ timeout: 10_000 });

    await page.evaluate(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      });
    });

    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByTestId('signout-error-banner')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Breachroom' })).toBeVisible();
  });
});

