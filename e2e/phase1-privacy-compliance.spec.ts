import { expect, test } from './helpers/testFixtures';
import {
  ELIGIBILITY_CONFIRMATION_LABEL,
  ELIGIBILITY_ERROR_CODE,
} from '../shared/eligibility';
import {
  assertDomAndLayoutIntegrity,
  installAiAssistantMock,
} from './helpers/breachroomFixtures';

const EXPECTED_AI_PRIVACY_NOTICE =
  'Your messages and relevant challenge context are processed by Google Gemini. Do not share personal information, passwords, confidential company data, or real network configurations. AI-generated responses may contain inaccuracies.';

test.use({ autoConfirmEligibility: false });

test.describe('Phase 1 Pre-Beta Privacy & Compliance E2E Verification', () => {
  test('enforces 18+ eligibility gate on browser & direct API, allows pre-confirmation legal/support access, persists confirmation across reload, and enforces AI privacy notice + opt-in notes/drafts', async ({
    page,
  }) => {
    // 1. Direct API requests before confirming 18+ eligibility must be rejected with 403 eligibility_required
    const unconfirmedAcademy = await page.request.get('/api/academy/catalog');
    expect(unconfirmedAcademy.status()).toBe(403);
    const unconfirmedAcademyBody = await unconfirmedAcademy.json();
    expect(unconfirmedAcademyBody.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    const unconfirmedTutor = await page.request.post('/api/tutor/chat', {
      data: { challengeType: 'general', question: 'Bypass test', history: [], stream: false },
    });
    expect(unconfirmedTutor.status()).toBe(403);
    const unconfirmedTutorBody = await unconfirmedTutor.json();
    expect(unconfirmedTutorBody.errorCode).toBe(ELIGIBILITY_ERROR_CODE);

    // 2. Navigate to Breachroom -> mandatory 18+ eligibility gate blocks gameplay entry
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    const checkbox = page.getByLabel(ELIGIBILITY_CONFIRMATION_LABEL);
    await expect(checkbox).toBeVisible({ timeout: 20_000 });
    await expect(checkbox).not.toBeChecked();

    const continueBtn = page.getByRole('button', { name: /Continue/i });
    await expect(continueBtn).toBeDisabled();
    await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toHaveCount(0);
    await assertDomAndLayoutIntegrity(page, 'EligibilityGate');

    // 3. Public Legal & Privacy Summary modal is accessible without confirming
    await page.getByRole('button', { name: /Legal & Privacy Information/i }).click();
    const legalDialog = page.getByRole('dialog', { name: /Legal & Privacy Summary/i });
    await expect(legalDialog).toBeVisible();
    await legalDialog.getByRole('button', { name: /Close legal information/i }).click();
    await expect(legalDialog).toBeHidden();

    // 4. Contact Support is accessible without confirming
    await page.getByRole('button', { name: /Contact Support/i }).click();
    const supportDialog = page.getByRole('dialog');
    await expect(supportDialog).toBeVisible();
    await supportDialog.getByRole('button', { name: /Close/i }).first().click();
    await expect(supportDialog).toBeHidden();

    // 5. Light/dark theme toggle works on the eligibility gate
    const themeToggle = page.getByRole('button', { name: /Switch to (light|dark) mode/i });
    const beforeTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme')
    );
    await themeToggle.click();
    const afterTheme = await page.evaluate(() =>
      document.documentElement.getAttribute('data-theme')
    );
    expect(afterTheme).not.toBe(beforeTheme);
    await themeToggle.click();

    // 6. Confirm 18+ eligibility -> unlocks application via real POST /api/eligibility/confirm
    await checkbox.check();
    await expect(continueBtn).toBeEnabled();
    await continueBtn.click();

    await expect(
      page.getByRole('heading', { name: 'Think Like a Defender.' })
    ).toBeVisible({ timeout: 20_000 });

    // 7. Reloading the page does NOT re-prompt for eligibility (persisted signed session)
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('heading', { name: 'Think Like a Defender.' })
    ).toBeVisible({ timeout: 20_000 });
    await expect(page.getByLabel(ELIGIBILITY_CONFIRMATION_LABEL)).toHaveCount(0);

    // 8. Verify AI Assistant privacy notice + default-off notes/draft opt-in controls in Campaign Room 01
    const capturedTutorBodies: Array<Record<string, unknown>> = [];
    await page.route('**/api/tutor/chat', async (route) => {
      const raw = route.request().postData() || '{}';
      try {
        capturedTutorBodies.push(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        // ignore parse errors
      }
      const sse = [
        `event: meta\ndata: ${JSON.stringify({ mode: 'active_learning', quota: { dailyUsed: 1, dailyLimit: 10, unlimitedQuota: false } })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'SPF verifies authorized mail senders.' })}\n\n`,
        `event: done\ndata: ${JSON.stringify({ reply: 'SPF verifies authorized mail senders.', mode: 'active_learning', quota: { dailyUsed: 1, dailyLimit: 10, unlimitedQuota: false } })}\n\n`,
      ].join('');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: sse,
      });
    });

    await page.getByRole('button', { name: 'Enter Campaign' }).click();
    await page.getByRole('button', { name: 'Enter Room' }).first().click();

    const aiTrigger = page.locator('button[data-ask-gemini-trigger="primary"]');
    await expect(aiTrigger).toBeVisible({ timeout: 15_000 });
    await aiTrigger.click();

    // Privacy notice visible before first AI interaction
    await expect(page.getByText(EXPECTED_AI_PRIVACY_NOTICE)).toBeVisible();

    // Opt-in checkboxes disabled (unchecked) by default
    const notesCheckbox = page.getByLabel(/Include my investigation notes/i);
    const draftCheckbox = page.getByLabel(/Include my current answer draft/i);
    await expect(notesCheckbox).toBeVisible();
    await expect(draftCheckbox).toBeVisible();
    await expect(notesCheckbox).not.toBeChecked();
    await expect(draftCheckbox).not.toBeChecked();

    // Send first question without opt-in -> verifies includeNotes=false & includeAnswerDraft=false
    await page.getByLabel('Message AI Assistant').fill('What does SPF check?');
    await page.getByRole('button', { name: 'Send message to AI Assistant' }).click();
    await expect(page.getByText('SPF verifies authorized mail senders.')).toBeVisible();

    expect(capturedTutorBodies).toHaveLength(1);
    expect(capturedTutorBodies[0].includeNotes).toBe(false);
    expect(capturedTutorBodies[0].includeAnswerDraft).toBe(false);

    // Privacy notice remains accessible via Info toggle during subsequent conversations
    const infoToggle = page.getByTestId('ai-privacy-notice-toggle');
    await expect(infoToggle).toBeVisible();
    await infoToggle.click();
    await expect(page.getByText(EXPECTED_AI_PRIVACY_NOTICE)).toBeVisible();

    // Opt in for second message -> sent ONLY for that request and resets afterward
    await notesCheckbox.check();
    await page.getByLabel('Message AI Assistant').fill('Check my notes too.');
    await page.getByRole('button', { name: 'Send message to AI Assistant' }).click();
    await expect.poll(() => capturedTutorBodies.length).toBe(2);
    expect(capturedTutorBodies[1].includeNotes).toBe(true);
    expect(capturedTutorBodies[1].includeAnswerDraft).toBe(false);
    await expect(notesCheckbox).not.toBeChecked();
    await assertDomAndLayoutIntegrity(page, 'CampaignRoomWithAIAssistant');
  });
});

// Keep installAiAssistantMock referenced cleanly if extended
void installAiAssistantMock;
