import { expect, test } from '@playwright/test';

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
  ).toBeLessThanOrEqual(metrics.clientWidth + 2);
}

test.describe('Global Contact Footer & Feedback Workflows', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('displays compact global footer across views with clickable contact email and preserves active room progress when opening/closing modals', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Train in open labs/i })).toBeVisible();

    const footer = page.locator('footer[aria-label="Global contact and feedback"]');
    await expect(footer).toBeVisible();

    const contactLink = footer.getByRole('link', { name: 'breachroom2026@gmail.com' });
    await expect(contactLink).toBeVisible();
    await expect(contactLink).toHaveAttribute('href', 'mailto:breachroom2026@gmail.com');
    await expect(footer.getByRole('button', { name: /Share Feedback/i })).toBeVisible();
    await expect(footer.getByRole('button', { name: /Report a Bug/i })).toBeVisible();
    await expect(footer.getByRole('button', { name: /Request a Feature/i })).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Home with Global Footer');

    // Navigate to Campaign Mode -> Launch Room 01
    await page.getByRole('button', { name: /Prove Your Skills/i }).click();
    await expect(page.getByRole('heading', { name: /Campaign Mode · Prove Your Skills/i })).toBeVisible();
    await expect(footer).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Campaign Hub with Global Footer');

    await page.getByRole('button', { name: /^Enter Room$/i }).first().click();
    await expect(page.getByRole('heading', { name: /The Poisoned Inbox/i })).toBeVisible();
    await expect(footer).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Active Room 01 with Global Footer');

    // Make in-progress puzzle state in Room 01 (flag Message 01 as phishing & extract domain IOC)
    await page.getByRole('button', { name: /Flag Phishing/i }).click();
    await page.getByRole('button', { name: /Extract Domain IOC/i }).click();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();
    await expect(page.getByText(/Active SSO Spoof Domain:\s*rnicrosoft-sso\.com/i)).toBeVisible();

    // Open Bug Report modal from footer while in Room 01
    await footer.getByRole('button', { name: /Report a Bug/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'Report a Bug' })).toBeVisible();

    // Verify reviewable non-sensitive diagnostics show active room context and no secrets
    const diagnostics = dialog.getByTestId('feedback-diagnostics-review');
    await expect(diagnostics).toBeVisible();
    await expect(diagnostics).toContainText('Campaign Mode');
    await expect(diagnostics).toContainText('room-01');
    await expect(diagnostics).toContainText('The Poisoned Inbox');
    await expect(diagnostics).toContainText('1.0.0');

    // Close modal and verify Room 01 puzzle progress was NOT lost
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('1 / 4 reviewed')).toBeVisible();
    await expect(page.getByText(/Active SSO Spoof Domain:\s*rnicrosoft-sso\.com/i)).toBeVisible();

    // Also verify footer exists in Dynamic Challenge Mode
    await page.getByRole('button', { name: /Back to Campaign/i }).click();
    await page.getByRole('button', { name: /Breachroom/i }).click();
    await page.getByRole('button', { name: /Train Your Skills/i }).click();
    await expect(page.getByRole('heading', { name: /Dynamic Challenge Mode/i })).toBeVisible();
    await expect(footer).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Dynamic Challenge Mode with Global Footer');
  });

  test('supports direct email delivery confirmation when backend provider accepts feedback', async ({
    page,
  }) => {
    await page.route('**/api/feedback/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          directDeliveryEnabled: true,
          contactEmail: 'breachroom2026@gmail.com',
        }),
      });
    });

    await page.route('**/api/feedback', async (route) => {
      const payload = route.request().postDataJSON() as {
        kind: string;
        title?: string;
        mode?: string;
        rating?: number;
      };
      const subject =
        payload.kind === 'bug'
          ? `[Breachroom Bug Report] ${payload.title}`
          : payload.kind === 'feature'
            ? `[Breachroom Feature Request] ${payload.title}`
            : `[Breachroom Feedback] ${payload.mode}${payload.rating ? ` (${payload.rating}/5)` : ''}`;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          delivered: true,
          messageId: 'e2e_confirmed_msg_1',
          subject,
        }),
      });
    });

    await page.goto('/');
    const footer = page.locator('footer[aria-label="Global contact and feedback"]');

    // Submit Bug Report
    await footer.getByRole('button', { name: /Report a Bug/i }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/Bug title/i).fill('Evidence tab highlight disappears on mobile');
    await dialog
      .getByLabel(/^Description/i)
      .fill('After marking line 3 and switching tabs, the highlight indicator disappears.');
    await dialog.getByLabel(/Steps to reproduce/i).fill('1. Mark line 3\n2. Switch tabs\n3. Return');
    await dialog.getByLabel(/Expected behavior/i).fill('Line 3 stays marked.');
    await dialog.getByLabel(/Actual behavior/i).fill('Mark disappears.');
    await dialog.getByRole('button', { name: /Submit Bug Report/i }).click();

    await expect(dialog.getByTestId('feedback-success-panel')).toBeVisible();
    await expect(dialog.getByTestId('feedback-success-panel')).toContainText(
      '[Breachroom Bug Report] Evidence tab highlight disappears on mobile'
    );
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    // Submit Feature Request
    await footer.getByRole('button', { name: /Request a Feature/i }).click();
    await expect(dialog.getByRole('heading', { name: 'Request a Feature' })).toBeVisible();
    await dialog.getByLabel(/Feature title/i).fill('Add dark high-contrast log theme');
    await dialog
      .getByLabel(/Feature description/i)
      .fill('Provide an optional high-contrast palette for long forensic log inspection.');
    await dialog
      .getByLabel(/Why the feature would be useful/i)
      .fill('Improves readability for analysts during extended Dynamic Challenge sessions.');
    await dialog.getByRole('button', { name: /Submit Feature Request/i }).click();

    await expect(dialog.getByTestId('feedback-success-panel')).toBeVisible();
    await expect(dialog.getByTestId('feedback-success-panel')).toContainText(
      '[Breachroom Feature Request] Add dark high-contrast log theme'
    );
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    // Submit Share Feedback
    await footer.getByRole('button', { name: /Share Feedback/i }).click();
    await expect(dialog.getByRole('heading', { name: 'Share Feedback' })).toBeVisible();
    await dialog.getByRole('radio', { name: '5 stars' }).click();
    await dialog.getByRole('radio', { name: 'Overall Experience' }).click();
    await dialog.getByLabel(/What did you like\?/i).fill('Realistic investigation flows and crisp UI.');
    await dialog.getByRole('button', { name: /Send Feedback/i }).click();

    await expect(dialog.getByTestId('feedback-success-panel')).toBeVisible();
    await expect(dialog.getByTestId('feedback-success-panel')).toContainText(
      '[Breachroom Feedback] Overall Experience (5/5)'
    );
  });

  test('provides functional pre-filled mailto fallback when email delivery is unconfigured', async ({
    page,
  }) => {
    await page.route('**/api/feedback/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          directDeliveryEnabled: false,
          dailyLimitReached: false,
          contactEmail: 'breachroom2026@gmail.com',
        }),
      });
    });

    await page.route('**/api/feedback', async (route) => {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          delivered: false,
          fallbackMode: 'mailto',
          error:
            'Direct email delivery is not configured on this server. Use the pre-filled email option below to send your feedback.',
        }),
      });
    });

    await page.goto('/');
    const footer = page.locator('footer[aria-label="Global contact and feedback"]');
    await footer.getByRole('button', { name: /Request a Feature/i }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/Feature title/i).fill('Practice bookmark tags');
    await dialog
      .getByLabel(/Feature description/i)
      .fill('Allow users to tag bookmarked evidence lines with short labels like IOC or Lateral.');
    await dialog
      .getByLabel(/Why the feature would be useful/i)
      .fill('Helps organize multi-artifact findings in Expert scenarios.');

    // Wait briefly so anti-bot minimum dwell threshold passes naturally
    await page.waitForTimeout(900);
    await dialog.getByRole('button', { name: /Submit Feature Request/i }).click();

    const fallbackPanel = dialog.getByTestId('feedback-mailto-fallback');
    await expect(fallbackPanel).toBeVisible();
    await expect(dialog.getByTestId('feedback-success-panel')).toBeHidden();

    const mailtoHref = await dialog.getByTestId('feedback-mailto-link').getAttribute('href');
    expect(mailtoHref).toBeTruthy();
    expect(mailtoHref!.startsWith('mailto:breachroom2026@gmail.com?subject=')).toBe(true);
    expect(decodeURIComponent(mailtoHref!)).toContain(
      '[Breachroom Feature Request] Practice bookmark tags'
    );
  });

  test('disables direct submission, displays daily limit message, preserves form fields, and exposes mailto fallback when 50/day limit is reached', async ({
    page,
  }) => {
    await page.route('**/api/feedback/status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          directDeliveryEnabled: true,
          dailyLimitReached: false,
          contactEmail: 'breachroom2026@gmail.com',
        }),
      });
    });

    await page.route('**/api/feedback', async (route) => {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          delivered: false,
          dailyLimitReached: true,
          fallbackMode: 'mailto',
          error:
            'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.',
        }),
      });
    });

    await page.goto('/');
    const footer = page.locator('footer[aria-label="Global contact and feedback"]');
    await footer.getByRole('button', { name: /Report a Bug/i }).click();

    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/Bug title/i).fill('Daily limit preserved bug title');
    await dialog
      .getByLabel(/^Description/i)
      .fill('User typed a full bug description before the 50/day cap was hit.');
    await dialog.getByLabel(/Steps to reproduce/i).fill('1. Fill out form\n2. Click Submit');

    await dialog.getByRole('button', { name: /Submit Bug Report/i }).click();

    const banner = dialog.getByTestId('feedback-daily-limit-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveText(
      'Our daily feedback submission limit has been reached. Please try again tomorrow or contact us directly at breachroom2026@gmail.com.'
    );
    await expect(dialog.getByRole('button', { name: /Submit Bug Report/i })).toBeDisabled();
    await expect(dialog.getByLabel(/Bug title/i)).toHaveValue('Daily limit preserved bug title');
    await expect(dialog.getByLabel(/^Description/i)).toHaveValue(
      'User typed a full bug description before the 50/day cap was hit.'
    );

    const mailtoHref = await dialog.getByTestId('feedback-mailto-link').getAttribute('href');
    expect(mailtoHref).toBeTruthy();
    expect(decodeURIComponent(mailtoHref!)).toContain('Daily limit preserved bug title');
  });
});
