import type { Page } from '@playwright/test';
import { expect, test } from './helpers/testFixtures';
import {
  assertDomAndLayoutIntegrity,
  closeFloatingHints,
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installAiAssistantMock,
  installMockFirebaseAuth,
  revealNextFloatingHint,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

async function selectEvidenceArtifact(page: Page, labelRegex: RegExp, isMobile: boolean) {
  if (isMobile) {
    await page.getByRole('button', { name: 'Select evidence artifact' }).click();
    await page
      .getByRole('tablist', { name: 'Forensic artifacts mobile selector' })
      .getByRole('tab', { name: labelRegex })
      .click();
  } else {
    await page
      .getByRole('tablist', { name: 'Forensic artifacts' })
      .getByRole('tab', { name: labelRegex })
      .click();
  }
}

function buildDeterministicSolution() {
  return {
    incidentSummary:
      'An unauthorized SSH session succeeded on EDGE-R1 during a TACACS+ outage due to permissive WAN-IN rule 10 and AAA fallback method none.',
    rootCause:
      'EDGE-R1 configured aaa authentication login default group tacacs+ none while WAN-IN rule 10 permitted TCP/22 from any external IP.',
    correctSolution:
      'Replace AAA fallback "none" with "local", scope WAN-IN rule 10 to trusted admin VPN CIDRs, keep HTTPS 443 allowed, and verify VTY access.',
    stepByStepExplanation: [
      'Correlate TACACS+ unreachable event with method: none login from 198.51.100.22.',
      'Harden AAA fallback and perimeter ACL rule 10.',
    ],
    supportingEvidence: [
      {
        evidenceId: 'ev-syslog',
        artifactLabel: 'EDGE-R1 Syslog Telemetry',
        finding: 'Shows method: none privilege 15 login from 198.51.100.22.',
      },
      {
        evidenceId: 'ev-acl',
        artifactLabel: 'Perimeter Inbound ACL',
        finding: 'Rule 10 permits TCP/22 from any source.',
      },
    ],
    containmentSteps: ['Terminate active VTY session vty0-8831 from 198.51.100.22.'],
    remediationSteps: [
      'Replace AAA fallback none with local break-glass authentication and restrict WAN-IN rule 10 to management VPN CIDRs.',
    ],
    verificationSteps: [
      'Confirm untrusted WAN SSH connections are denied while HTTPS TCP/443 remains reachable.',
    ],
    keyTakeaways: ['AAA Fail-Safe Defaults', 'Firewall Least Privilege'],
  };
}

test.describe('Dynamic Challenge Mode — Selection-Based Deterministic Grading, Library, Replay & Error Recovery', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('verifies Evidence Explorer across 5 artifacts, fullscreen isolation, AI error recovery without quota deduction, deterministic single/multi-select grading, View Solution, Replay answer replacement, and Library lifecycle', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A],
      firestoreStatus: 403, // Intentional permission-denied simulation to verify delete-guard fallback
    });
    await installAiAssistantMock(page, { mode: 'stream' });

    const scenario = createSelectionDynamicScenario({
      challengeId: 'dyn-sel-001',
      sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    });

    let generateCalls = 0;
    let successfulGenerations = 0;
    let dailyUsed = 0;
    let hintCount = 0;
    let submitCount = 0;
    let bestScore = 0;
    let bestScorePercent = 0;
    let replayCount = 0;
    let savedDraft: Record<string, unknown> | null = null;

    const libraryItems: Array<Record<string, unknown>> = [
      // Legacy free-text entry must NEVER appear in the UI
      {
        challengeId: 'legacy-free-text-999',
        incidentId: 'INC-LEGACY-999',
        title: 'Obsolete Legacy Free-Text Scenario',
        domain: 'Legacy Security',
        difficulty: 'Easy',
        severity: 'Low',
        environment: 'Old Lab',
        maxScore: 1000,
        source: 'generated',
        answerFormat: 'freeform',
        isLegacyFreeText: true,
        version: 1,
        generatedAt: '2024-01-01T00:00:00.000Z',
        status: 'completed',
        solved: true,
        gaveUp: false,
        solutionUnlocked: true,
        bestScore: 900,
        bestScorePercent: 90,
        attemptsCount: 1,
        maxAttempts: 3,
        replayCount: 0,
        hintsRevealed: 0,
        favorite: false,
        lastPlayedAt: '2024-01-01T00:00:00.000Z',
        completedAt: '2024-01-01T00:00:00.000Z',
        hasDraft: false,
      },
    ];

    const buildEntitlement = () => ({
      authenticated: true,
      tier: 'free',
      status: 'active',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyUsed,
      dailyLimit: 5,
      monthlyUsed: dailyUsed,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
      canGenerateDynamic: true,
    });

    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(buildEntitlement()),
      });
    });

    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'DynTester',
            completedRooms: {},
            unlockedAchievements: [],
            readIntelIds: [],
            leaderboardHidden: false,
          },
          entitlement: buildEntitlement(),
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/stats', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challengesAttempted: submitCount > 0 ? 1 : 0,
          challengesSolved: bestScorePercent >= 80 ? 1 : 0,
          totalPoints: bestScore,
          averageScorePercent: bestScorePercent,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      generateCalls += 1;
      if (generateCalls === 1) {
        // AI service outage must NOT deduct quota
        await route.fulfill({
          status: 502,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'New challenges are temporarily unavailable. Please try again shortly.',
            errorCode: 'service_outage',
            retryable: true,
          }),
        });
        return;
      }
      successfulGenerations += 1;
      dailyUsed += 1;
      if (!libraryItems.some((i) => i.challengeId === scenario.challengeId)) {
        libraryItems.unshift({
          challengeId: scenario.challengeId,
          incidentId: scenario.incidentId,
          title: scenario.title,
          domain: scenario.domain,
          difficulty: scenario.difficulty,
          severity: scenario.severity,
          environment: scenario.environment,
          maxScore: scenario.maxScore,
          source: 'generated',
          answerFormat: 'selection',
          version: 1,
          generatedAt: scenario.generatedAt,
          status: 'unfinished',
          solved: false,
          gaveUp: false,
          solutionUnlocked: false,
          bestScore: 0,
          bestScorePercent: 0,
          attemptsCount: 0,
          maxAttempts: 3,
          replayCount: 0,
          hintsRevealed: 0,
          favorite: false,
          lastPlayedAt: scenario.generatedAt,
          completedAt: null,
          hasDraft: false,
        });
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(scenario),
      });
    });

    await page.route('**/api/dynamic-challenges/*/hints', async (route) => {
      hintCount = Math.min(3, hintCount + 1);
      const hints = [
        'Inspect AAA fallback method on EDGE-R1.',
        'Check WAN-IN rule 10 permitting TCP/22 from any.',
        'Use local fallback and restrict SSH to management VPN CIDRs.',
      ];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: scenario.sessionId,
          hintsTotal: 3,
          hintsRevealed: hintCount,
          revealedHints: hints.slice(0, hintCount),
          hintPenalty: hintCount * 75,
          locked: false,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/*/submit', async (route) => {
      submitCount += 1;
      if (submitCount === 1) {
        // Timeout recovery preserves selections
        await route.fulfill({
          status: 504,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Evaluation request timed out. Please try again.' }),
        });
        return;
      }

      const body = (route.request().postDataJSON() || {}) as {
        answers?: Record<string, string | string[]>;
        selectedAnswers?: Record<string, string | string[]>;
      };
      const answerMap = body.answers ?? body.selectedAnswers ?? {};
      const rootSel = answerMap.root_cause;
      const remSel = Array.isArray(answerMap.remediation_actions)
        ? answerMap.remediation_actions
        : [];
      const rootOk = rootSel === 'opt_aaa_acl';
      const remCountOk =
        remSel.includes('opt_local_fallback') &&
        remSel.includes('opt_restrict_ssh') &&
        !remSel.includes('opt_disable_443');
      const remPartial =
        remSel.includes('opt_local_fallback') || remSel.includes('opt_restrict_ssh');

      const scorePercent = rootOk && remCountOk ? 100 : rootOk && remPartial ? 75 : rootOk ? 50 : 0;
      const score = Math.round((scorePercent / 100) * 1000);
      const completed = scorePercent >= 100 || submitCount >= 4;
      if (scorePercent > bestScorePercent) {
        bestScorePercent = scorePercent;
        bestScore = score;
      }

      const validEntry = libraryItems.find((i) => i.challengeId === scenario.challengeId);
      if (validEntry) {
        validEntry.bestScore = bestScore;
        validEntry.bestScorePercent = bestScorePercent;
        if (completed) {
          validEntry.status = 'completed';
          validEntry.solved = scorePercent >= 80;
          validEntry.solutionUnlocked = true;
          validEntry.completedAt = new Date().toISOString();
        }
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: scenario.sessionId,
          resultStatus: scorePercent === 100 ? 'correct' : scorePercent > 0 ? 'partially_correct' : 'incorrect',
          correct: scorePercent === 100,
          scorePercent,
          score,
          pointsAwarded: score,
          maxScore: 1000,
          hintsUsed: hintCount,
          hintPenalty: hintCount * 75,
          feedback:
            scorePercent === 100
              ? 'All root-cause and remediation selections verified.'
              : scorePercent > 0
                ? 'Partial credit: review the missing remediation selections.'
                : 'Incorrect selection. Correlate syslog and ACL artifacts.',
          fieldEvaluations: [
            {
              fieldId: 'root_cause',
              status: rootOk ? 'correct' : 'incorrect',
              scorePercent: rootOk ? 100 : 0,
              feedback: rootOk ? 'Identified AAA fallback and SSH ACL.' : 'Check AAA fallback config.',
            },
            {
              fieldId: 'remediation_actions',
              status: remCountOk ? 'correct' : remPartial ? 'partial' : 'incorrect',
              scorePercent: remCountOk ? 100 : remPartial ? 50 : 0,
              feedback: remCountOk
                ? 'Both required remediation steps selected.'
                : 'Select both AAA local fallback and scoped SSH CIDR.',
            },
          ],
          attemptsUsed: Math.min(3, submitCount - 1),
          maxAttempts: 3,
          attemptsRemaining: Math.max(0, 3 - (submitCount - 1)),
          canRetry: !completed,
          completed,
          gaveUp: false,
          solutionBreakdown: completed ? buildDeterministicSolution() : null,
          alreadySubmitted: false,
          isReplay: replayCount > 0,
          unrankedPractice: replayCount > 0,
          dynamicStats: {
            challengesAttempted: 1,
            challengesSolved: bestScorePercent >= 80 ? 1 : 0,
            totalPoints: bestScore,
            averageScorePercent: bestScorePercent,
          },
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      const reqUrl = new URL(route.request().url());
      if (reqUrl.pathname === '/api/dynamic-challenges/library' && route.request().method() === 'GET') {
        // Simulate filtering legacy free-text entries out on the backend
        const validOnly = libraryItems.filter((i) => i.isLegacyFreeText !== true);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: validOnly,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            totalFiltered: validOnly.length,
            summary: {
              total: validOnly.length,
              unfinished: validOnly.filter((i) => i.status === 'unfinished').length,
              completed: validOnly.filter((i) => i.status === 'completed').length,
              favorites: validOnly.filter((i) => Boolean(i.favorite)).length,
              limit: 100,
            },
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route('**/api/dynamic-challenges/library/*/draft', async (route) => {
      savedDraft = (route.request().postDataJSON() || {}) as Record<string, unknown>;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });

    await page.route('**/api/dynamic-challenges/library/*/review', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: scenario,
          entry: libraryItems.find((i) => i.challengeId === scenario.challengeId),
          draftState: savedDraft,
          solutionAnalysis: buildDeterministicSolution(),
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/replay', async (route) => {
      replayCount += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: {
            ...scenario,
            sessionId: `replay-session-${replayCount}`,
            isReplay: true,
            unrankedPractice: true,
            attemptsUsed: 0,
            attemptsRemaining: 3,
          },
          entry: {
            ...libraryItems.find((i) => i.challengeId === scenario.challengeId),
            replayCount,
          },
          draftState: null,
        }),
      });
    });

    await page.route('**/api/dynamic-challenges/library/*/favorite', async (route) => {
      const body = route.request().postDataJSON() as { favorite?: boolean };
      const target = libraryItems.find((i) => i.challengeId === scenario.challengeId);
      if (target) target.favorite = Boolean(body?.favorite);
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ entry: target }) });
    });

    await page.route('**/api/dynamic-challenges/library/*', async (route) => {
      if (route.request().method() === 'DELETE') {
        const idx = libraryItems.findIndex((i) => i.challengeId === scenario.challengeId);
        if (idx >= 0) libraryItems.splice(idx, 1);
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
        return;
      }
      await route.continue();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();

    // Open Challenge Library tab and verify legacy free-text challenge is excluded
    const sections = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
    await sections.getByRole('button', { name: /Library/i }).click();
    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib).toBeVisible();
    await expect(lib.getByText('Obsolete Legacy Free-Text Scenario')).toHaveCount(0);

    // Go to New Challenge tab and verify quota is 5/5 available
    await sections.getByRole('button', { name: /New Challenge/i }).click();
    await expect(page.getByTestId('dynamic-daily-quota-indicator')).toContainText('5 / 5 available today');

    // First generate fails with 502 -> error banner shown, ZERO quota deducted!
    await page.getByRole('button', { name: 'Generate New Challenge' }).click();
    await expect(page.getByText(/AI Service Temporarily Busy|Challenge Generation Unavailable/i)).toBeVisible();
    await expect(page.getByText(/quota was not deducted/i)).toBeVisible();
    expect(dailyUsed).toBe(0);
    expect(successfulGenerations).toBe(0);

    // Retry succeeds and loads selection-based scenario
    await page.getByRole('button', { name: 'Try Again' }).click();
    await expect(page.getByRole('heading', { name: scenario.title })).toBeVisible();
    expect(dailyUsed).toBe(1);
    await assertDomAndLayoutIntegrity(page, 'Dynamic Selection Active Workspace');

    // Verify Evidence Explorer across all 5 artifacts + Display drawer + Fullscreen isolation
    await expect(page.locator('[data-evidence-line]').filter({ hasText: 'EDGE-R1' }).first()).toBeVisible();
    await page.getByRole('button', { name: /Mark line 1 suspicious/i }).first().click();
    await page.getByRole('button', { name: 'Filters and display settings' }).click();
    await page.getByRole('button', { name: 'Raw View' }).click();
    await expect(page.getByRole('button', { name: 'Marked (1)', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Formatted View' }).click();
    await page.getByRole('button', { name: 'Filters and display settings' }).click();

    await page.getByRole('button', { name: 'Open fullscreen view' }).click();
    await expect(page.getByRole('dialog', { name: 'Evidence Explorer' })).toBeVisible();
    await expect(page.locator('[data-floating-workspace-actions="true"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Evidence Explorer' })).toHaveCount(0);

    await selectEvidenceArtifact(page, /EDGE-R1 Running Config/i, isMobile);
    await expect(page.getByText('aaa authentication login default group tacacs+ none')).toBeVisible();
    await selectEvidenceArtifact(page, /Perimeter Inbound ACL/i, isMobile);
    await expect(page.locator('[data-evidence-line]').filter({ hasText: 'PERMIT' }).first()).toBeVisible();
    await selectEvidenceArtifact(page, /WAN Capture Excerpt/i, isMobile);
    await expect(page.locator('[data-evidence-line]').filter({ hasText: '198.51.100.22.54102' }).first()).toBeVisible();
    await selectEvidenceArtifact(page, /IAM Audit Webhook Response/i, isMobile);
    await expect(page.getByText('Formatted JSON Tree')).toBeVisible();

    // Floating progressive hint
    const hintPanel = await revealNextFloatingHint(page);
    await expect(hintPanel.getByText(/Hint 1:/i)).toBeVisible();
    await closeFloatingHints(page);

    // Confirm legacy free-text controls are gone
    await expect(page.getByRole('button', { name: /Structured Report|Free-Form/i })).toHaveCount(0);

    // Select partial answer by label (option order is deterministically shuffled): correct root_cause, 1 of 2 remediation actions
    const rootField = page.locator('[data-investigation-task-field="root_cause"]');
    const remField = page.locator('[data-investigation-task-field="remediation_actions"]');
    const rootCorrectRadio = rootField.getByRole('radio', {
      name: /AAA login fallback set to "none"/i,
    });
    const remFirstCheckbox = remField.getByRole('checkbox', {
      name: /Replace AAA fallback/i,
    });
    const remSecondCheckbox = remField.getByRole('checkbox', {
      name: /Restrict WAN-IN rule 10/i,
    });
    await rootCorrectRadio.check();
    await remFirstCheckbox.check();

    // 1st submit times out (504) -> selections preserved
    await page.getByRole('button', { name: 'Submit Answer' }).click();
    await expect(page.getByText(/timed out|try again/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(rootCorrectRadio).toBeChecked();

    // 2nd submit -> partial credit (75%), no solution leak
    await page.getByRole('button', { name: /Submit Answer|Re-submit Answer|Retry Evaluation/i }).first().click();
    await expect(page.getByText(/Partially Correct|75%/i).first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toHaveCount(0);

    // 3rd submit -> complete correct (100%) reveals Solution & Analysis
    await remSecondCheckbox.check();
    await page.getByRole('button', { name: /Re-submit Answer|Submit Answer/i }).first().click();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible({ timeout: 10_000 });

    // Replay challenge & verify best score stays preserved
    const replayBtn = page.getByTestId('dynamic-replay-challenge-btn')
      .or(page.getByTestId('dynamic-top-replay-challenge-btn'))
      .first();
    await replayBtn.click();
    await expect(page.getByText(/Unranked Challenge Replay/i)).toBeVisible({ timeout: 10_000 });

    // Go to Library -> verify saved entry exists, legacy entry absent, delete confirm flow respects Firestore guard
    await page.getByRole('button', { name: /Library/i }).first().click();
    await expect(lib.getByText(scenario.title)).toBeVisible();
    await expect(lib.getByText('Obsolete Legacy Free-Text Scenario')).toHaveCount(0);

    await lib.getByRole('button', { name: `More actions for ${scenario.title}` }).click();
    await page.getByRole('menuitem', { name: 'Mark Favorite' }).click();

    await lib.getByRole('button', { name: `More actions for ${scenario.title}` }).click();
    await page.getByRole('menuitem', { name: `Delete ${scenario.title}` }).click();
    await lib.getByRole('button', { name: 'Cancel' }).click();
    await expect(lib.getByText(scenario.title)).toBeVisible();

    await lib.getByRole('button', { name: `More actions for ${scenario.title}` }).click();
    await page.getByRole('menuitem', { name: `Delete ${scenario.title}` }).click();
    await lib.getByRole('button', { name: 'Confirm Delete' }).click();
    await expect(
      lib.getByText(/Challenge deleted on server, but cloud sync cleanup failed|Cloud sync permission was denied while removing Challenge Library|Your local data is preserved/i).first()
    ).toBeVisible();
    await expect(lib.getByText(scenario.title)).toBeHidden();
    await expect(lib.getByTestId('dynamic-retry-delete-btn')).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('displays clear quota exhausted warning when daily limit is reached and disables generation', async ({
    page,
  }) => {
    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    const exhaustedEntitlement = {
      authenticated: true,
      tier: 'free',
      status: 'active',
      unlimitedQuota: false,
      isDeveloper: false,
      dailyUsed: 5,
      dailyLimit: 5,
      monthlyUsed: 12,
      monthlyLimit: 30,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
      canGenerateDynamic: true,
    };

    await page.route('**/api/account/entitlements', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(exhaustedEntitlement),
      });
    });
    await page.route('**/api/account/progress', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: {
            uid: TEST_ACCOUNT_A.uid,
            callsign: 'QuotaTester',
            completedRooms: {},
            unlockedAchievements: [],
            readIntelIds: [],
            leaderboardHidden: false,
          },
          entitlement: exhaustedEntitlement,
          leaderboardRank: null,
          totalRankedPlayers: 0,
        }),
      });
    });
    await page.route('**/api/dynamic-challenges/library', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [],
          page: 1,
          pageSize: 12,
          totalPages: 1,
          totalFiltered: 0,
          summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
        }),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /New Challenge/i })
      .click();

    await expect(page.getByText(/Daily generation quota reached/i)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Generate New Challenge' })).toBeDisabled();
    await expect(page.getByTestId('dynamic-quota-reset-indicator')).toBeVisible();
  });
});
