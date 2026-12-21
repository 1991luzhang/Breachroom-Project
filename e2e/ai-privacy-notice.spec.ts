import { expect, test } from './helpers/testFixtures';
import {
  assertDomAndLayoutIntegrity,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

const EXPECTED_PRIVACY_TEXT =
  'Your messages and recent conversation history are sent to Google Gemini. When a challenge is open, relevant evidence, investigation notes, and answer drafts may also be included automatically. Do not enter personal information, passwords, or confidential company data.';

function buildSseBody(events: Array<{ event: string; data: unknown }>): string {
  return events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join('');
}

test.describe('Phase 1.3 — AI Assistant Privacy Disclosure', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__ai_privacy_e2e_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__ai_privacy_e2e_cleared__', '1');
      }
    });
  });

  test('shows accurate AI privacy notice for guests across Home, Campaign, Academy, and Dynamic modes, opens Privacy Policy in a new tab without losing state, and preserves Hint + payload behavior', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const capturedTutorRequests: Array<Record<string, unknown>> = [];
    await page.route('**/api/tutor/chat', async (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      capturedTutorRequests.push(body);
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: buildSseBody([
          {
            event: 'meta',
            data: {
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: capturedTutorRequests.length,
                dailyLimit: 10,
                monthlyUsed: capturedTutorRequests.length,
                monthlyLimit: 100,
              },
            },
          },
          { event: 'delta', data: { text: 'Verified AI mock response for Phase 1.3.' } },
          {
            event: 'done',
            data: {
              reply: 'Verified AI mock response for Phase 1.3.',
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: capturedTutorRequests.length,
                dailyLimit: 10,
                monthlyUsed: capturedTutorRequests.length,
                monthlyLimit: 100,
              },
            },
          },
        ]),
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    // 1. Home (General Assistant) — visible BEFORE sending any message
    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    const drawer = page.locator('#ai-assistant-drawer');
    await expect(drawer).toBeVisible();

    const notice = drawer.getByTestId('ai-privacy-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(EXPECTED_PRIVACY_TEXT);

    const privacyLink = drawer.getByTestId('ai-privacy-policy-link');
    await expect(privacyLink).toHaveAttribute('href', '/privacy-policy');
    await expect(privacyLink).toHaveAttribute('target', '_blank');
    await expect(privacyLink).toHaveAttribute('rel', 'noopener noreferrer');

    // Verify no overlap between input, send button, and privacy notice in dark, light, and 320px narrow viewports
    const composer = drawer.getByLabel('Message AI Assistant');
    const sendBtn = drawer.getByRole('button', { name: 'Send message to AI Assistant' });
    await expect(composer).toBeVisible();
    await expect(sendBtn).toBeVisible();

    const checkNonOverlapping = async () => {
      await notice.scrollIntoViewIfNeeded();
      const inputBox = await composer.boundingBox();
      const noticeBox = await notice.boundingBox();
      expect(inputBox).not.toBeNull();
      expect(noticeBox).not.toBeNull();
      expect(noticeBox!.y + noticeBox!.height).toBeLessThanOrEqual(inputBox!.y + 1);

      // Verify neither Privacy Policy link nor Send button is obstructed by floating controls
      const obstructionCheck = await page.evaluate(() => {
        const dock = document.querySelector<HTMLElement>('[data-floating-workspace-actions="true"]');
        const link = document.querySelector<HTMLElement>('[data-testid="ai-privacy-policy-link"]');
        const send = document.querySelector<HTMLElement>(
          'button[aria-label="Send message to AI Assistant"]'
        );
        const isCoveredByDock = (el: HTMLElement | null) => {
          if (!el || !dock) return false;
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(hit && dock.contains(hit));
        };
        return {
          linkCovered: isCoveredByDock(link),
          sendCovered: isCoveredByDock(send),
        };
      });
      expect(obstructionCheck.linkCovered).toBe(false);
      expect(obstructionCheck.sendCovered).toBe(false);
    };

    await checkNonOverlapping();
    await assertDomAndLayoutIntegrity(page, 'AI Assistant Privacy Notice (Home Dark)');

    // Type an unsaved draft and click Privacy Policy -> opens in a new tab while preserving drawer & draft
    await composer.fill('Unsaved AI question draft before reading policy');
    const [policyTab] = await Promise.all([
      context.waitForEvent('page'),
      privacyLink.click(),
    ]);
    await policyTab.waitForLoadState('domcontentloaded');
    await expect(policyTab).toHaveURL(/\/privacy-policy$/);
    await expect(policyTab.getByTestId('privacy-policy-page')).toBeVisible({ timeout: 20_000 });
    await policyTab.close();

    // Original tab still has open AI Assistant drawer and intact draft
    await expect(drawer).toBeVisible();
    await expect(composer).toHaveValue('Unsaved AI question draft before reading policy');

    // Close drawer, switch to Light mode, reopen and verify light theme + 320px mobile width
    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();
    await expect(drawer).toBeHidden();

    const themeToggle = page.getByTestId('global-theme-toggle');
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await checkNonOverlapping();
    await assertDomAndLayoutIntegrity(page, 'AI Assistant Privacy Notice (Home Light)');

    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    await expect(notice).toBeVisible();
    await checkNonOverlapping();
    await assertDomAndLayoutIntegrity(page, 'AI Assistant Privacy Notice (320px Mobile)');
    if (originalViewport) {
      await page.setViewportSize(originalViewport);
    }

    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();
    await themeToggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    // 2. Campaign Room 01 — verify Hint still works and AI Assistant shows notice & preserves payload
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    // Predefined Hint button works unobstructed
    await page.locator('button[data-hint-floating="true"]').click();
    const revealHintBtn = page.locator('button[data-hint-reveal-next="true"]');
    await expect(revealHintBtn).toBeVisible();
    await revealHintBtn.click();
    await expect(page.getByTestId('hint-usage-counter')).toContainText('(1/3)');
    await page.locator('button[data-hint-floating="true"]').click();

    // Open AI Assistant inside Room 01 and send a question
    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await composer.fill('Explain the email header spoof.');
    await sendBtn.click();
    await expect(drawer.getByText('Verified AI mock response for Phase 1.3.')).toBeVisible();
    expect(capturedTutorRequests[0]).toMatchObject({
      challengeType: 'campaign',
      roomId: 1,
      question: 'Explain the email header spoof.',
      stream: true,
    });
    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();

    // 3. Training Academy — open first guest challenge, add note, verify notice & notes payload
    await page.getByRole('button', { name: 'Home' }).first().click();
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });
    await page
      .getByRole('region', { name: 'Academy challenges list' })
      .getByRole('button', { name: /^Investigate$/i })
      .first()
      .click();
    const academyNotes = page.locator('textarea').first();
    await expect(academyNotes).toBeVisible({ timeout: 15_000 });
    await academyNotes.fill('Academy note for payload check');

    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await composer.fill('Summarize this Academy artifact.');
    await sendBtn.click();
    await expect(drawer.getByText('Verified AI mock response for Phase 1.3.').nth(1)).toBeVisible();
    expect(capturedTutorRequests[1]).toMatchObject({
      challengeType: 'academy',
      question: 'Summarize this Academy artifact.',
      clientProgress: expect.objectContaining({
        notes: 'Academy note for payload check',
      }),
    });
    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();

    // 4. Dynamic Challenge Mode (guest sample) — verify notice & Dynamic payload unchanged
    await page.getByRole('button', { name: 'Home' }).first().click();
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    const sectionsNav = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await expect(sectionsNav).toBeVisible({ timeout: 15_000 });
    await sectionsNav.getByRole('button', { name: /Library/i }).click();
    await page
      .getByRole('region', { name: 'Saved Challenges Library' })
      .getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i })
      .first()
      .click();
    const dynamicNotes = page.locator('textarea').first();
    await expect(dynamicNotes).toBeVisible({ timeout: 15_000 });
    await dynamicNotes.fill('Dynamic note for payload check');

    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await composer.fill('What DNS pattern stands out?');
    await sendBtn.click();
    await expect(drawer.getByText('Verified AI mock response for Phase 1.3.').nth(2)).toBeVisible();
    expect(capturedTutorRequests[2]).toMatchObject({
      challengeType: 'dynamic',
      question: 'What DNS pattern stands out?',
      clientProgress: expect.objectContaining({
        notes: 'Dynamic note for payload check',
      }),
    });

    expect(pageErrors).toEqual([]);
  });

  test('shows AI privacy notice for authenticated users and preserves streaming, error recovery, quotas, and active conversation across new-tab Privacy Policy open', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'AiPrivacyUser',
            completedRooms: {},
            unlockedAchievements: [],
            readIntelIds: [],
            leaderboardHidden: false,
          },
          entitlement: {
            authenticated: true,
            tier: 'free',
            status: 'active',
            unlimitedQuota: false,
            isDeveloper: false,
            dailyUsed: 0,
            dailyLimit: 5,
            monthlyUsed: 0,
            monthlyLimit: 30,
            tutorQuota: {
              unlimited: false,
              dailyUsed: 0,
              dailyLimit: 25,
              monthlyUsed: 0,
              monthlyLimit: 300,
            },
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
            canGenerateDynamic: true,
          },
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          authenticated: true,
          tier: 'free',
          tutorQuota: {
            unlimited: false,
            dailyUsed: 0,
            dailyLimit: 25,
            monthlyUsed: 0,
            monthlyLimit: 300,
          },
        }),
      });
    });

    let tutorCalls = 0;
    await page.route('**/api/tutor/chat', async (route) => {
      tutorCalls += 1;
      if (tutorCalls === 1) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Mock transient AI outage.',
            retryable: true,
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: buildSseBody([
          {
            event: 'meta',
            data: {
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: 1,
                dailyLimit: 25,
                monthlyUsed: 1,
                monthlyLimit: 300,
              },
            },
          },
          { event: 'delta', data: { text: 'Recovered authenticated stream reply.' } },
          {
            event: 'done',
            data: {
              reply: 'Recovered authenticated stream reply.',
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: 1,
                dailyLimit: 25,
                monthlyUsed: 1,
                monthlyLimit: 300,
              },
            },
          },
        ]),
      });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });

    await signInViaAuthModal(page, TEST_ACCOUNT_A);

    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    const drawer = page.locator('#ai-assistant-drawer');
    await expect(drawer).toBeVisible();

    const notice = drawer.getByTestId('ai-privacy-notice');
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(EXPECTED_PRIVACY_TEXT);

    const composer = drawer.getByLabel('Message AI Assistant');
    await composer.fill('Explain mutual TLS verification.');
    await drawer.getByRole('button', { name: 'Send message to AI Assistant' }).click();

    // Error recovery preserves draft input and allows clean resubmission via Send
    await expect(drawer.getByText('Mock transient AI outage.')).toBeVisible();
    await expect(composer).toHaveValue('Explain mutual TLS verification.');

    await drawer.getByRole('button', { name: 'Send message to AI Assistant' }).click();
    await expect(drawer.getByText('Recovered authenticated stream reply.')).toBeVisible();
    await expect(drawer.getByTestId('tutor-quota-indicator')).toContainText('24/25 left today');

    // Open Privacy Policy in new tab while active conversation is visible
    const [policyTab] = await Promise.all([
      context.waitForEvent('page'),
      drawer.getByTestId('ai-privacy-policy-link').click(),
    ]);
    await policyTab.waitForLoadState('domcontentloaded');
    await expect(policyTab).toHaveURL(/\/privacy-policy$/);
    await expect(policyTab.getByTestId('privacy-policy-page')).toBeVisible({ timeout: 20_000 });
    await policyTab.close();

    // Original tab retains active conversation
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Recovered authenticated stream reply.')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
