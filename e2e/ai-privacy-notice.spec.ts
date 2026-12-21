import { expect, test } from './helpers/testFixtures';
import {
  assertDomAndLayoutIntegrity,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

const EXPECTED_PRIVACY_TEXT =
  'Your messages and recent conversation history are sent to Google Gemini. When a challenge is open, relevant evidence may also be included. Your investigation notes and answer drafts are not automatically shared. Do not enter personal information, passwords, or confidential company data.';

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
    await completeEligibilityGate(page);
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
      await expect(drawer).toHaveAttribute('data-drawer-state', 'open');
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const d = document.querySelector<HTMLElement>('#ai-assistant-drawer');
            if (!d) return false;
            const r = d.getBoundingClientRect();
            return (
              r.width > 0 &&
              r.height > 0 &&
              r.left >= -1 &&
              r.right <= window.innerWidth + 1 &&
              r.top >= -1 &&
              r.bottom <= window.innerHeight + 1
            );
          })
        )
        .toBe(true);
      const metrics = await page.evaluate(() => {
        const drawerEl = document.querySelector<HTMLElement>('#ai-assistant-drawer');
        const noticeEl = document.querySelector<HTMLElement>('[data-testid="ai-privacy-notice"]');
        const linkEl = document.querySelector<HTMLElement>('[data-testid="ai-privacy-policy-link"]');
        const inputEl = document.querySelector<HTMLElement>(
          'textarea[aria-describedby^="ai-assistant-privacy-notice-"]'
        );
        const sendEl = document.querySelector<HTMLElement>(
          'button[aria-label="Send message to AI Assistant"]'
        );
        const dockEl = document.querySelector<HTMLElement>('[data-floating-workspace-actions="true"]');
        const headerEl = document.querySelector<HTMLElement>('header');

        const rect = (el: HTMLElement | null) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
        };

        const overlaps = (
          a: ReturnType<typeof rect>,
          b: ReturnType<typeof rect>
        ): boolean => {
          if (!a || !b || a.width === 0 || a.height === 0 || b.width === 0 || b.height === 0) return false;
          return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        };

        const isVisibleHit = (el: HTMLElement | null): boolean => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return false;
          const hit = document.elementFromPoint(cx, cy);
          return Boolean(hit && (el.contains(hit) || hit.contains(el)));
        };

        const isCoveredByDock = (el: HTMLElement | null): boolean => {
          if (!el || !dockEl) return false;
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(hit && dockEl.contains(hit));
        };

        const nRect = rect(noticeEl);
        const lRect = rect(linkEl);
        const iRect = rect(inputEl);
        const sRect = rect(sendEl);
        const dRect = rect(drawerEl);
        const dockButtons = Array.from(
          dockEl?.querySelectorAll<HTMLElement>('button') ?? []
        ).map((b) => rect(b));
        const navRect = headerEl && !drawerEl?.contains(headerEl) ? rect(headerEl) : null;

        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          nRect,
          lRect,
          iRect,
          sRect,
          dRect,
          noticeInViewport: Boolean(
            nRect &&
              nRect.width > 0 &&
              nRect.height > 0 &&
              nRect.top >= 0 &&
              nRect.left >= 0 &&
              nRect.bottom <= window.innerHeight + 1 &&
              nRect.right <= window.innerWidth + 1
          ),
          linkInViewport: Boolean(
            lRect &&
              lRect.width > 0 &&
              lRect.height > 0 &&
              lRect.top >= 0 &&
              lRect.bottom <= window.innerHeight + 1
          ),
          noticeHitVisible: isVisibleHit(noticeEl),
          linkHitVisible: isVisibleHit(linkEl),
          inputHitVisible: isVisibleHit(inputEl),
          sendHitVisible: isVisibleHit(sendEl),
          linkCoveredByDock: isCoveredByDock(linkEl),
          sendCoveredByDock: isCoveredByDock(sendEl),
          noticeOverlapsInput: overlaps(nRect, iRect),
          noticeOverlapsSend: overlaps(nRect, sRect),
          noticeOverlapsDockButton: dockButtons.some((b) => overlaps(nRect, b)),
          noticeCoveredByNav: Boolean(
            navRect &&
              nRect &&
              overlaps(nRect, navRect) &&
              (() => {
                const hit = document.elementFromPoint(
                  nRect.left + nRect.width / 2,
                  nRect.top + nRect.height / 2
                );
                return Boolean(hit && headerEl?.contains(hit));
              })()
          ),
        };
      });

      expect(metrics.noticeInViewport, `Notice must be inside viewport without scrolling: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.linkInViewport, `Privacy Policy link must be inside viewport without scrolling: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.noticeHitVisible, `Notice center must be unobstructed: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.linkHitVisible, `Privacy Policy link must be unobstructed: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.inputHitVisible, `Composer input must be unobstructed: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.sendHitVisible, `Send button must be unobstructed: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.linkCoveredByDock).toBe(false);
      expect(metrics.sendCoveredByDock).toBe(false);
      expect(metrics.noticeOverlapsInput).toBe(false);
      expect(metrics.noticeOverlapsSend).toBe(false);
      expect(metrics.noticeOverlapsDockButton).toBe(false);
      expect(metrics.noticeCoveredByNav).toBe(false);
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

    // 2. Campaign Room 01 — enter private notes & answer draft, verify Hint stays independent, and verify Ask Gemini excludes notes/drafts
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    const campaignNotes = page.locator('#campaign-room-notes-1');
    await expect(campaignNotes).toBeVisible();
    await campaignNotes.fill('Campaign private note DO NOT SEND');

    const campaignDraftInput = page.locator('input[type="text"], input:not([type])').first();
    let campaignDraftMarker = '';
    if ((await campaignDraftInput.count()) > 0 && (await campaignDraftInput.isVisible())) {
      campaignDraftMarker = 'CAMPAIGN_DRAFT_IOC_DO_NOT_SEND';
      await campaignDraftInput.fill(campaignDraftMarker);
    }

    // Predefined Hint button works unobstructed without invoking AI Assistant
    await page.locator('button[data-hint-floating="true"]').click();
    const revealHintBtn = page.locator('button[data-hint-reveal-next="true"]');
    await expect(revealHintBtn).toBeVisible();
    await revealHintBtn.click();
    await expect(page.getByTestId('hint-usage-counter')).toContainText('(1/3)');
    expect(capturedTutorRequests).toHaveLength(0);
    await page.locator('button[data-hint-floating="true"]').click();

    // Open AI Assistant inside Room 01 and send a manual question
    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await expect(notice).toContainText(EXPECTED_PRIVACY_TEXT);
    await composer.fill('Explain the email header spoof — manual note: check SPF.');
    await sendBtn.click();
    await expect(drawer.getByText('Verified AI mock response for Phase 1.3.')).toBeVisible();

    const campReq = capturedTutorRequests[0];
    expect(campReq).toMatchObject({
      challengeType: 'campaign',
      roomId: 1,
      question: 'Explain the email header spoof — manual note: check SPF.',
      stream: true,
    });
    const campReqJson = JSON.stringify(campReq);
    expect(campReqJson).not.toContain('Campaign private note DO NOT SEND');
    if (campaignDraftMarker) {
      expect(campReqJson).not.toContain(campaignDraftMarker);
    }
    const campCp = (campReq.clientProgress ?? {}) as Record<string, unknown>;
    expect('notes' in campCp).toBe(false);
    expect('answerDraft' in campCp).toBe(false);
    expect('currentAnswerDraft' in campReq).toBe(false);
    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();
    await expect(campaignNotes).toHaveValue('Campaign private note DO NOT SEND');

    // 3. Training Academy — open first guest challenge, add note & select answer, verify notice & exclusion of notes/drafts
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

    const academyFirstChoice = page.locator('[data-investigation-field-id] button').first();
    if ((await academyFirstChoice.count()) > 0) {
      await academyFirstChoice.click();
    }

    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await composer.fill('Summarize this Academy artifact.');
    await sendBtn.click();
    await expect(drawer.getByText('Verified AI mock response for Phase 1.3.').nth(1)).toBeVisible();

    const acadReq = capturedTutorRequests[1];
    expect(acadReq).toMatchObject({
      challengeType: 'academy',
      question: 'Summarize this Academy artifact.',
    });
    expect(JSON.stringify(acadReq)).not.toContain('Academy note for payload check');
    const acadCp = (acadReq.clientProgress ?? {}) as Record<string, unknown>;
    expect('notes' in acadCp).toBe(false);
    expect('answerDraft' in acadCp).toBe(false);
    expect('currentAnswerDraft' in acadReq).toBe(false);
    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();
    await expect(academyNotes).toHaveValue('Academy note for payload check');

    // 4. Dynamic Challenge Mode (guest sample) — verify notice, preserved manual message & history, and exclusion of notes/drafts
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

    const dynamicFirstChoice = page.locator('[data-investigation-field-id] button').first();
    if ((await dynamicFirstChoice.count()) > 0) {
      await dynamicFirstChoice.click();
    }

    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(notice).toBeVisible();
    await composer.fill('What DNS pattern stands out? Manual check: UDP/53 TXT');
    await sendBtn.click();
    await expect(drawer.getByText('Verified AI mock response for Phase 1.3.').nth(2)).toBeVisible();

    const dynReq = capturedTutorRequests[2];
    expect(dynReq).toMatchObject({
      challengeType: 'dynamic',
      question: 'What DNS pattern stands out? Manual check: UDP/53 TXT',
    });
    expect(Array.isArray(dynReq.history) && dynReq.history.length).toBeGreaterThan(0);
    expect(JSON.stringify(dynReq)).not.toContain('Dynamic note for payload check');
    const dynCp = (dynReq.clientProgress ?? {}) as Record<string, unknown>;
    expect('notes' in dynCp).toBe(false);
    expect('answerDraft' in dynCp).toBe(false);
    expect('currentAnswerDraft' in dynReq).toBe(false);
    await expect(dynamicNotes).toHaveValue('Dynamic note for payload check');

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
    await completeEligibilityGate(page);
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

  test('keeps AI privacy notice visibly pinned in viewport without scrolling across empty conversations, long conversations, history scrolling, reopening, and 320x640 mobile', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    let replyCounter = 0;
    await page.route('**/api/tutor/chat', async (route) => {
      replyCounter += 1;
      const longReply = [
        `Turn ${replyCounter} analysis: inspect the firewall ACL rule ordering, packet capture SYN/ACK retries, and outbound DNS telemetry carefully.`,
        `Paragraph 2 (${replyCounter}): cross-reference the timestamps in the syslog stream against the proxy access entries to verify the initial pivot host and affected subnet.`,
        `Paragraph 3 (${replyCounter}): document your remediation steps including explicit deny rules, credential rotation, and egress filtering validation before final submission.`,
      ].join('\n\n');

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
                dailyUsed: replyCounter,
                dailyLimit: 25,
                monthlyUsed: replyCounter,
                monthlyLimit: 250,
              },
            },
          },
          { event: 'delta', data: { text: longReply } },
          {
            event: 'done',
            data: {
              reply: longReply,
              mode: 'active_learning',
              quota: {
                unlimited: false,
                dailyUsed: replyCounter,
                dailyLimit: 25,
                monthlyUsed: replyCounter,
                monthlyLimit: 250,
              },
            },
          },
        ]),
      });
    });

    const assertNoticePinnedAndUnobstructed = async (label: string) => {
      await expect(page.locator('#ai-assistant-drawer')).toHaveAttribute('data-drawer-state', 'open');
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const d = document.querySelector<HTMLElement>('#ai-assistant-drawer');
            if (!d) return false;
            const r = d.getBoundingClientRect();
            return (
              r.width > 0 &&
              r.height > 0 &&
              r.left >= -1 &&
              r.right <= window.innerWidth + 1 &&
              r.top >= -1 &&
              r.bottom <= window.innerHeight + 1
            );
          })
        )
        .toBe(true);
      const metrics = await page.evaluate(() => {
        const drawerEl = document.querySelector<HTMLElement>('#ai-assistant-drawer');
        const noticeEl = document.querySelector<HTMLElement>('[data-testid="ai-privacy-notice"]');
        const linkEl = document.querySelector<HTMLElement>('[data-testid="ai-privacy-policy-link"]');
        const inputEl = document.querySelector<HTMLElement>(
          'textarea[aria-describedby^="ai-assistant-privacy-notice-"]'
        );
        const sendEl = document.querySelector<HTMLElement>(
          'button[aria-label="Send message to AI Assistant"]'
        );
        const dockEl = document.querySelector<HTMLElement>('[data-floating-workspace-actions="true"]');
        const headerEl = document.querySelector<HTMLElement>('header');
        const scrollEl = drawerEl?.querySelector<HTMLElement>('.overflow-y-auto') ?? null;

        const rect = (el: HTMLElement | null) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return {
            top: Math.round(r.top),
            bottom: Math.round(r.bottom),
            left: Math.round(r.left),
            right: Math.round(r.right),
            width: Math.round(r.width),
            height: Math.round(r.height),
          };
        };

        const overlaps = (a: ReturnType<typeof rect>, b: ReturnType<typeof rect>): boolean => {
          if (!a || !b || a.width === 0 || a.height === 0 || b.width === 0 || b.height === 0) return false;
          return a.left < b.right - 1 && a.right > b.left + 1 && a.top < b.bottom - 1 && a.bottom > b.top + 1;
        };

        const hitVisible = (el: HTMLElement | null): boolean => {
          if (!el) return false;
          const r = el.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          if (cx < 0 || cy < 0 || cx > window.innerWidth || cy > window.innerHeight) return false;
          const hit = document.elementFromPoint(cx, cy);
          return Boolean(hit && (el.contains(hit) || hit.contains(el)));
        };

        const nRect = rect(noticeEl);
        const lRect = rect(linkEl);
        const iRect = rect(inputEl);
        const sRect = rect(sendEl);
        const dRect = rect(drawerEl);
        const dockButtons = Array.from(dockEl?.querySelectorAll<HTMLElement>('button') ?? []).map(
          (btn) => rect(btn)
        );
        const navRect = headerEl && !drawerEl?.contains(headerEl) ? rect(headerEl) : null;

        return {
          vw: window.innerWidth,
          vh: window.innerHeight,
          scrollTop: scrollEl ? Math.round(scrollEl.scrollTop) : null,
          scrollHeight: scrollEl ? Math.round(scrollEl.scrollHeight) : null,
          clientHeight: scrollEl ? Math.round(scrollEl.clientHeight) : null,
          noticeInsideScrollArea: Boolean(scrollEl && noticeEl && scrollEl.contains(noticeEl)),
          nRect,
          lRect,
          iRect,
          sRect,
          dRect,
          dockButtons,
          noticeInViewport: Boolean(
            nRect &&
              dRect &&
              nRect.width > 0 &&
              nRect.height > 0 &&
              nRect.top >= Math.max(0, dRect.top) &&
              nRect.left >= Math.max(0, dRect.left) &&
              nRect.bottom <= Math.min(window.innerHeight, dRect.bottom) + 1 &&
              nRect.right <= Math.min(window.innerWidth, dRect.right) + 1
          ),
          linkInViewport: Boolean(
            lRect &&
              dRect &&
              lRect.width > 0 &&
              lRect.height > 0 &&
              lRect.top >= Math.max(0, dRect.top) &&
              lRect.bottom <= Math.min(window.innerHeight, dRect.bottom) + 1
          ),
          noticeHitVisible: hitVisible(noticeEl),
          linkHitVisible: hitVisible(linkEl),
          inputHitVisible: hitVisible(inputEl),
          sendHitVisible: hitVisible(sendEl),
          noticeOverlapsInput: overlaps(nRect, iRect),
          noticeOverlapsSend: overlaps(nRect, sRect),
          noticeOverlapsDock: dockButtons.some((b) => overlaps(nRect, b)),
          inputOverlapsDock: dockButtons.some((b) => overlaps(iRect, b)),
          sendOverlapsDock: dockButtons.some((b) => overlaps(sRect, b)),
          noticeCoveredByNav: Boolean(
            navRect &&
              nRect &&
              overlaps(nRect, navRect) &&
              (() => {
                const hit = document.elementFromPoint(
                  nRect.left + nRect.width / 2,
                  nRect.top + nRect.height / 2
                );
                return Boolean(hit && headerEl?.contains(hit));
              })()
          ),
        };
      });

      expect(metrics.noticeInsideScrollArea, `[${label}] Notice must not be inside scrollable conversation area: ${JSON.stringify(metrics)}`).toBe(false);
      expect(metrics.noticeInViewport, `[${label}] Notice must be fully in viewport without scrolling: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.linkInViewport, `[${label}] Privacy Policy link must be fully in viewport without scrolling: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.noticeHitVisible, `[${label}] Notice must be directly visible (unobstructed): ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.linkHitVisible, `[${label}] Privacy Policy link must be clickable (unobstructed): ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.inputHitVisible, `[${label}] Composer input must be unobstructed: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.sendHitVisible, `[${label}] Send button must be unobstructed: ${JSON.stringify(metrics)}`).toBe(true);
      expect(metrics.noticeOverlapsInput, `[${label}] Notice must not overlap input: ${JSON.stringify(metrics)}`).toBe(false);
      expect(metrics.noticeOverlapsSend, `[${label}] Notice must not overlap Send button: ${JSON.stringify(metrics)}`).toBe(false);
      expect(metrics.noticeOverlapsDock, `[${label}] Notice must not overlap floating actions: ${JSON.stringify(metrics)}`).toBe(false);
      expect(metrics.inputOverlapsDock, `[${label}] Input must not overlap floating actions: ${JSON.stringify(metrics)}`).toBe(false);
      expect(metrics.sendOverlapsDock, `[${label}] Send button must not overlap floating actions: ${JSON.stringify(metrics)}`).toBe(false);
      expect(metrics.noticeCoveredByNav, `[${label}] Notice must not be covered by navigation: ${JSON.stringify(metrics)}`).toBe(false);
    };

    const scrollConversationAndVerify = async (prefix: string) => {
      const scrollStats = await page.evaluate(() => {
        const scrollEl = document.querySelector<HTMLElement>('#ai-assistant-drawer .overflow-y-auto');
        if (!scrollEl) return null;
        return {
          scrollHeight: scrollEl.scrollHeight,
          clientHeight: scrollEl.clientHeight,
        };
      });
      expect(scrollStats).not.toBeNull();
      expect(
        scrollStats!.scrollHeight,
        `[${prefix}] Conversation must be long enough to overflow and scroll`
      ).toBeGreaterThan(scrollStats!.clientHeight + 80);

      // Scroll to very top of conversation history
      await page.evaluate(() => {
        const scrollEl = document.querySelector<HTMLElement>('#ai-assistant-drawer .overflow-y-auto');
        if (scrollEl) scrollEl.scrollTop = 0;
      });
      await assertNoticePinnedAndUnobstructed(`${prefix} — scrolled to top`);

      // Scroll to middle of conversation history
      await page.evaluate(() => {
        const scrollEl = document.querySelector<HTMLElement>('#ai-assistant-drawer .overflow-y-auto');
        if (scrollEl) scrollEl.scrollTop = Math.floor((scrollEl.scrollHeight - scrollEl.clientHeight) / 2);
      });
      await assertNoticePinnedAndUnobstructed(`${prefix} — scrolled to middle`);

      // Scroll to bottom of conversation history
      await page.evaluate(() => {
        const scrollEl = document.querySelector<HTMLElement>('#ai-assistant-drawer .overflow-y-auto');
        if (scrollEl) scrollEl.scrollTop = scrollEl.scrollHeight;
      });
      await assertNoticePinnedAndUnobstructed(`${prefix} — scrolled to bottom`);
    };

    // Enter Campaign Room 01 so BOTH Hint and AI Assistant floating buttons are active
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await expect(page.getByRole('heading', { name: 'Think Like a Defender.' })).toBeVisible({
      timeout: 20_000,
    });
    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();

    const drawer = page.locator('#ai-assistant-drawer');
    const composer = drawer.getByLabel('Message AI Assistant');
    const sendBtn = drawer.getByRole('button', { name: 'Send message to AI Assistant' });

    // 1. Empty conversation on default viewport (desktop 1280x720 or mobile 390x844)
    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByTestId('ai-privacy-notice')).toContainText(EXPECTED_PRIVACY_TEXT);
    await assertNoticePinnedAndUnobstructed('Default viewport — empty conversation');

    // 2. Empty conversation on narrow 320x640 viewport
    const originalViewport = page.viewportSize();
    await page.setViewportSize({ width: 320, height: 640 });
    await assertNoticePinnedAndUnobstructed('320x640 viewport — empty conversation');
    if (originalViewport) {
      await page.setViewportSize(originalViewport);
    }

    // 3. Build a long conversation (5 multi-paragraph turns) so history overflows cleanly
    for (let i = 1; i <= 5; i += 1) {
      await composer.fill(`Investigation question turn ${i} regarding spoofed headers and logs.`);
      await sendBtn.click();
      await expect(drawer.getByText(`Turn ${i} analysis:`)).toBeVisible();
    }

    // 4. Verify long conversation & scrolling through history on default viewport
    await assertNoticePinnedAndUnobstructed('Default viewport — long conversation');
    await scrollConversationAndVerify('Default viewport');

    // 5. Close and reopen existing long conversation on default viewport
    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();
    await expect(drawer).toBeHidden();
    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText('Turn 5 analysis:')).toBeVisible();
    await assertNoticePinnedAndUnobstructed('Default viewport — reopened long conversation');

    // 6. Verify long conversation, scrolling through history, and reopening at 320x640 viewport
    await page.setViewportSize({ width: 320, height: 640 });
    await assertNoticePinnedAndUnobstructed('320x640 viewport — long conversation');
    await scrollConversationAndVerify('320x640 viewport');

    await drawer.getByRole('button', { name: 'Close AI Assistant' }).click();
    await expect(drawer).toBeHidden();
    await page.getByRole('button', { name: 'Open AI Assistant drawer' }).click();
    await expect(drawer).toBeVisible();
    await assertNoticePinnedAndUnobstructed('320x640 viewport — reopened long conversation');

    // Also confirm Light theme at 320x640 with long conversation preserves readability and zero overflow
    await assertDomAndLayoutIntegrity(page, 'AI Privacy Notice Pinned (320x640 Long Conversation)');
    if (originalViewport) {
      await page.setViewportSize(originalViewport);
    }

    expect(pageErrors).toEqual([]);
  });
});
