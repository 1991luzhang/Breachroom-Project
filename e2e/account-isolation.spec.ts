import { expect, test } from '@playwright/test';

test.describe('Browser Storage Isolation & Guest Namespace', () => {
  test('never inherits cached authenticated user progress into guest mode and scopes guest writes to :guest keys', async ({
    page,
  }) => {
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
            2: {
              roomId: 2,
              bestScore: 1100,
              bestTimeSeconds: 25,
              hintsUsed: 0,
              attempts: 1,
              evaluatedAttempts: 1,
              outcome: 'solved',
              firstAttemptSuccess: true,
              forfeited: false,
              completedAt: '2026-12-12T10:01:00.000Z',
              verified: true,
            },
          },
          unlockedAchievements: ['first_breach', 'hash_whisperer'],
          readIntelIds: ['intel-01', 'intel-02'],
          muted: false,
        })
      );
      window.localStorage.setItem(
        'breachroom_active_campaign_rooms_v2:user:other-account-uid',
        JSON.stringify({
          3: { roomId: 3, hintsRevealed: 2, attemptsUsed: 2, updatedAt: '2026-12-12T10:02:00.000Z' },
        })
      );
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();

    // Guest mode must start clean (0 / 10) and must NOT expose OtherAccountCallsign or their rooms
    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();
    await expect(page.getByText('OtherAccountCallsign')).toHaveCount(0);

    // Verify guest storage stays isolated in :guest keys while leaving other-account-uid untouched
    const storageAudit = await page.evaluate(() => {
      return {
        hasLegacyV1: window.localStorage.getItem('breachroom_progress_v1') !== null,
        hasGuestV2: window.localStorage.getItem('breachroom_progress_v2:guest') !== null,
        guestV2: JSON.parse(window.localStorage.getItem('breachroom_progress_v2:guest') || '{}'),
        otherUserStillIntact: window.localStorage.getItem('breachroom_progress_v2:user:other-account-uid') !== null,
      };
    });

    expect(storageAudit.hasLegacyV1).toBe(false);
    expect(storageAudit.hasGuestV2).toBe(true);
    expect(Object.keys(storageAudit.guestV2.completedRooms || {})).toEqual([]);
    expect(storageAudit.guestV2.callsign).toBe('');
    expect(storageAudit.otherUserStillIntact).toBe(true);
  });
});
