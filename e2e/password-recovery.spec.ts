import type { Page, Route } from '@playwright/test';
import { expect, test } from './helpers/testFixtures';
import {
  assertDomAndLayoutIntegrity,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

const NEUTRAL_CONFIRMATION =
  'If an account exists for this email address, a password reset link will be sent.';

type ResetMockBehavior = 'ok' | 'user_not_found' | 'rate_limit' | 'network_error' | 'held_ok';

interface RecordedResetRequest {
  email?: string;
  requestType?: string;
}

async function installPasswordResetMock(page: Page) {
  await installMockFirebaseAuth(page);

  let behavior: ResetMockBehavior = 'ok';
  const requests: RecordedResetRequest[] = [];
  let releaseHeldRequest: (() => void) | null = null;
  let heldPromise: Promise<void> | null = null;

  const setBehavior = (next: ResetMockBehavior) => {
    behavior = next;
    if (next === 'held_ok') {
      heldPromise = new Promise<void>((resolve) => {
        releaseHeldRequest = resolve;
      });
    } else {
      releaseHeldRequest = null;
      heldPromise = null;
    }
  };

  await page.route('**/*identitytoolkit.googleapis.com/**accounts:sendOobCode**', async (route: Route) => {
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
    } catch {
      payload = {};
    }

    const requestType = typeof payload.requestType === 'string' ? payload.requestType : undefined;
    const email = typeof payload.email === 'string' ? payload.email : undefined;

    if (requestType === 'PASSWORD_RESET') {
      requests.push({ email, requestType });

      if (behavior === 'held_ok' && heldPromise) {
        await heldPromise;
      }

      if (behavior === 'network_error') {
        await route.abort('failed');
        return;
      }

      if (behavior === 'user_not_found') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 400,
              message: 'EMAIL_NOT_FOUND',
              errors: [{ message: 'EMAIL_NOT_FOUND', domain: 'global', reason: 'invalid' }],
            },
          }),
        });
        return;
      }

      if (behavior === 'rate_limit') {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 400,
              message: 'TOO_MANY_ATTEMPTS_TRY_LATER',
              errors: [
                { message: 'TOO_MANY_ATTEMPTS_TRY_LATER', domain: 'global', reason: 'invalid' },
              ],
            },
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetOobConfirmationCodeResponse',
          email: email ?? '',
        }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ kind: 'identitytoolkit#GetOobConfirmationCodeResponse' }),
    });
  });

  return {
    setBehavior,
    getRequests: () => [...requests],
    releaseHeld() {
      releaseHeldRequest?.();
    },
  };
}

async function openSignInDialog(page: Page) {
  const signInBtn = page.getByRole('banner').getByRole('button', { name: 'Sign In' });
  await expect(signInBtn).toBeVisible({ timeout: 15_000 });
  await signInBtn.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible({ timeout: 10_000 });
  return dialog;
}

test.describe('Password recovery flow (Firebase Auth mocked)', () => {
  test('opens and closes recovery form, pre-populates email, and shows Forgot password only on Sign In', async ({
    page,
  }) => {
    const resetMock = await installPasswordResetMock(page);
    await page.goto('/');

    const dialog = await openSignInDialog(page);
    await expect(dialog.getByRole('heading', { name: 'Sign In to Sync & Verify' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Continue with Google' })).toBeVisible();

    const passwordInput = dialog.getByLabel('Password');
    const forgotBtn = dialog.getByTestId('auth-forgot-password-btn');
    await expect(forgotBtn).toBeVisible();
    await expect(forgotBtn).toHaveText('Forgot password?');

    // Verify "Forgot password?" is positioned below the password field
    const passwordBox = await passwordInput.boundingBox();
    const forgotBox = await forgotBtn.boundingBox();
    expect(passwordBox).not.toBeNull();
    expect(forgotBox).not.toBeNull();
    expect(forgotBox!.y).toBeGreaterThanOrEqual(passwordBox!.y + passwordBox!.height - 2);

    // Register mode must not show the sign-in "Forgot password?" link
    await dialog.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(dialog.getByRole('heading', { name: 'Create Operator Account' })).toBeVisible();
    await expect(forgotBtn).toBeHidden();

    // Return to Sign In, type an email, and switch to password recovery
    await dialog.getByRole('button', { name: 'Sign In', exact: true }).click();
    const enteredEmail = 'operator.recovery@breachroom.test';
    await dialog.getByLabel('Email Address').fill(enteredEmail);
    await forgotBtn.click();

    await expect(dialog.getByRole('heading', { name: 'Reset Your Password' })).toBeVisible();
    await expect(dialog.getByLabel('Email Address')).toHaveValue(enteredEmail);
    await expect(dialog.getByRole('button', { name: 'Send reset link' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Back to sign in' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Continue with Google' })).toBeHidden();

    // "Back to sign in" restores the sign-in form with the email preserved
    await dialog.getByRole('button', { name: 'Back to sign in' }).click();
    await expect(dialog.getByRole('heading', { name: 'Sign In to Sync & Verify' })).toBeVisible();
    await expect(dialog.getByLabel('Email Address')).toHaveValue(enteredEmail);
    await expect(dialog.getByRole('button', { name: 'Continue with Google' })).toBeVisible();

    // Re-open recovery and close via Escape key
    await forgotBtn.click();
    await expect(dialog.getByRole('heading', { name: 'Reset Your Password' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Re-open modal resets cleanly to Sign In; verify close button dismisses recovery view
    const reopenedDialog = await openSignInDialog(page);
    await expect(
      reopenedDialog.getByRole('heading', { name: 'Sign In to Sync & Verify' })
    ).toBeVisible();
    await reopenedDialog.getByTestId('auth-forgot-password-btn').click();
    await expect(
      reopenedDialog.getByRole('heading', { name: 'Reset Your Password' })
    ).toBeVisible();
    await reopenedDialog.getByRole('button', { name: 'Close sign in dialog' }).click();
    await expect(reopenedDialog).toBeHidden();

    expect(resetMock.getRequests()).toHaveLength(0);
  });

  test('validates empty and invalid email formats without sending Firebase requests', async ({
    page,
  }) => {
    const resetMock = await installPasswordResetMock(page);
    await page.goto('/');

    const dialog = await openSignInDialog(page);
    await dialog.getByTestId('auth-forgot-password-btn').click();

    const emailInput = dialog.getByLabel('Email Address');
    const sendBtn = dialog.getByTestId('auth-send-reset-btn');
    const errorAlert = dialog.getByTestId('auth-modal-error');

    // Empty submission
    await emailInput.fill('   ');
    await sendBtn.click();
    await expect(errorAlert).toBeVisible();
    await expect(errorAlert).toContainText('Enter a valid email address.');
    await expect(dialog.getByTestId('auth-reset-confirmation')).toBeHidden();
    expect(resetMock.getRequests()).toHaveLength(0);

    // Malformed email without @
    await emailInput.fill('analyst-without-at');
    await sendBtn.click();
    await expect(errorAlert).toContainText('Enter a valid email address.');
    expect(resetMock.getRequests()).toHaveLength(0);

    // Malformed email missing TLD
    await emailInput.fill('analyst@domain');
    await sendBtn.click();
    await expect(errorAlert).toContainText('Enter a valid email address.');
    expect(resetMock.getRequests()).toHaveLength(0);
  });

  test('displays identical neutral confirmation for registered and unregistered emails without enumeration', async ({
    page,
  }) => {
    const resetMock = await installPasswordResetMock(page);
    await page.goto('/');

    const dialog = await openSignInDialog(page);
    await dialog.getByLabel('Email Address').fill(`  ${TEST_ACCOUNT_A.email}  `);
    await dialog.getByTestId('auth-forgot-password-btn').click();

    // Registered account -> 200 OK
    resetMock.setBehavior('ok');
    await dialog.getByTestId('auth-send-reset-btn').click();

    const confirmation = dialog.getByTestId('auth-reset-confirmation');
    await expect(confirmation).toBeVisible({ timeout: 10_000 });
    await expect(confirmation).toHaveText(NEUTRAL_CONFIRMATION);
    await expect(dialog.getByTestId('auth-modal-error')).toBeHidden();

    // Unregistered account -> Firebase returns EMAIL_NOT_FOUND, UI must STILL show identical neutral confirmation
    resetMock.setBehavior('user_not_found');
    const unregisteredEmail = 'nonexistent.operator@breachroom.test';
    await dialog.getByLabel('Email Address').fill(unregisteredEmail);
    await dialog.getByTestId('auth-send-reset-btn').click();

    await expect(confirmation).toBeVisible({ timeout: 10_000 });
    await expect(confirmation).toHaveText(NEUTRAL_CONFIRMATION);
    await expect(dialog.getByTestId('auth-modal-error')).toBeHidden();

    const calls = resetMock.getRequests();
    expect(calls).toEqual([
      { email: TEST_ACCOUNT_A.email, requestType: 'PASSWORD_RESET' },
      { email: unregisteredEmail, requestType: 'PASSWORD_RESET' },
    ]);
  });

  test('handles network failures and rate limits gracefully and recovers cleanly on retry', async ({
    page,
  }) => {
    const resetMock = await installPasswordResetMock(page);
    await page.goto('/');

    const dialog = await openSignInDialog(page);
    await dialog.getByTestId('auth-forgot-password-btn').click();
    await dialog.getByLabel('Email Address').fill(TEST_ACCOUNT_A.email);

    const sendBtn = dialog.getByTestId('auth-send-reset-btn');
    const errorAlert = dialog.getByTestId('auth-modal-error');
    const confirmation = dialog.getByTestId('auth-reset-confirmation');

    // 1. Network failure
    resetMock.setBehavior('network_error');
    await sendBtn.click();
    await expect(errorAlert).toBeVisible({ timeout: 10_000 });
    await expect(errorAlert).toContainText(/network error/i);
    await expect(confirmation).toBeHidden();

    // 2. Firebase rate limit (TOO_MANY_ATTEMPTS_TRY_LATER)
    resetMock.setBehavior('rate_limit');
    await sendBtn.click();
    await expect(errorAlert).toBeVisible({ timeout: 10_000 });
    await expect(errorAlert).toContainText(/too many password reset requests/i);
    await expect(confirmation).toBeHidden();

    // 3. Recovery after transient failures
    resetMock.setBehavior('ok');
    await sendBtn.click();
    await expect(confirmation).toBeVisible({ timeout: 10_000 });
    await expect(confirmation).toHaveText(NEUTRAL_CONFIRMATION);
    await expect(errorAlert).toBeHidden();

    expect(resetMock.getRequests()).toHaveLength(3);
  });

  test('prevents duplicate submissions while a reset request is processing', async ({ page }) => {
    const resetMock = await installPasswordResetMock(page);
    await page.goto('/');

    const dialog = await openSignInDialog(page);
    await dialog.getByTestId('auth-forgot-password-btn').click();
    await dialog.getByLabel('Email Address').fill(TEST_ACCOUNT_A.email);

    resetMock.setBehavior('held_ok');

    const sendBtn = dialog.getByTestId('auth-send-reset-btn');
    const backBtn = dialog.getByTestId('auth-back-to-signin-btn');

    // Trigger rapid double submission before the first network request resolves
    await sendBtn.click();
    await expect(sendBtn).toBeDisabled();
    await expect(sendBtn).toContainText('Sending reset link...');
    await expect(backBtn).toBeDisabled();

    // Attempt forced click and Enter submission while in-flight
    await sendBtn.click({ force: true }).catch(() => {});
    await page.keyboard.press('Enter');

    // Confirm only a single Firebase sendOobCode call was issued
    await expect.poll(() => resetMock.getRequests().length).toBe(1);

    // Release in-flight request and verify clean completion
    resetMock.releaseHeld();
    await expect(dialog.getByTestId('auth-reset-confirmation')).toHaveText(NEUTRAL_CONFIRMATION, {
      timeout: 10_000,
    });
    await expect(sendBtn).toBeEnabled();
    await expect(backBtn).toBeEnabled();
    expect(resetMock.getRequests()).toHaveLength(1);
  });

  test('maintains desktop/mobile layout integrity, dark/light themes, and existing authentication', async ({
    page,
  }) => {
    await installPasswordResetMock(page);
    await page.goto('/');

    const dialog = await openSignInDialog(page);
    await dialog.getByTestId('auth-forgot-password-btn').click();
    await expect(dialog.getByRole('heading', { name: 'Reset Your Password' })).toBeVisible();

    // Check layout and bounds in default (dark) theme
    await assertDomAndLayoutIntegrity(page, 'Password recovery modal (dark theme)');
    const viewport = page.viewportSize();
    const cardBox = await dialog.locator('> div').boundingBox();
    expect(viewport).not.toBeNull();
    expect(cardBox).not.toBeNull();
    expect(cardBox!.x).toBeGreaterThanOrEqual(0);
    expect(cardBox!.x + cardBox!.width).toBeLessThanOrEqual(viewport!.width + 1);

    // Close modal, switch to light theme, and re-verify password recovery layout
    await dialog.getByRole('button', { name: 'Close sign in dialog' }).click();
    await expect(dialog).toBeHidden();

    const themeToggle = page.getByTestId('global-theme-toggle');
    await expect(themeToggle).toBeVisible();
    await themeToggle.click();

    const lightDialog = await openSignInDialog(page);
    await lightDialog.getByTestId('auth-forgot-password-btn').click();
    await expect(lightDialog.getByRole('heading', { name: 'Reset Your Password' })).toBeVisible();
    await assertDomAndLayoutIntegrity(page, 'Password recovery modal (light theme)');
    await lightDialog.getByRole('button', { name: 'Close sign in dialog' }).click();
    await expect(lightDialog).toBeHidden();

    // Verify existing email Sign In still works cleanly without regressions
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible();
  });
});
