import { expect, test } from '@playwright/test';

const MOCK_CHALLENGE_B = {
  sessionId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  challengeId: 'ch-e2e-race-b',
  incidentId: 'INC-E2E-RACE-B',
  environment: 'Enterprise Core Edge',
  severity: 'Medium',
  title: 'Challenge B — Post-Cancel Active Stream',
  domain: 'BGP & Routing Security',
  difficulty: 'Easy',
  briefing: 'Active generation B completed cleanly after generation A was cancelled.',
  objective: 'Verify Challenge B renders cleanly with zero stuck spinners.',
  evidence: [
    {
      id: 'ev-bgp',
      label: 'EDGE-BGP Table',
      category: 'Cisco IOS-XE Config',
      formatHint: 'config',
      content: 'router bgp 65001\n neighbor 198.51.100.2 remote-as 64599',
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
  servedFromFallbackPool: false,
};

test.describe('Post-QA Reliability E2E (Operation Ownership, Campaign Hint Debounce & Timeout Recovery)', () => {
  test('Generate A -> Cancel A -> Immediately Generate B completes cleanly without stuck UI', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    let generateAttempt = 0;
    await page.route('**/api/dynamic-challenges/generate-stream', async (route) => {
      generateAttempt += 1;
      if (generateAttempt === 1) {
        // Hold stream A open so user cancels it; fulfill late if still open
        await new Promise((r) => setTimeout(r, 1500));
        await route.abort('failed').catch(() => {});
        return;
      }
      // Stream B succeeds after short progress delay
      await new Promise((r) => setTimeout(r, 200));
      const ssePayload = [
        `event: progress\ndata: ${JSON.stringify({ stage: 'evidence_generation', message: 'Building artifacts for B', percent: 60, attempt: 1, correctionRound: 0 })}\n\n`,
        `event: complete\ndata: ${JSON.stringify(MOCK_CHALLENGE_B)}\n\n`,
      ].join('');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: ssePayload,
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Train Your Skills' }).click();

    const generateBtn = page.getByRole('button', { name: /Generate Challenge/i }).first();
    await expect(generateBtn).toBeVisible();

    // 1. Start Generate A
    await generateBtn.click();
    const cancelBtn = page.getByRole('button', { name: /Cancel/i });
    await expect(cancelBtn).toBeVisible();

    // 2. Cancel A
    await cancelBtn.click();
    await expect(cancelBtn).toBeHidden();

    // 3. Immediately start Generate B
    await generateBtn.click();

    // 4. Verify Challenge B renders cleanly with zero stuck spinners
    await expect(page.getByText('Challenge B — Post-Cancel Active Stream')).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByRole('button', { name: /Cancel/i })).toBeHidden();
    expect(consoleErrors.filter((e) => !/WebSocket|ws:|hmr/i.test(e))).toEqual([]);
  });

  test('Campaign Room 1 rapid double-click on Reveal Hint consumes ONLY 1 hint, then intentional click after cooldown reveals hint 2', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();
    await expect(
      page.getByRole('heading', { name: 'Campaign Mode · Prove Your Skills' })
    ).toBeVisible();

    // Open Room 1
    const enterRoom1 = page.getByRole('button', { name: /Enter Room|Launch Room|Start Room/i }).first();
    await expect(enterRoom1).toBeVisible();
    await enterRoom1.click();

    const hintBtn = page.getByRole('button', { name: /Reveal Hint \(0\/3\)|Hint \(0\/3\)/i }).first();
    await expect(hintBtn).toBeVisible({ timeout: 10_000 });

    // Rapid double-click (two rapid clicks within <100ms)
    await hintBtn.dblclick();

    // Must ONLY advance to 1/3 (never 2/3!) and show cooldown disabled state
    const hintBtnAfter1 = page.getByRole('button', { name: /Reveal Hint \(1\/3\)|Hint \(1\/3\)/i }).first();
    await expect(hintBtnAfter1).toBeVisible();
    await expect(hintBtnAfter1).toBeDisabled();

    // Wait past the 600ms anti-double-click guard and intentionally click again
    await expect(hintBtnAfter1).toBeEnabled({ timeout: 3000 });
    await hintBtnAfter1.click();

    await expect(
      page.getByRole('button', { name: /Reveal Hint \(2\/3\)|Hint \(2\/3\)/i }).first()
    ).toBeVisible();
  });

  test('Academy submit timeout/504 preserves user inputs, clears spinner, and succeeds cleanly on retry', async ({
    page,
  }) => {
    let submitCount = 0;
    await page.route('**/api/academy/challenges/*/submit', async (route) => {
      submitCount += 1;
      if (submitCount === 1) {
        await route.fulfill({
          status: 504,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Upstream grading gateway timed out.' }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto('/');
    await page.getByRole('button', { name: /Learn & Master/i }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });

    const openLabBtn = page.getByRole('button', { name: /^Investigate$|^Launch Challenge$/i }).first();
    await expect(openLabBtn).toBeVisible({ timeout: 10_000 });
    await openLabBtn.click();

    // On mobile, switch to Findings tab before interacting with form
    const findingsTab = page.getByRole('tab', { name: /Findings/i });
    if (await findingsTab.isVisible()) {
      await findingsTab.click();
    }

    const firstInput = page.locator('input[type="text"], textarea').first();
    await expect(firstInput).toBeVisible({ timeout: 10_000 });
    await firstInput.fill('aaa authentication login default group tacacs+ local');

    const submitBtn = page.getByRole('button', { name: /Submit Investigation|Re-submit Findings/i });
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    // Verify clean error, preserved input, and re-enabled submit button (no stuck spinner)
    await expect(page.getByText(/Your answers were preserved/i)).toBeVisible({ timeout: 8_000 });
    await expect(firstInput).toHaveValue('aaa authentication login default group tacacs+ local');
    await expect(submitBtn).toBeEnabled();

    // Retry succeeds against real backend grader
    await submitBtn.click();
    await expect(page.getByText(/Grading Result|Field-by-Field|Score|Evaluation/i).first()).toBeVisible({
      timeout: 10_000,
    });
    expect(submitCount).toBe(2);
  });
});
