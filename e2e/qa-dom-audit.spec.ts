import { expect, test } from '@playwright/test';

/**
 * Automated DOM & Accessibility Integrity Audit (Read-Only QA Checks)
 *
 * Detects structural HTML/ARIA defects such as:
 *  - Duplicate element `id` attributes in the active DOM (WCAG 4.1.1 / label association collisions)
 *  - Nested interactive controls (`button` or `[role="button"]` nested inside another `button` or `[role="button"]`)
 *
 * When a genuine application defect is detected, Playwright intentionally fails the audit assertion
 * and captures a failure screenshot under `test-results/playwright/` for the QA Defect Register.
 */
test.describe('QA DOM & Accessibility Integrity Audit', () => {
  test('verifies zero nested interactive button controls across all 10 Campaign rooms', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Enter Campaign Mode' }).click();
    await page.getByRole('button', { name: 'Unlock All (Practice)' }).click();

    const violations: Array<{ roomNumber: number; outerText: string; innerText: string }> = [];

    for (let roomIndex = 0; roomIndex < 10; roomIndex++) {
      await page.getByRole('button', { name: 'Enter Room' }).nth(roomIndex).click();
      await page.waitForSelector('main h1');

      const roomViolations = await page.evaluate(() => {
        const interactiveSelector = 'button, [role="button"]';
        const elements = Array.from(document.querySelectorAll(interactiveSelector));
        const found: Array<{ outerText: string; innerText: string }> = [];

        for (const el of elements) {
          const parentInteractive = el.parentElement?.closest(interactiveSelector);
          if (parentInteractive) {
            found.push({
              outerText: (parentInteractive.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
              innerText: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
            });
          }
        }
        return found;
      });

      for (const v of roomViolations) {
        violations.push({ roomNumber: roomIndex + 1, ...v });
      }

      await page.getByRole('button', { name: 'Back to Campaign' }).click();
    }

    const summary = violations
      .map((v) => `Room ${String(v.roomNumber).padStart(2, '0')}: inner "${v.innerText}" nested inside "${v.outerText}"`)
      .join('\n');

    expect(
      violations,
      `Detected ${violations.length} nested interactive button violation(s) (violates HTML5/WAI-ARIA nested interactive content rules):\n${summary}`
    ).toEqual([]);
  });

  test('verifies zero duplicate DOM element IDs in Dynamic Challenge Workspace', async ({
    page,
  }) => {
    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: false,
          tier: 'guest',
          status: 'active',
          unlimitedQuota: false,
          isDeveloper: false,
          dailyUsed: 0,
          dailyLimit: 2,
          monthlyUsed: 0,
          monthlyLimit: 2,
          allowedDifficulties: ['Easy', 'Medium'],
          currentPeriodEnd: null,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/stats', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: 0,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/generate', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: 'dom-audit-session-01',
          incidentId: 'INC-DOM-01',
          title: 'DOM Audit Reference Scenario',
          domain: 'Network Security',
          difficulty: 'Easy',
          severity: 'Medium',
          environment: 'Enterprise Core',
          briefing: 'Briefing for DOM uniqueness verification.',
          objective: 'Identify the misconfigured service.',
          evidence: [
            {
              id: 'ev-1',
              title: 'Router Syslog',
              type: 'Syslog',
              content: '2026-04-12T10:00:00Z CORE-R1 %SYS-5-CONFIG_I: Configured from console',
            },
          ],
          topology: {
            summary: 'Core router to firewall',
            nodes: [
              { id: 'n1', label: 'CORE-R1', role: 'router', ipOrSubnet: '10.0.0.1/30', zone: 'Core' },
            ],
            links: [],
          },
          answerPrompt: 'State the root cause and remediation.',
          maxPoints: 1000,
          hintsTotal: 3,
          hintsRevealed: 0,
          revealedHints: [],
          hintPenalty: 0,
          attemptsUsed: 0,
          maxAttempts: 3,
          attemptsRemaining: 3,
          completed: false,
          gaveUp: false,
          lastEvaluation: null,
          solutionBreakdown: null,
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Enter Dynamic Challenge Mode' }).click();
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(page.getByRole('heading', { name: 'DOM Audit Reference Scenario' })).toBeVisible();

    const duplicateIds = await page.evaluate(() => {
      const counts = new Map<string, number>();
      for (const el of Array.from(document.querySelectorAll('[id]'))) {
        const id = el.getAttribute('id');
        if (!id) continue;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      return Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([id, count]) => ({ id, count }));
    });

    expect(
      duplicateIds,
      `Detected duplicate HTML element id(s) in Dynamic Challenge Workspace DOM: ${JSON.stringify(duplicateIds)}`
    ).toEqual([]);
  });
});
