import { expect, test } from '@playwright/test';

/**
 * Automated DOM & Accessibility Integrity Audit
 *
 * Detects structural HTML/ARIA defects across Campaign and Dynamic Challenge modes:
 *  - Duplicate element `id` attributes in the active DOM (WCAG 4.1.1 / label association collisions)
 *  - Nested interactive controls (`button` or `[role="button"]` nested inside another `button` or `[role="button"]`)
 */
test.describe('QA DOM & Accessibility Integrity Audit', () => {
  test('verifies zero nested interactive button controls and zero duplicate DOM IDs across all 10 Campaign rooms', async ({
    page,
  }) => {
    // Seed local completedRooms 1..9 so sequential progression unlocks all 10 rooms legitimately for DOM inspection
    await page.addInitScript(() => {
      window.localStorage.clear();
      const completedRooms: Record<number, unknown> = {};
      for (let id = 1; id <= 9; id++) {
        completedRooms[id] = {
          roomId: id,
          bestScore: 1000,
          bestTimeSeconds: 30,
          hintsUsed: 0,
          attempts: 1,
          evaluatedAttempts: 1,
          outcome: 'solved',
          firstAttemptSuccess: true,
          forfeited: false,
          completedAt: new Date().toISOString(),
          verified: false,
        };
      }
      window.localStorage.setItem(
        'breachroom_progress_v1',
        JSON.stringify({
          playerId: 'dom-audit-local',
          callsign: '',
          completedRooms,
          unlockedAchievements: [],
          readIntelIds: [],
          muted: true,
        })
      );
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();

    const nestedViolations: Array<{ roomNumber: number; outerText: string; innerText: string }> = [];
    const duplicateIdViolations: Array<{ roomNumber: number; id: string; count: number }> = [];

    for (let roomIndex = 0; roomIndex < 10; roomIndex++) {
      // Rooms 1..9 show "Replay Room", Room 10 shows "Enter Room"
      const roomCards = page.locator('section').filter({ hasText: 'Sequential progression' });
      await roomCards
        .getByRole('button', { name: /Replay Room|Enter Room/ })
        .nth(roomIndex)
        .click();
      await page.waitForSelector('main h1');

      const audit = await page.evaluate(() => {
        const interactiveSelector = 'button, [role="button"]';
        const elements = Array.from(document.querySelectorAll(interactiveSelector));
        const nested: Array<{ outerText: string; innerText: string }> = [];

        for (const el of elements) {
          const parentInteractive = el.parentElement?.closest(interactiveSelector);
          if (parentInteractive) {
            nested.push({
              outerText: (parentInteractive.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
              innerText: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
            });
          }
        }

        const counts = new Map<string, number>();
        for (const el of Array.from(document.querySelectorAll('[id]'))) {
          const id = el.getAttribute('id');
          if (!id) continue;
          counts.set(id, (counts.get(id) ?? 0) + 1);
        }
        const duplicateIds = Array.from(counts.entries())
          .filter(([, count]) => count > 1)
          .map(([id, count]) => ({ id, count }));

        return { nested, duplicateIds };
      });

      for (const v of audit.nested) {
        nestedViolations.push({ roomNumber: roomIndex + 1, ...v });
      }
      for (const d of audit.duplicateIds) {
        duplicateIdViolations.push({ roomNumber: roomIndex + 1, ...d });
      }

      await page.getByRole('button', { name: 'Back to Campaign' }).click();
    }

    expect(
      nestedViolations,
      `Detected nested interactive button violation(s): ${JSON.stringify(nestedViolations)}`
    ).toEqual([]);
    expect(
      duplicateIdViolations,
      `Detected duplicate DOM id(s) in Campaign rooms: ${JSON.stringify(duplicateIdViolations)}`
    ).toEqual([]);
  });

  test('verifies zero duplicate DOM element IDs and zero nested buttons in Dynamic Challenge Workspace', async ({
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

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: 'dom-audit-session-01',
          incidentId: 'INC-DOM-01',
          title: 'DOM Audit Reference Scenario',
          domain: 'Firewall ACL and Rule-Order Security',
          difficulty: 'Easy',
          severity: 'Medium',
          environment: 'Enterprise Core',
          briefing: 'Briefing for DOM uniqueness verification.',
          objective: 'Identify the misconfigured service.',
          evidence: [
            {
              id: 'ev-1',
              label: 'Router Syslog',
              category: 'Syslog',
              formatHint: 'syslog',
              content: '2026-04-12T10:00:00Z CORE-R1 %SYS-5-CONFIG_I: Configured from console',
            },
          ],
          topology: {
            summary: 'Core router to firewall',
            nodes: [
              { id: 'n1', label: 'CORE-R1', type: 'router', ipOrCidr: '10.0.0.1/30', evidenceIds: ['ev-1'] },
            ],
            links: [],
          },
          maxScore: 1000,
          hintsTotal: 3,
          hintsRevealed: 0,
          revealedHints: [],
          hintPenaltyPerHint: 75,
          attemptsUsed: 0,
          maxAttempts: 3,
          attemptsRemaining: 3,
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Train Your Skills' }).click();
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(page.getByRole('heading', { name: 'DOM Audit Reference Scenario' })).toBeVisible();

    const audit = await page.evaluate(() => {
      const counts = new Map<string, number>();
      for (const el of Array.from(document.querySelectorAll('[id]'))) {
        const id = el.getAttribute('id');
        if (!id) continue;
        counts.set(id, (counts.get(id) ?? 0) + 1);
      }
      const duplicateIds = Array.from(counts.entries())
        .filter(([, count]) => count > 1)
        .map(([id, count]) => ({ id, count }));

      const interactiveSelector = 'button, [role="button"]';
      const elements = Array.from(document.querySelectorAll(interactiveSelector));
      const nested: Array<{ outerText: string; innerText: string }> = [];
      for (const el of elements) {
        const parentInteractive = el.parentElement?.closest(interactiveSelector);
        if (parentInteractive) {
          nested.push({
            outerText: (parentInteractive.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 80),
            innerText: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 60),
          });
        }
      }
      return { duplicateIds, nested };
    });

    expect(
      audit.duplicateIds,
      `Detected duplicate HTML element id(s) in Dynamic Challenge Workspace DOM: ${JSON.stringify(audit.duplicateIds)}`
    ).toEqual([]);
    expect(
      audit.nested,
      `Detected nested interactive button(s) in Dynamic Challenge Workspace DOM: ${JSON.stringify(audit.nested)}`
    ).toEqual([]);
  });
});
