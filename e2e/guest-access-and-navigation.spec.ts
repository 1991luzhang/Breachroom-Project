import { expect, test } from './helpers/testFixtures';
import {
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../shared/guestEntitlements';
import { GUEST_SAMPLE_CHALLENGE_METADATA } from '../shared/guestSamplePublic';
import {
  acceptGuestEligibilityApi,
  assertDomAndLayoutIntegrity,
  assertFloatingControlsDoNotObstruct,
  completeEligibilityGate,
  openFloatingHints,
} from './helpers/breachroomFixtures';

test.describe('Homepage Navigation, Theme/Audio Controls & Guest Access Enforcement', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__e2e_cleared__', '1');
      }
    });
  });

  test('verifies landing page labels, all three mode CTAs, header nav, browser history, reload, light/dark mode, and global mute toggle', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(
      page.getByRole('heading', { name: 'Think Like a Defender.' })
    ).toBeVisible({ timeout: 20_000 });

    // Confirm current primary CTAs exist and removed legacy labels are absent
    await expect(page.getByRole('button', { name: 'Enter Campaign' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explore Academy' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Explore Dynamic Mode' })).toBeVisible();
    await expect(page.getByRole('button', { name: /Prove Your Skills|Learn & Master|Train Your Skills|Performance Profile|Unlock All/i })).toHaveCount(0);
    await assertDomAndLayoutIntegrity(page, 'Home');

    // Toggle light/dark mode and verify persistence across reload
    const themeToggle = page.getByTestId('global-theme-toggle');
    const initialThemeLabel = await themeToggle.getAttribute('aria-label');
    await themeToggle.click();
    await expect(themeToggle).not.toHaveAttribute('aria-label', initialThemeLabel || '');
    const toggledThemeLabel = await themeToggle.getAttribute('aria-label');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await expect(themeToggle).toHaveAttribute('aria-label', toggledThemeLabel || '');
    // Restore initial theme
    await themeToggle.click();
    await expect(themeToggle).toHaveAttribute('aria-label', initialThemeLabel || '');

    // Toggle global mute control in header
    const soundToggle = page.getByTestId('global-sound-toggle');
    const initialSoundLabel = await soundToggle.getAttribute('aria-label');
    await soundToggle.click();
    await expect(soundToggle).not.toHaveAttribute('aria-label', initialSoundLabel || '');
    await soundToggle.click();
    await expect(soundToggle).toHaveAttribute('aria-label', initialSoundLabel || '');

    // Navigate Home -> Campaign -> Browser Back -> Browser Forward
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeVisible();
    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();
    await page.goForward();
    await expect(page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeVisible();

    if (!isMobile) {
      const nav = page.getByRole('navigation', { name: 'Primary navigation' });
      await expect(nav.getByRole('button', { name: 'Performance Profile' })).toHaveCount(0);
      await nav.getByRole('button', { name: 'Academy' }).click();
      await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
      await nav.getByRole('button', { name: 'Dynamic Challenge' }).click();
      await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
      await nav.getByRole('button', { name: 'Leaderboard' }).click();
      await expect(page.getByRole('heading', { name: 'Campaign Leaderboard' })).toBeVisible();
      await nav.getByRole('button', { name: 'Home' }).click();
    } else {
      await page.getByRole('banner').getByRole('button', { name: 'Home' }).click();
    }
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible();

    // Verify Sign In modal shows updated unlock copy and closes cleanly with Escape
    await page.getByRole('banner').getByRole('button', { name: 'Sign In' }).click();
    const authDialog = page.getByRole('dialog', { name: /Sign In to Sync & Verify|Create Operator Account/i });
    await expect(authDialog).toBeVisible();
    await expect(
      authDialog.getByText(
        'Signed-in accounts unlock Dynamic Challenges, higher daily/monthly quotas, cross-device progress sync, and verified Global Leaderboard rankings.'
      )
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(authDialog).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test('enforces consistent guest access restrictions across Campaign, Academy, and Dynamic Challenge modes', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);

    // 1. Campaign Mode: all 10 rooms visible, Rooms 1-2 accessible, Rooms 3-10 locked with "Sign up to unlock"
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await expect(page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeVisible();

    const lockedCampaignBtns = page.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL });
    await expect(lockedCampaignBtns).toHaveCount(8); // Rooms 3..10
    await expect(page.getByRole('button', { name: /Enter Room/i })).toHaveCount(1); // Room 1 open; Room 2 awaits Room 1
    await expect(page.getByRole('button', { name: /Complete Previous/i })).toHaveCount(1); // Room 2 sequential lock
    await expect(page.getByText('The Poisoned Inbox')).toBeVisible();
    await expect(page.getByText('Core Vault Lockdown')).toBeVisible();

    // Clicking a locked Campaign room opens the registration modal
    await lockedCampaignBtns.first().click();
    const authDialog = page.getByRole('dialog', { name: /Create Operator Account|Sign In to Sync & Verify/i });
    await expect(authDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(authDialog).toHaveCount(0);

    // 2. Academy Mode: all 100 challenges visible, exactly 10 unlocked (#1 in each module), 90 locked
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible();

    const academyList = page.getByRole('region', { name: 'Academy challenges list' });
    await expect(academyList.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveCount(90);
    await expect(academyList.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i })).toHaveCount(10);

    // Click locked Academy challenge -> opens registration modal
    await academyList.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL }).first().click();
    await expect(authDialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(authDialog).toHaveCount(0);

    // 3. Dynamic Challenge Mode: Library has 1 predefined sample challenge; New Challenge tab locks Generate button
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();

    const sectionsNav = page.getByRole('tablist', { name: 'Dynamic Challenge Mode sections' })
      .or(page.locator('[aria-label="Dynamic Challenge Mode sections"]'));
    await expect(sectionsNav.getByRole('button', { name: /New Challenge/i })).toBeVisible();
    await expect(sectionsNav.getByRole('button', { name: /Library/i })).toBeVisible();

    // Open New Challenge tab and verify Generate button is locked with "Sign up to unlock"
    await sectionsNav.getByRole('button', { name: /New Challenge/i }).click();
    const lockedGenerateBtn = page.getByTestId('dynamic-generate-locked-btn');
    await expect(lockedGenerateBtn).toBeVisible();
    await expect(lockedGenerateBtn).toHaveText(SIGN_UP_TO_UNLOCK_LABEL);
    await expect(page.getByRole('button', { name: /Generate New Challenge/i })).toHaveCount(0);

    let unexpectedGenerateHit = false;
    page.on('request', (req) => {
      if (req.url().includes('/api/dynamic-challenges/generate')) {
        unexpectedGenerateHit = true;
      }
    });
    await lockedGenerateBtn.click();
    await expect(authDialog).toBeVisible();
    await page.keyboard.press('Escape');
    expect(unexpectedGenerateHit).toBe(false);

    // Switch to Library tab -> verify exactly 1 predefined sample challenge is playable without Gemini
    await sectionsNav.getByRole('button', { name: /Library/i }).click();
    const library = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(library).toBeVisible();
    await expect(library.getByText('1/1 saved')).toBeVisible();
    await expect(library.getByText(GUEST_SAMPLE_CHALLENGE_METADATA.title)).toBeVisible();
    // No removed/legacy archived labels
    await expect(library.getByText(/Archived investigation|Free-text/i)).toHaveCount(0);

    // Launch the guest sample challenge and confirm selection-based grading works without Gemini
    await library.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i }).first().click();
    await expect(page.getByRole('heading', { name: GUEST_SAMPLE_CHALLENGE_METADATA.title })).toBeVisible();
    await expect(page.locator('[data-investigation-task-field="exfil_mechanism"]')).toBeVisible();
    await expect(page.getByRole('button', { name: /Structured Report|Free-Form/i })).toHaveCount(0);
    await assertFloatingControlsDoNotObstruct(page);

    // Floating hints open cleanly for guest sample
    const hintPanel = await openFloatingHints(page);
    await expect(hintPanel).toBeVisible();
    await hintPanel.getByRole('button', { name: 'Close hints panel' }).click();

    expect(pageErrors).toEqual([]);
  });

  test('rejects direct unauthorized backend API requests for locked Campaign, Academy, and Dynamic endpoints', async ({
    request,
  }) => {
    const guestHeaders = await acceptGuestEligibilityApi(request);

    // 1. Campaign rooms 3..10 must reject guest requests without exposing solutions
    for (const lockedRoomId of [3, 4, 10]) {
      const hintRes = await request.post(`/api/campaign/guest/rooms/${lockedRoomId}/hints`, {
        headers: guestHeaders,
        data: {},
      });
      expect([401, 403], `Guest hint for room ${lockedRoomId} should be denied`).toContain(
        hintRes.status()
      );
      const solRes = await request.post(`/api/campaign/guest/rooms/${lockedRoomId}/solution`, {
        headers: guestHeaders,
        data: { solutionProof: 'invalid-proof' },
      });
      expect([401, 403], `Guest solution for room ${lockedRoomId} should be denied`).toContain(
        solRes.status()
      );
      const forfeitRes = await request.post(`/api/campaign/guest/rooms/${lockedRoomId}/forfeit`, {
        headers: guestHeaders,
        data: {},
      });
      expect([401, 403], `Guest forfeit for room ${lockedRoomId} should be denied`).toContain(
        forfeitRes.status()
      );
      const signedRoomRes = await request.post(`/api/campaign/rooms/${lockedRoomId}/session`, {
        headers: guestHeaders,
        data: {},
      });
      expect(signedRoomRes.status()).toBe(401);
    }

    // 2. Unsolved Room 1 solution must NOT be leaked to guests
    const room1SolRes = await request.post('/api/campaign/guest/rooms/1/solution', {
      headers: guestHeaders,
      data: { solutionProof: 'invalid-proof' },
    });
    expect([401, 403]).toContain(room1SolRes.status());

    // 3. Academy catalog returns 100 challenges; locked challenge (#2+) must deny guest detail/submit/reveal
    const catalogRes = await request.get('/api/academy/catalog');
    expect(catalogRes.status()).toBe(200);
    const catalog = (await catalogRes.json()) as {
      challenges: Array<{ challengeId: string; orderInTopic: number }>;
    };
    expect(catalog.challenges.length).toBe(100);
    const lockedChallenge = catalog.challenges.find((c) => c.orderInTopic === 2);
    expect(lockedChallenge).toBeTruthy();

    const lockedDetailRes = await request.get(
      `/api/academy/challenges/${lockedChallenge!.challengeId}`,
      { headers: guestHeaders }
    );
    expect([401, 403]).toContain(lockedDetailRes.status());
    const lockedSubmitRes = await request.post(
      `/api/academy/challenges/${lockedChallenge!.challengeId}/submit`,
      { headers: guestHeaders, data: { answers: {} } }
    );
    expect([401, 403]).toContain(lockedSubmitRes.status());
    const lockedRevealRes = await request.post(
      `/api/academy/challenges/${lockedChallenge!.challengeId}/reveal-solution`,
      { headers: guestHeaders, data: {} }
    );
    expect([401, 403]).toContain(lockedRevealRes.status());

    // 4. Dynamic generation must reject guests before calling Gemini
    const genRes = await request.post('/api/dynamic-challenges/generate', {
      headers: guestHeaders,
      data: { difficulty: 'Easy', domain: 'Any Domain' },
    });
    expect([401, 403]).toContain(genRes.status());
    const genStreamRes = await request.post('/api/dynamic-challenges/generate-stream', {
      headers: guestHeaders,
      data: { difficulty: 'Easy', domain: 'Any Domain' },
    });
    expect([401, 403]).toContain(genStreamRes.status());

    // 5. Guest sample endpoint works with guest eligibility token and exposes only public selection fields
    const sampleRes = await request.post('/api/dynamic-challenges/guest-sample/session', {
      headers: guestHeaders,
      data: {},
    });
    expect(sampleRes.status()).toBe(200);
    const sampleData = (await sampleRes.json()) as {
      challenge?: {
        challengeId?: string;
        investigationFields?: Array<Record<string, unknown>>;
      };
    };
    const sampleChallenge = sampleData.challenge;
    expect(sampleChallenge).toBeTruthy();
    expect(sampleChallenge!.challengeId).toBe(GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID);
    expect(Array.isArray(sampleChallenge!.investigationFields)).toBe(true);
    expect(sampleChallenge!.investigationFields!.length).toBeGreaterThan(0);
    for (const field of sampleChallenge!.investigationFields!) {
      expect(field).not.toHaveProperty('canonicalAnswer');
      expect(field).not.toHaveProperty('answerKey');
    }
  });
});
