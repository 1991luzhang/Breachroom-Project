import { expect, test } from './helpers/testFixtures';
import {
  TEST_ACCOUNT_A,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
} from './helpers/breachroomFixtures';

test.describe('Save Progress Verification & Failure Recovery', () => {
  test('Campaign: shows pending cloud sync on HTTP 500, failed on quota exceeded, and recovers to Saved on retry', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    const entitlement = {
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
        body: JSON.stringify(entitlement),
      });
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'SaveVerifier',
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
                bestScore: 1000,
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
            roomDrafts: {},
          },
          entitlement,
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.route('**/api/campaign/rooms/*/session', async (route) => {
      const match = route.request().url().match(/\/rooms\/(\d+)\/session/);
      const roomId = match ? Number(match[1]) : 3;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: `e2e-save-session-room-${roomId}`,
          hintsRevealed: 0,
          revealedHints: [],
          mistakes: 0,
          attemptsUsed: 0,
          attemptsRemaining: 3,
          maxAttempts: 3,
          isReplay: false,
          finalizedRecord: null,
          roomDrafts: null,
        }),
      });
    });

    let draftStatus = 500;
    await page.route('**/api/campaign/rooms/*/draft', async (route) => {
      if (route.request().method() === 'PUT') {
        const body = route.request().postDataJSON() as Record<string, unknown> | null;
        await route.fulfill({
          status: draftStatus,
          contentType: 'application/json',
          body: JSON.stringify(
            draftStatus === 200
              ? {
                  roomId: 3,
                  drafts: {
                    official: {
                      roomId: 3,
                      puzzleState: body?.puzzleState ?? {},
                      notes: typeof body?.notes === 'string' ? body.notes : '',
                      isReplay: Boolean(body?.isReplay),
                      completed: Boolean(body?.completed),
                      hintsRevealed: 0,
                      attemptsUsed: 0,
                      updatedAt: new Date().toISOString(),
                    },
                  },
                  stale: false,
                  officialLocked: false,
                }
              : { error: 'Server failure' }
          ),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: /Campaign Mode|Enter Campaign/i }).first().click();
    await page.getByRole('button', { name: /Room 03|03.*Firewall|Enter Room/i }).first().click();

    const saveBtn = page.getByTestId('campaign-save-progress-btn');
    await expect(saveBtn).toBeVisible();

    const notes = page.getByLabel(/^Notes\b/i);
    await notes.fill('E2E persistence test note');
    await saveBtn.click();

    await expect(saveBtn).toHaveText(/Saved locally — cloud sync pending/);
    await expect(page.getByTestId('notebook-sync-status')).toHaveText(
      /Saved locally — cloud sync pending/
    );

    await page.evaluate(() => {
      const orig = Storage.prototype.setItem;
      (window as unknown as { __origSetItem?: typeof orig }).__origSetItem = orig;
      Storage.prototype.setItem = () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      };
    });

    await saveBtn.click();
    await expect(saveBtn).toHaveText(/Save failed — retry/);
    await expect(notes).toHaveValue('E2E persistence test note');

    await page.evaluate(() => {
      const win = window as unknown as { __origSetItem?: typeof Storage.prototype.setItem };
      if (win.__origSetItem) {
        Storage.prototype.setItem = win.__origSetItem;
      }
    });
    draftStatus = 200;
    await saveBtn.click();
    await expect(saveBtn).toHaveText(/^Saved$/);
  });

  test('Guest Campaign Room 01: saves locally as Saved, fails honestly when storage throws, and survives reload', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, { accounts: [] });
    await page.goto('/');
    await completeEligibilityGate(page);

    await page.getByRole('button', { name: /Campaign Mode|Enter Campaign/i }).first().click();
    await page.getByRole('button', { name: /Enter Room|Start|Resume/i }).first().click();

    const saveBtn = page.getByTestId('campaign-save-progress-btn');
    await expect(saveBtn).toBeVisible();

    const notes = page.getByLabel(/^Notes\b/i);
    await notes.fill('Guest room note persisted');
    await saveBtn.click();
    await expect(saveBtn).toHaveText(/^Saved$/);

    await page.evaluate(() => {
      const orig = Storage.prototype.setItem;
      (window as unknown as { __origSetItem?: typeof orig }).__origSetItem = orig;
      Storage.prototype.setItem = () => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      };
    });
    await notes.fill('Guest unsaved note');
    await saveBtn.click();
    await expect(saveBtn).toHaveText(/Save failed — retry/);
    await expect(notes).toHaveValue('Guest unsaved note');

    await page.evaluate(() => {
      const win = window as unknown as { __origSetItem?: typeof Storage.prototype.setItem };
      if (win.__origSetItem) {
        Storage.prototype.setItem = win.__origSetItem;
      }
    });
    await saveBtn.click();
    await expect(saveBtn).toHaveText(/^Saved$/);

    await page.reload();
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: /Campaign Mode|Enter Campaign/i }).first().click();
    await page.getByRole('button', { name: /Resume|Enter Room|Continue/i }).first().click();
    await expect(page.getByLabel(/^Notes\b/i)).toHaveValue('Guest unsaved note');
  });
});
