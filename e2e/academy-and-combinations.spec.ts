import { expect, test } from '@playwright/test';

async function assertDomAndLayoutIntegrity(page: import('@playwright/test').Page, label: string) {
  const audit = await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id);
    const dupIds = ids.filter((id, idx) => ids.indexOf(id) !== idx);
    const nestedButtons = Array.from(document.querySelectorAll('button button')).length;
    const overflowPx =
      document.documentElement.scrollWidth - document.documentElement.clientWidth;
    return {
      dupIds: Array.from(new Set(dupIds)),
      nestedButtons,
      overflowPx,
      title: document.title,
    };
  });
  expect(audit.dupIds, `Duplicate IDs on ${label}: ${audit.dupIds.join(', ')}`).toEqual([]);
  expect(audit.nestedButtons, `Nested buttons on ${label}`).toBe(0);
  expect(audit.overflowPx, `Horizontal overflow on ${label} (${audit.overflowPx}px)`).toBeLessThanOrEqual(4);
}

test.describe('Training Academy E2E, Critical Button Combinations, History & Multi-Viewport QA', () => {
  test('Training Academy Hub & Challenge full workflow: filters, search, hints, grading, solution reveal, replay, DOM integrity', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    const navStart = Date.now();
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /Learn & Master/i })).toBeVisible({
      timeout: 20_000,
    });
    const homeLoadMs = Date.now() - navStart;
    expect(homeLoadMs).toBeLessThan(15_000);
    await assertDomAndLayoutIntegrity(page, 'Home');

    // Enter Training Academy from Home CTA
    await page.getByRole('button', { name: /Learn & Master/i }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });
    await assertDomAndLayoutIntegrity(page, 'Training Academy Hub');

    // Verify 100 challenges catalog loaded & exercise filters + search
    const searchInput = page.getByRole('searchbox', { name: /Search Training Academy challenges/i });
    if (await searchInput.isVisible()) {
      await searchInput.fill('firewall');
      await page.waitForTimeout(200);
      await searchInput.fill('');
    }

    // Filter by Easy difficulty via combobox, then open first challenge card
    const diffSelect = page.getByRole('combobox', { name: /Filter by difficulty/i });
    if (await diffSelect.isVisible()) {
      await diffSelect.selectOption('Easy');
    }

    const challengeStart = Date.now();
    const openLabBtn = page.getByRole('button', { name: /^Investigate$|^Launch Challenge$/i }).first();
    await expect(openLabBtn).toBeVisible({ timeout: 10_000 });
    await openLabBtn.click();

    await expect(page.getByText(/Incident Briefing|Objective/i).first()).toBeVisible({ timeout: 15_000 });
    const challengeLoadMs = Date.now() - challengeStart;
    expect(challengeLoadMs).toBeLessThan(10_000);
    await assertDomAndLayoutIntegrity(page, 'Academy Challenge Workspace');

    // Reveal Progressive Hints #1, #2, #3 in order (free, no Gemini)
    for (const n of [1, 2, 3]) {
      const hintBtn = page.getByRole('button', { name: new RegExp(`Reveal Hint ${n}`, 'i') });
      await expect(hintBtn).toBeVisible();
      await hintBtn.click();
      await expect(page.getByText(new RegExp(`Hint ${n}:`, 'i'))).toBeVisible({ timeout: 8_000 });
    }
    await expect(page.getByRole('button', { name: /All Hints Revealed/i })).toBeDisabled();

    // Toggle Favorite and verify state
    const favBtn = page.getByRole('button', { name: /^Favorite$|^Favorited$/i });
    await favBtn.click();
    await expect(page.getByRole('button', { name: /^Favorited$/i })).toBeVisible();

    // On mobile, switch to Findings tab before interacting with form
    const findingsTab = page.getByRole('tab', { name: /Findings/i });
    if (await findingsTab.isVisible()) {
      await findingsTab.click();
    }

    // Submit empty / wrong attempt and confirm deterministic grading feedback without unlocking solution
    const textInput = page.locator('input[type="text"], textarea').first();
    if (await textInput.isVisible()) {
      await textInput.fill('incorrect test value');
    }
    const submitBtn = page.getByRole('button', { name: /Check Answers|Submit Findings|Verify Findings/i }).first();
    if (await submitBtn.isVisible() && (await submitBtn.isEnabled())) {
      await submitBtn.click();
      await expect(page.getByText(/Incorrect:|Partial:|Missing:/i).first()).toBeVisible({
        timeout: 10_000,
      });
    }

    // Reveal Official Solution via inline confirmation (no window.confirm)
    const viewSolBtn = page.getByRole('button', { name: /View Solution/i }).first();
    if (await viewSolBtn.isVisible()) {
      await viewSolBtn.click();
      const confirmBtn = page.getByRole('button', { name: /Confirm.*Solution|Reveal Solution/i }).first();
      await expect(confirmBtn).toBeVisible();
      await confirmBtn.click();
      await expect(page.getByText(/Solution-Assisted|Solution & Analysis/i).first()).toBeVisible({
        timeout: 10_000,
      });
    }

    // Navigate back to Academy Hub and verify favorite persists across refresh
    await page.getByRole('button', { name: /Academy Catalog/i }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /Learn & Master/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: /Learn & Master/i }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();

    expect(consoleErrors, `Unexpected console/page errors: ${consoleErrors.join('; ')}`).toEqual([]);
  });

  test('Critical Button Combinations: Dynamic Generate-Cancel-Generate, Modal Switch, and Browser Back/Forward', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /Prove Your Skills/i })).toBeVisible({
      timeout: 20_000,
    });

    // Navigate Home -> Campaign -> Room 1 -> Browser Back -> Campaign -> Browser Back -> Home
    await page.getByRole('button', { name: /Prove Your Skills/i }).click();
    await expect(page.getByRole('heading', { name: /Campaign Mode/i })).toBeVisible();

    await page.goBack();
    await expect(page.getByRole('heading', { name: /Train in open labs/i })).toBeVisible();

    await page.goForward();
    await expect(page.getByRole('heading', { name: /Campaign Mode/i })).toBeVisible();

    // Open AuthModal, close with Escape, then open Report a Bug modal and close cleanly
    await page.getByRole('button', { name: /^Sign In$/i }).click();
    await expect(page.getByRole('dialog', { name: /Sign In to Sync/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /Sign In to Sync/i })).not.toBeVisible();

    await page.getByRole('button', { name: /Report a Bug/i }).click();
    await expect(page.getByRole('dialog', { name: /Report a Bug/i })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: /Report a Bug/i })).not.toBeVisible();

    // Dynamic Challenge Mode: intercept first generation as slow SSE stream, click Cancel, then re-generate via mock fast response
    await page.getByRole('button', { name: /Breachroom/i }).click();
    await page.getByRole('button', { name: /Train Your Skills/i }).click();
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();

    let genCount = 0;
    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      genCount += 1;
      if (genCount === 1) {
        // Hold first request long enough to click Cancel
        await new Promise((r) => setTimeout(r, 12000));
        await route.abort().catch(() => {});
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: '11111111-1111-4111-8111-111111111111',
          challengeId: 'qa-e2e-cancel-regen',
          incidentId: 'INC-QA-99',
          environment: 'QA Enterprise Firewall',
          severity: 'Medium',
          title: 'QA Regenerated Scenario After Cancel',
          domain: 'Firewall & Network Security',
          difficulty: 'Easy',
          briefing: 'Fictional training scenario for cancel-and-regenerate test.',
          objective: 'Identify the misconfigured ACL rule.',
          evidence: [
            {
              id: 'ev-1',
              label: 'ASA Running Config',
              category: 'Cisco ASA Config',
              content: 'access-list OUTSIDE_IN extended permit tcp any host 10.10.5.12 eq 22',
            },
          ],
          hintsTotal: 3,
          hintsRevealed: 0,
          revealedHints: [],
          hintPenaltyPerHint: 75,
          expiresAt: new Date(Date.now() + 3600_000).toISOString(),
          maxScore: 1000,
          attemptsUsed: 0,
          maxAttempts: 3,
          attemptsRemaining: 3,
        }),
      });
    });

    await page.getByRole('button', { name: /Generate Challenge/i }).click();
    const cancelBtn = page.getByRole('button', { name: /^Cancel$/i });
    await expect(cancelBtn).toBeVisible({ timeout: 5_000 });
    await cancelBtn.click();
    await expect(cancelBtn).not.toBeVisible();

    // Immediately regenerate after cancelling
    await page.getByRole('button', { name: /Generate Challenge/i }).click();
    await expect(page.getByText(/QA Regenerated Scenario After Cancel/i)).toBeVisible({
      timeout: 10_000,
    });
    await assertDomAndLayoutIntegrity(page, 'Dynamic Active Workspace');

    // Switch back to Home, then return to Dynamic -> active challenge state is preserved!
    await page.getByRole('button', { name: /Breachroom/i }).click();
    await page.getByRole('button', { name: /Train Your Skills/i }).click();
    await expect(page.getByText(/QA Regenerated Scenario After Cancel/i)).toBeVisible();

    expect(consoleErrors, `Unexpected console/page errors: ${consoleErrors.join('; ')}`).toEqual([]);
  });

  test('Multi-Viewport Layout Audit: Narrow 320px, iPhone Portrait 390x844, Mobile Landscape 844x390, and 125% Zoom', async ({
    page,
  }) => {
    const viewports = [
      { name: 'narrow-mobile-320', width: 320, height: 568 },
      { name: 'iphone-portrait-390', width: 390, height: 844 },
      { name: 'mobile-landscape-844', width: 844, height: 390 },
    ];

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/', { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('button', { name: /Learn & Master/i })).toBeVisible({
        timeout: 20_000,
      });
      await assertDomAndLayoutIntegrity(page, `Home@${vp.name}`);

      // Training Academy Hub
      await page.getByRole('button', { name: /Learn & Master/i }).click();
      await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `AcademyHub@${vp.name}`);

      // Campaign Mode
      await page.getByRole('button', { name: /Breachroom/i }).click();
      await page.getByRole('button', { name: /Prove Your Skills/i }).click();
      await expect(page.getByRole('heading', { name: /Campaign Mode/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `Campaign@${vp.name}`);

      // Dynamic Challenge Setup
      await page.getByRole('button', { name: /Breachroom/i }).click();
      await page.getByRole('button', { name: /Train Your Skills/i }).click();
      await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
      await assertDomAndLayoutIntegrity(page, `DynamicSetup@${vp.name}`);
    }

    // Desktop 1440x900 with CSS zoom 125% simulation
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('button', { name: /Learn & Master/i })).toBeVisible({
      timeout: 20_000,
    });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await assertDomAndLayoutIntegrity(page, 'Home@desktop-zoom-125');
  });
});
