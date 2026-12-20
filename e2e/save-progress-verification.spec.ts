import { expect, test } from '@playwright/test';
import {
  TEST_ACCOUNT_A,
  installMockFirebaseAuth,
  signInViaAuthModal,
} from './helpers/breachroomFixtures';

test.describe('Save Progress Verification & Failure Recovery', () => {
  test('Campaign: shows pending cloud sync on HTTP 500, failed on quota exceeded, and recovers to Saved on retry', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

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
    await page.getByRole('button', { name: /Campaign Mode|Enter Campaign/i }).first().click();
    await page.getByRole('button', { name: /Resume|Enter Room|Continue/i }).first().click();
    await expect(page.getByLabel(/^Notes\b/i)).toHaveValue('Guest unsaved note');
  });
});
