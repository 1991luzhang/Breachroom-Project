import { expect, test } from './helpers/testFixtures';
import {
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../shared/guestEntitlements';
import { GUEST_SAMPLE_CHALLENGE_METADATA } from '../shared/guestSamplePublic';
import {
  acceptGuestEligibilityApi,
  assertDomAndLayoutIntegrity,
  completeEligibilityGate,
} from './helpers/breachroomFixtures';

const SMOKE_EMAIL = process.env.BREACHROOM_TEST_EMAIL?.trim() || '';
const SMOKE_PASSWORD = process.env.BREACHROOM_TEST_PASSWORD || '';
const REQUIRE_SMOKE_AUTH = process.env.REQUIRE_SMOKE_AUTH === '1';

test.describe('Production Smoke Suite (Non-Destructive — https://breachroom.ai.studio/)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__smoke_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__smoke_cleared__', '1');
      }
    });
  });

  test('verifies live API health, landing page, responsive layout, and zero uncaught runtime errors', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const healthRes = await request.get('/api/health');
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as { ok?: boolean };
    expect(healthJson.ok).toBe(true);

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });
    await expect(page.getByRole('button', { name: 'Enter Campaign' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explore Academy' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explore Dynamic Mode' })).toBeVisible();
    await expect(page.locator('footer[aria-label="Global contact and feedback"]')).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Production Landing Page');

    expect(pageErrors).toEqual([]);
  });

  test('verifies live guest access restrictions across Campaign, Academy, Dynamic Mode, and backend APIs (zero Gemini cost)', async ({
    page,
    request,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);

    // 1. Campaign Mode: 8 locked rooms for guests, Room 01 accessible
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveCount(8);
    await assertDomAndLayoutIntegrity(page, 'Production Campaign Guest Hub');

    // Open Room 01 read-only sanity check
    await page.getByRole('button', { name: /^Enter Room$|^Start Campaign/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible({
      timeout: 15_000,
    });

    // 2. Academy Mode: 100 challenges, 90 locked and 10 unlocked for guests
    await page.getByRole('button', { name: 'Back to Campaign' }).click();
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible({ timeout: 15_000 });
    const academyList = page.getByRole('region', { name: 'Academy challenges list' });
    await expect(academyList.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveCount(90);
    await expect(
      academyList.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i })
    ).toHaveCount(10);
    await assertDomAndLayoutIntegrity(page, 'Production Academy Guest Hub');

    // 3. Dynamic Challenge Mode: Generate locked for guests; 1 predefined sample playable without Gemini
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sections = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await expect(page.getByTestId('dynamic-generate-locked-btn')).toBeVisible();
    await expect(page.getByRole('button', { name: /Generate New Challenge/i })).toHaveCount(0);

    await sections.getByRole('button', { name: /Library/i }).click();
    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText(GUEST_SAMPLE_CHALLENGE_METADATA.title)).toBeVisible();

    // 4. Direct API authorization checks (read-only / fail-closed)
    const guestHeaders = await acceptGuestEligibilityApi(request);

    const lockedCampaignRes = await request.post('/api/campaign/guest/rooms/3/solution', {
      headers: guestHeaders,
      data: { solutionProof: 'invalid' },
    });
    expect([401, 403]).toContain(lockedCampaignRes.status());

    const lockedDynamicGenRes = await request.post('/api/dynamic-challenges/generate', {
      headers: guestHeaders,
      data: { difficulty: 'Easy', domain: 'Any Domain' },
    });
    expect([401, 403]).toContain(lockedDynamicGenRes.status());

    const sampleRes = await request.post('/api/dynamic-challenges/guest-sample/session', {
      headers: guestHeaders,
      data: {},
    });
    expect(sampleRes.status()).toBe(200);
    const sampleData = (await sampleRes.json()) as { challenge?: { challengeId?: string } };
    expect(sampleData.challenge?.challengeId).toBe(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID);

    expect(pageErrors).toEqual([]);
  });

  test('verifies dedicated test account sign-in, unlocked modes, library load, and clean sign-out without mutating user data', async ({
    page,
  }) => {
    if (!SMOKE_EMAIL || !SMOKE_PASSWORD) {
      if (REQUIRE_SMOKE_AUTH) {
        throw new Error(
          'REQUIRE_SMOKE_AUTH=1 is set, but BREACHROOM_TEST_EMAIL / BREACHROOM_TEST_PASSWORD secrets are missing.'
        );
      }
      test.skip(
        true,
        'Skipping authenticated production smoke test because BREACHROOM_TEST_EMAIL / BREACHROOM_TEST_PASSWORD are not set.'
      );
      return;
    }

    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    const signInBtn = page.getByRole('banner').getByRole('button', { name: 'Sign In' });
    await expect(signInBtn).toBeVisible({ timeout: 20_000 });
    await signInBtn.click();

    const authDialog = page.getByRole('dialog', {
      name: /Sign In to Sync & Verify|Create Operator Account/i,
    });
    await expect(authDialog).toBeVisible();
    await authDialog.getByRole('button', { name: 'Sign In', exact: true }).click();
    await authDialog.getByLabel('Email Address').fill(SMOKE_EMAIL);
    await authDialog.getByLabel('Password').fill(SMOKE_PASSWORD);
    await authDialog.getByRole('button', { name: 'Sign In with Email' }).click();

    await expect(authDialog).toBeHidden({ timeout: 20_000 });
    const signOutBtn = page.getByRole('banner').getByRole('button', { name: 'Sign out' });
    await expect(signOutBtn).toBeVisible({ timeout: 20_000 });

    // Campaign Mode unlocks all 10 rooms (zero guest lock buttons)
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(
      page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveCount(0);

    // Academy Mode unlocks all 100 challenges (zero guest lock buttons)
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveCount(0);

    // Dynamic Challenge Mode loads Library & New Challenge panel (NO AI generation triggered)
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sections = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sections.getByRole('button', { name: /Library/i }).click();
    await expect(page.getByRole('region', { name: 'Saved Challenges Library' })).toBeVisible({
      timeout: 15_000,
    });
    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await expect(page.getByTestId('dynamic-generate-locked-btn')).toHaveCount(0);

    // Clean sign-out returns to guest header state
    await signOutBtn.click();
    await expect(page.getByRole('banner').getByRole('button', { name: 'Sign In' })).toBeVisible({
      timeout: 15_000,
    });

    expect(pageErrors).toEqual([]);
  });
});
