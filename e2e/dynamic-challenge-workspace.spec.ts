import { expect, test, type Page } from '@playwright/test';

const MOCK_DYNAMIC_CHALLENGE = {
  sessionId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  incidentId: 'INC-E2E-401',
  environment: 'Enterprise Dual-Homed Edge & Core SOC',
  severity: 'High',
  title: 'Perimeter ACL Shadowing & Unauthorized TACACS+ Fallback',
  domain: 'Firewall ACL and Rule-Order Security',
  difficulty: 'Medium',
  briefing:
    'During a maintenance window, external scans reached management services and an unauthorized VTY login succeeded during a brief AAA outage.',
  objective:
    'Correlate the syslog entries, Cisco config, firewall ACL, packet capture, and JSON API telemetry to identify root causes and specify safe remediation.',
  evidence: [
    {
      id: 'ev-syslog',
      label: 'EDGE-R1 Syslog Telemetry',
      category: 'Syslog',
      formatHint: 'syslog',
      content: [
        '2026-12-10T09:15:30Z EDGE-R1 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ops_temp] [Source: 198.51.100.22] [method: none]',
        '  Session-ID: vty0-8831, Privilege: 15, Client-Banner: OpenSSH_9.6',
        '2026-12-10T09:14:02Z EDGE-R1 %AAA-4-SERV_UNREACH: TACACS+ server 10.10.50.10 unreachable',
        '2026-12-10T09:14:10Z FW-EDGE-01 %FW-3-DENY: Denied TCP 203.0.113.44:51200 -> 10.20.40.15:445',
      ].join('\n'),
    },
    {
      id: 'ev-config',
      label: 'EDGE-R1 Running Config',
      category: 'Cisco IOS-XE Config',
      formatHint: 'config',
      content: [
        'hostname EDGE-R1',
        '!',
        'aaa new-model',
        'aaa authentication login default group tacacs+ none',
        '!',
        'interface GigabitEthernet0/0',
        ' description WAN-UPLINK',
        ' ip address 192.0.2.1 255.255.255.252',
        '!',
        'line vty 0 4',
        ' transport input ssh',
      ].join('\n'),
    },
    {
      id: 'ev-acl',
      label: 'Perimeter Inbound ACL',
      category: 'Firewall ACL',
      formatHint: 'firewall',
      content: [
        'ip access-list extended WAN-IN',
        ' 10 permit tcp any any eq 22',
        ' 20 permit tcp any 10.20.10.0 0.0.0.255 eq 443',
        ' 30 deny ip any any log',
      ].join('\n'),
    },
    {
      id: 'ev-pcap',
      label: 'WAN Capture Excerpt',
      category: 'Packet Capture',
      formatHint: 'pcap',
      content: [
        '09:15:28.100112 IP 198.51.100.22.54102 > 192.0.2.1.22: Flags [S], seq 1001, length 60',
        '    MSS=1460 SACK_PERM TSval=291821',
        '09:15:28.120410 IP 192.0.2.1.22 > 198.51.100.22.54102: Flags [S.], seq 2001, ack 1002, length 60',
      ].join('\n'),
    },
    {
      id: 'ev-json',
      label: 'IAM Audit Webhook Response',
      category: 'JSON API Response',
      formatHint: 'json',
      content: JSON.stringify(
        {
          eventId: 'evt-9910',
          actor: { username: 'ops_temp', sourceIp: '198.51.100.22' },
          status: 'active_session',
        },
        null,
        2
      ),
    },
  ],
  topology: {
    summary: 'Enterprise edge router connected to WAN and internal AAA server.',
    nodes: [
      { id: 'wan', label: 'WAN Uplink', type: 'segment', ipOrCidr: '198.51.100.0/24', evidenceIds: ['ev-pcap', 'ev-acl'] },
      { id: 'edge', label: 'EDGE-R1', type: 'router', ipOrCidr: '192.0.2.1/30', evidenceIds: ['ev-syslog', 'ev-config'] },
      { id: 'aaa', label: 'CORP-ISE-01', type: 'server', ipOrCidr: '10.10.50.10/32', evidenceIds: ['ev-syslog'] },
    ],
    links: [
      { from: 'wan', to: 'edge', label: 'Gi0/0', protocol: 'TCP/22,443' },
      { from: 'edge', to: 'aaa', label: 'Mgmt', protocol: 'TACACS+/49' },
    ],
  },
  recommendedReportSections: ['rootCause', 'supportingEvidence', 'containment', 'remediation', 'verification'],
  hintsTotal: 3,
  hintsRevealed: 0,
  revealedHints: [],
  hintPenaltyPerHint: 75,
  expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  maxScore: 1350,
  attemptsUsed: 0,
  maxAttempts: 3,
  attemptsRemaining: 3,
  quotaRemainingDaily: 1,
  unlimitedQuota: false,
};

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

async function installDynamicMocks(
  page: Page,
  options?: {
    failFirstGenerateWith502?: boolean;
    failFirstSubmitWith504?: boolean;
  }
) {
  let genCount = 0;
  let submitCount = 0;
  let hintCount = 0;
  let totalPoints = 0;
  let challengesSolved = 0;
  let challengesAttempted = 0;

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
        dailyUsed: genCount,
        dailyLimit: 2,
        monthlyUsed: genCount,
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
        challengesAttempted,
        challengesSolved,
        totalPoints,
        averageScorePercent:
          challengesAttempted > 0
            ? Math.round((totalPoints / (challengesAttempted * 1350)) * 100)
            : 0,
      }),
    });
  });

  await page.route('**/api/dynamic-challenges/generate*', async (route) => {
    genCount += 1;
    if (options?.failFirstGenerateWith502 && genCount === 1) {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error:
            'New challenges are temporarily unavailable. Please try again shortly or play an available challenge.',
          errorCode: 'service_outage',
          retryable: true,
          fallbackAvailable: true,
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(MOCK_DYNAMIC_CHALLENGE),
    });
  });

  await page.route('**/api/dynamic-challenges/*/hints', async (route) => {
    hintCount = Math.min(3, hintCount + 1);
    const allHints = [
      'Check the AAA login fallback method on EDGE-R1 and rule 10 of WAN-IN.',
      'AAA uses "group tacacs+ none", allowing unauthenticated SSH when TACACS+ is down.',
      'Replace "none" with "local", restrict SSH in WAN-IN to admin VPN CIDR, and verify.',
    ];
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sessionId: MOCK_DYNAMIC_CHALLENGE.sessionId,
        hintsTotal: 3,
        hintsRevealed: hintCount,
        revealedHints: allHints.slice(0, hintCount),
        hintPenalty: hintCount * 75,
        locked: false,
      }),
    });
  });

  await page.route('**/api/dynamic-challenges/*/submit', async (route) => {
    submitCount += 1;
    const reqBody = route.request().postDataJSON() as { answer?: string };
    const answerText = (reqBody?.answer || '').toLowerCase();

    if (options?.failFirstSubmitWith504 && submitCount === 1) {
      await route.fulfill({
        status: 504,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Gemini request timed out. Please try again.' }),
      });
      return;
    }

    if (answerText.includes('printer cable') || answerText.includes('wrong')) {
      challengesAttempted = Math.max(challengesAttempted, 1);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: MOCK_DYNAMIC_CHALLENGE.sessionId,
          resultStatus: 'incorrect',
          correct: false,
          scorePercent: 10,
          score: 60,
          pointsAwarded: 60,
          maxScore: 1350,
          hintsUsed: hintCount,
          hintPenalty: hintCount * 75,
          feedback: 'The submitted diagnosis does not match the observed syslog or ACL evidence.',
          whatYouGotRight: [],
          whatYouMissed: [
            'Did not identify AAA fallback "none" or WAN-IN rule 10 permitting TCP/22 from any.',
          ],
          unsupportedAssumptions: ['No evidence supports a printer cable fault.'],
          recommendedNextSteps: ['Inspect EDGE-R1 Running Config and Perimeter Inbound ACL.'],
          rubricBreakdown: [
            {
              category: 'Root-cause identification',
              scorePercent: 10,
              maxWeight: 40,
              assessment: 'incorrect',
              rationale: 'Missed AAA fallback and ACL exposure.',
            },
            {
              category: 'Remediation & verification',
              scorePercent: 10,
              maxWeight: 60,
              assessment: 'missing',
              rationale: 'No valid remediation provided.',
            },
          ],
          attemptsUsed: 1,
          maxAttempts: 3,
          attemptsRemaining: 2,
          canRetry: true,
          completed: false,
          gaveUp: false,
          solutionBreakdown: null,
          alreadySubmitted: false,
          dynamicStats: {
            challengesAttempted: 1,
            challengesSolved: 0,
            totalPoints: 60,
            averageScorePercent: 10,
          },
        }),
      });
      return;
    }

    if (answerText.includes('partial')) {
      challengesAttempted = Math.max(challengesAttempted, 1);
      totalPoints = 600;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: MOCK_DYNAMIC_CHALLENGE.sessionId,
          resultStatus: 'partially_correct',
          correct: false,
          scorePercent: 50,
          score: 600,
          pointsAwarded: 540,
          maxScore: 1350,
          hintsUsed: hintCount,
          hintPenalty: hintCount * 75,
          feedback:
            'You accurately identified the AAA fallback issue but omitted ACL remediation and verification.',
          whatYouGotRight: ['Identified AAA fallback method "none" on EDGE-R1.'],
          whatYouMissed: [
            'Missing restriction of WAN-IN rule 10 (permit tcp any any eq 22) and verification steps.',
          ],
          recommendedNextSteps: [
            'Restrict SSH access to management CIDRs and keep HTTPS TCP/443 permitted.',
          ],
          rubricBreakdown: [
            {
              category: 'Root-cause identification',
              scorePercent: 90,
              maxWeight: 40,
              assessment: 'strong',
              rationale: 'Correctly cited AAA fallback none.',
            },
            {
              category: 'Remediation & verification',
              scorePercent: 23,
              maxWeight: 60,
              assessment: 'partial',
              rationale: 'Did not address WAN-IN ACL hardening.',
            },
          ],
          attemptsUsed: 2,
          maxAttempts: 3,
          attemptsRemaining: 1,
          canRetry: true,
          completed: false,
          gaveUp: false,
          solutionBreakdown: null,
          alreadySubmitted: false,
          dynamicStats: {
            challengesAttempted: 1,
            challengesSolved: 0,
            totalPoints: 600,
            averageScorePercent: 50,
          },
        }),
      });
      return;
    }

    challengesAttempted = 1;
    challengesSolved = 1;
    totalPoints = 1200;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sessionId: MOCK_DYNAMIC_CHALLENGE.sessionId,
        resultStatus: 'correct',
        correct: true,
        scorePercent: 94,
        score: 1200,
        pointsAwarded: 600,
        maxScore: 1350,
        hintsUsed: hintCount,
        hintPenalty: hintCount * 75,
        feedback: 'Complete, evidence-grounded root cause analysis and safe remediation.',
        whatYouGotRight: [
          'Identified AAA fallback "none" enabling unauthenticated VTY login from 198.51.100.22.',
          'Remediated WAN-IN rule 10 without interrupting HTTPS TCP/443.',
        ],
        whatYouMissed: [],
        recommendedNextSteps: ['Review the official debrief below.'],
        rubricBreakdown: [
          {
            category: 'Root-cause identification',
            scorePercent: 95,
            maxWeight: 40,
            assessment: 'strong',
            rationale: 'Correlated syslog, config, and pcap accurately.',
          },
          {
            category: 'Remediation & verification',
            scorePercent: 93,
            maxWeight: 60,
            assessment: 'strong',
            rationale: 'Safe AAA local fallback + scoped SSH ACL + verification.',
          },
        ],
        attemptsUsed: 3,
        maxAttempts: 3,
        attemptsRemaining: 0,
        canRetry: false,
        completed: true,
        gaveUp: false,
        solutionBreakdown: {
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
        },
        alreadySubmitted: false,
        dynamicStats: {
          challengesAttempted: 1,
          challengesSolved: 1,
          totalPoints: 1200,
          averageScorePercent: 94,
        },
      }),
    });
  });

  await page.route('**/api/dynamic-challenges/*/give-up', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sessionId: MOCK_DYNAMIC_CHALLENGE.sessionId,
        resultStatus: 'incorrect',
        correct: false,
        scorePercent: 0,
        score: 0,
        pointsAwarded: 0,
        maxScore: 1350,
        hintsUsed: hintCount,
        hintPenalty: hintCount * 75,
        feedback: 'Challenge ended by player to review the official technical debrief.',
        whatYouGotRight: [],
        whatYouMissed: ['Challenge concluded before a passing submission.'],
        recommendedNextSteps: ['Study the official debrief below.'],
        attemptsUsed: 0,
        maxAttempts: 3,
        attemptsRemaining: 0,
        canRetry: false,
        completed: true,
        gaveUp: true,
        solutionBreakdown: {
          incidentSummary:
            'External SSH login succeeded on EDGE-R1 during a TACACS+ server outage.',
          rootCause:
            'EDGE-R1 fell back to AAA method none while WAN-IN rule 10 exposed TCP/22 to the internet.',
          correctSolution:
            'Replace AAA fallback "none" with "local" and restrict WAN-IN SSH access.',
          stepByStepExplanation: ['Inspect AAA config and WAN-IN rule 10.'],
          keyEvidence: ['ev-syslog', 'ev-config', 'ev-acl'],
          remediationSteps: [
            'Replace AAA fallback "none" with "local" and restrict WAN-IN SSH access.',
          ],
          keyTakeaways: ['AAA Fallback Hardening'],
        },
        alreadySubmitted: false,
        dynamicStats: {
          challengesAttempted: 1,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
        },
      }),
    });
  });
}

test.describe('Dynamic Challenge Mode — Evidence Explorer, Grading Lifecycle, Hints, Errors, Live Preview Combos & Session Preservation', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('verifies Evidence Explorer formatting across all 5 artifact types, search/filters/views, API error recovery, answer tiers, and mode-switch draft preservation', async ({
    page,
  }, testInfo) => {
    const isMobileProject = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installDynamicMocks(page, {
      failFirstGenerateWith502: true,
      failFirstSubmitWith504: true,
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Train Your Skills' }).click();

    // 1. First generation fails with 502 -> customer-safe error banner + Play Available Challenge + Try Again recovers
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(page.getByText('Challenge Generation Unavailable')).toBeVisible();
    await expect(
      page.getByText(
        'New challenges are temporarily unavailable. Please try again shortly or play an available challenge.'
      )
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Play Available Challenge' })).toBeVisible();
    await page.getByRole('button', { name: 'Try Again' }).click();
    await expect(page.getByRole('heading', { name: MOCK_DYNAMIC_CHALLENGE.title })).toBeVisible();

    // 2. Verify Evidence Explorer auto-formatting across all 5 artifacts
    await expect(
      page.locator('[data-evidence-line]').filter({ hasText: 'EDGE-R1' }).first()
    ).toBeVisible();

    // Verify readable monospace font size >= 14px in evidence surface
    const computedMonoSize = await page
      .locator('[data-evidence-line]')
      .first()
      .evaluate((el) => Number.parseFloat(window.getComputedStyle(el).fontSize));
    expect(computedMonoSize).toBeGreaterThanOrEqual(14);

    // Mark line 1 & switch Formatted -> Raw -> Formatted inside Filters and display settings drawer
    await page.getByRole('button', { name: /Mark line 1 suspicious/i }).first().click();
    await page.getByRole('button', { name: 'Filters and display settings' }).click();
    await expect(page.getByRole('button', { name: 'Formatted View' })).toBeVisible();
    await page.getByRole('button', { name: 'Raw View' }).click();
    await expect(page.getByRole('button', { name: 'Marked (1)', exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Formatted View' }).click();
    await expect(page.getByRole('button', { name: 'Marked (1)', exact: true })).toBeVisible();

    // Test keyword search & Prev/Next navigation + Reset Filters
    await page.getByLabel('Search evidence lines').fill('EDGE-R1');
    await expect(page.getByRole('button', { name: 'Next search match' })).toBeVisible();
    await page.getByRole('button', { name: 'Next search match' }).click();
    await page.getByRole('button', { name: 'Previous search match' }).click();
    await page.getByRole('button', { name: 'Reset Filters' }).click();
    await page.getByRole('button', { name: 'Filters and display settings' }).click();

    // Test Fullscreen Portal Isolation & Escape
    await page.getByRole('button', { name: 'Open fullscreen view' }).click();
    const fullscreenDialog = page.getByRole('dialog', { name: 'Evidence Explorer' });
    await expect(fullscreenDialog).toBeVisible();
    await expect(page.locator('[data-floating-workspace-actions="true"]')).toHaveCount(0);
    const isolationCheck = await page.evaluate(() => {
      const dlg = document.querySelector<HTMLElement>('[data-evidence-fullscreen-dialog="true"]');
      const centerEl = document.elementFromPoint(
        Math.floor(window.innerWidth * 0.5),
        Math.floor(window.innerHeight * 0.5)
      );
      const rightEl = document.elementFromPoint(
        Math.floor(window.innerWidth * 0.82),
        Math.floor(window.innerHeight * 0.55)
      );
      return {
        portaledToBody: dlg?.parentElement === document.body,
        bodyOverflow: document.body.style.overflow,
        centerInsideDialog: Boolean(dlg && centerEl && dlg.contains(centerEl)),
        rightInsideDialog: Boolean(dlg && rightEl && dlg.contains(rightEl)),
      };
    });
    expect(isolationCheck.portaledToBody).toBe(true);
    expect(isolationCheck.bodyOverflow).toBe('hidden');
    expect(isolationCheck.centerInsideDialog).toBe(true);
    expect(isolationCheck.rightInsideDialog).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Evidence Explorer' })).toHaveCount(0);
    await expect(page.evaluate(() => document.body.style.overflow)).resolves.not.toBe('hidden');

    // 2b. Switch across Config, ACL, PCAP, JSON artifacts and confirm formatted views render cleanly
    await selectEvidenceArtifact(page, /EDGE-R1 Running Config/i, isMobileProject);
    await expect(
      page.getByText('aaa authentication login default group tacacs+ none')
    ).toBeVisible();

    await selectEvidenceArtifact(page, /Perimeter Inbound ACL/i, isMobileProject);
    await expect(page.getByText('WAN-IN')).toBeVisible();
    await expect(
      page.locator('[data-evidence-line]').filter({ hasText: 'PERMIT' }).first()
    ).toBeVisible();

    await selectEvidenceArtifact(page, /WAN Capture Excerpt/i, isMobileProject);
    await expect(
      page.locator('[data-evidence-line]').filter({ hasText: '198.51.100.22.54102' }).first()
    ).toBeVisible();
    if (isMobileProject) {
      await page.getByRole('button', { name: 'Inspect packet details' }).first().click();
    } else {
      await page.getByRole('button', { name: 'Expand packet 1' }).click();
    }

    await selectEvidenceArtifact(page, /IAM Audit Webhook Response/i, isMobileProject);
    await expect(page.getByText('Formatted JSON Tree')).toBeVisible();

    // 3. Test progressive hint reveal (desktop header button vs mobile quick-actions bar)
    await page.getByRole('button', { name: /Hint \(0\/3\)/i }).click();
    await expect(page.getByText('Hints (1/3)')).toBeVisible();
    await expect(page.getByText('-75 pts')).toBeVisible();

    // On mobile, switch to Report tab before interacting with submission form
    if (isMobileProject) {
      await page.getByRole('tab', { name: /^Report$/i }).click();
    }

    // 4. Test 504 timeout preserves user answer and allows Retry Evaluation
    const answerBox = page.getByLabel(/Your Investigation Answer/i);
    await answerBox.fill('This looks like a wrong printer cable fault.');
    await page.getByRole('button', { name: 'Submit Answer' }).click();
    await expect(page.getByText(/Gemini request timed out.*preserved/i)).toBeVisible();
    await expect(answerBox).toHaveValue('This looks like a wrong printer cable fault.');

    // 5. Retry -> returns Incorrect (no solution leak, canRetry: true)
    await page.getByRole('button', { name: 'Retry Evaluation' }).click();
    await expect(page.getByText('Result: Incorrect')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toHaveCount(0);

    // 6. Test mode-switching preserves active dynamic session & typed draft
    await answerBox.fill('Partial analysis: EDGE-R1 AAA fallback uses method none.');
    if (isMobileProject) {
      await page.getByRole('button', { name: 'Challenge details and actions' }).click();
      await page.getByRole('menuitem', { name: 'Switch to Campaign Mode' }).click();
    } else {
      await page.getByRole('button', { name: 'Switch to Campaign Mode' }).click();
    }
    await expect(
      page.getByRole('heading', { name: 'Campaign Mode · Prove Your Skills' })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Train in Dynamic Challenge Mode' }).click();
    await expect(page.getByRole('heading', { name: MOCK_DYNAMIC_CHALLENGE.title })).toBeVisible();
    if (isMobileProject) {
      await page.getByRole('tab', { name: /^Report$/i }).click();
    }
    await expect(answerBox).toHaveValue('Partial analysis: EDGE-R1 AAA fallback uses method none.');

    // 7. Submit Partially Correct -> verifies Rubric Breakdown & still NO solution leak
    await page.getByRole('button', { name: /Revise (& Resubmit|Answer)/i }).click();
    await expect(page.getByText('Result: Partially Correct')).toBeVisible();
    await expect(page.getByText('Rubric Breakdown')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toHaveCount(0);

    // 8. Submit Complete Correct answer -> verifies Result: Correct, Solution & Analysis, & Scorecard update
    await answerBox.fill(
      'EDGE-R1 uses AAA fallback "none" and WAN-IN rule 10 allows TCP/22 from any. Replace "none" with "local", scope SSH to admin VPN CIDR, preserve HTTPS 443, and verify.'
    );
    await page.getByRole('button', { name: /Revise (& Resubmit|Answer)/i }).click();
    await expect(page.getByText('Result: Correct')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible();

    // Return to Setup -> verify simplified dashboard without Statistics, Quota & How It Works and compact daily quota visible
    await page.getByRole('button', { name: 'Start Another Challenge' }).click();
    await expect(page.getByText('Statistics, Quota & How It Works')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Dynamic Challenge Mode Scorecard' })).toHaveCount(0);
    await expect(page.getByTestId('dynamic-daily-quota-indicator')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('verifies View Solution confirmation guard and full debrief disclosure on give-up', async ({
    page,
  }, testInfo) => {
    const isMobileProject = testInfo.project.name === 'mobile-chromium';
    await installDynamicMocks(page);

    await page.goto('/');
    await page.getByRole('button', { name: 'Train Your Skills' }).click();
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(page.getByRole('heading', { name: MOCK_DYNAMIC_CHALLENGE.title })).toBeVisible();

    if (isMobileProject) {
      await page.getByRole('tab', { name: /^Report$/i }).click();
    }

    await page.getByRole('button', { name: /^View Solution$/ }).click();
    await expect(page.getByText(/Viewing the solution will end this challenge/i)).toBeVisible();
    await page.getByRole('button', { name: 'Keep Investigating' }).click();
    await expect(page.getByRole('dialog', { name: 'Confirm viewing solution' })).toHaveCount(0);

    await page.getByRole('button', { name: /^View Solution$/ }).click();
    await page.getByRole('button', { name: 'Confirm & View Solution' }).click();
    const solutionSection = page.getByRole('region', { name: 'Solution & Analysis' });
    await expect(solutionSection).toBeVisible();
    await expect(
      solutionSection.getByText(
        'Replace AAA fallback "none" with "local" and restrict WAN-IN SSH access.'
      )
    ).toBeVisible();
  });

  test('live preview end-to-end: exercises every Dynamic Challenge Setup, Live Generation, Evidence Explorer, Topology, Structured/Free-Form Report, Live Ask Gemini, Live Grading/Give-Up, and Challenge Library button & combo', async ({
    page,
  }, testInfo) => {
    test.setTimeout(180_000);
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const randomOctet = Math.floor(20 + Math.random() * 200);
    const simulatedIp = `198.51.100.${isMobile ? randomOctet : (randomOctet % 200) + 1}`;
    await page.route('**/api/**', async (route) => {
      await route.continue({
        headers: {
          ...route.request().headers(),
          'x-forwarded-for': simulatedIp,
        },
      });
    });

    const pageErrors: string[] = [];
    const server5xxErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 500) {
        server5xxErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Train Your Skills' }).click();
    await expect(
      page.getByRole('heading', { name: /Dynamic Challenge Mode · Train Your Skills/i })
    ).toBeVisible();

    // 1. Setup Audio Mute / Unmute
    await page.getByRole('button', { name: 'Mute audio' }).click();
    await page.getByRole('button', { name: 'Unmute audio' }).click();

    // 2. Simplified setup dashboard: compact daily quota below Generate New Challenge, no Statistics disclosure
    await expect(page.getByText('Statistics, Quota & How It Works')).toHaveCount(0);
    await expect(page.getByTestId('dynamic-daily-quota-indicator')).toBeVisible();

    // 3. Locked Hard & Expert Difficulty combos as guest -> quota alert & Sign In prompts -> switch Medium -> Easy
    const configSection = page.getByRole('region', { name: 'Challenge configuration' });
    await configSection.getByRole('button', { name: 'Hard' }).click();
    await expect(page.getByRole('alert')).toContainText('Hard difficulty requires a signed-in account');
    await page.getByRole('button', { name: 'Sign In for Hard' }).click();
    await page.getByRole('button', { name: 'Close sign in dialog' }).click();

    await configSection.getByRole('button', { name: 'Expert' }).click();
    await expect(page.getByRole('alert')).toContainText('Expert difficulty requires a signed-in account');
    await page.getByRole('button', { name: 'Sign In Free', exact: true }).click();
    await page.getByRole('button', { name: 'Close sign in dialog' }).click();

    await configSection.getByRole('button', { name: 'Medium' }).click();
    await configSection.getByRole('button', { name: 'Easy' }).click();

    // 4. Domain Category Pills + Select Dropdown + Random Domain combos
    for (const catLabel of [
      'Routing & Core',
      'Perimeter & Traffic',
      'Identity & PKI',
      'Cloud & Zero Trust',
      'SOC & AppSec',
      'All Categories',
    ]) {
      await configSection.getByRole('button', { name: catLabel, exact: true }).click();
    }
    await configSection.getByRole('button', { name: 'Random Domain' }).click();
    await page.locator('#dynamic-domain-select').selectOption('Firewall and ACL Security');

    // 5. LIVE Unmocked Challenge Generation (/api/dynamic-challenges/generate-stream)
    await configSection.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(page.getByText(/Attempts remaining: 3\/3/i)).toBeVisible({ timeout: 110_000 });

    const generatedTitle = (await page.locator('main h1').first().textContent())?.trim() ?? '';
    expect(generatedTitle.length).toBeGreaterThan(3);

    // 6. Setup <-> Return to Active Challenge, Briefing toggle, Header overflow menu
    await page.getByRole('button', { name: 'Setup', exact: true }).click();
    await page.getByRole('button', { name: 'Return to Active Challenge →' }).click();
    await expect(page.getByRole('heading', { name: generatedTitle })).toBeVisible();

    const briefingBtn = page.getByRole('button', { name: /Hide Briefing|Incident Briefing/i });
    await briefingBtn.click();
    await briefingBtn.click();

    // Test global sound toggle in the main navigation header and verify no local mute menuitem exists
    const globalSoundBtn = page.getByTestId('global-sound-toggle');
    await expect(globalSoundBtn).toHaveAttribute('aria-label', 'Mute audio');
    await globalSoundBtn.click();
    await expect(globalSoundBtn).toHaveAttribute('aria-label', 'Unmute audio');
    await globalSoundBtn.click();
    await expect(globalSoundBtn).toHaveAttribute('aria-label', 'Mute audio');

    await page.getByRole('button', { name: 'Challenge details and actions' }).click();
    await expect(page.getByRole('menuitem', { name: /Mute Sound Effects|Unmute Sound Effects/i })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // 7. Live Hint Reveal
    await page.getByRole('button', { name: /Hint \(0\/3\)/i }).click();
    await expect(page.getByText('Hints (1/3)')).toBeVisible({ timeout: 15_000 });

    // 8. Evidence Explorer Controls: Artifact actions (Bookmark, Copy, Ask Gemini), Settings drawer (Formatted/Raw, font sizes, Wrap, Marked/Bookmarked, Reset), Expand/Collapse, Fullscreen
    await page.getByRole('button', { name: /Mark line 1 suspicious/i }).first().click();

    await page.getByRole('button', { name: 'Artifact actions' }).click();
    await page.getByRole('menuitem', { name: 'Bookmark Artifact' }).click();
    await page.getByRole('button', { name: 'Artifact actions' }).click();
    await page.getByRole('menuitem', { name: 'Copy Artifact' }).click();

    await page.getByRole('button', { name: 'Filters and display settings' }).click();
    await page.getByRole('button', { name: 'Set font size to 15px' }).click();
    await page.getByRole('button', { name: 'Set font size to 16px' }).click();
    await page.getByRole('button', { name: 'Set font size to 14px' }).click();
    await page.getByRole('button', { name: 'Wrap' }).click();
    await page.getByRole('button', { name: 'Wrap' }).click();
    await page.getByRole('button', { name: 'Raw View' }).click();
    if (await page.getByRole('button', { name: 'Formatted View' }).isVisible()) {
      await page.getByRole('button', { name: 'Formatted View' }).click();
    }
    await page.getByRole('button', { name: 'Marked (1)', exact: true }).click();
    await page.getByRole('button', { name: 'Bookmarked (1)', exact: true }).click();
    await page.getByRole('button', { name: 'Reset Filters' }).click();
    await page.getByRole('button', { name: 'Filters and display settings' }).click();

    if (!isMobile) {
      await page.getByRole('button', { name: 'Expand evidence workspace' }).click();
      await page.getByRole('button', { name: 'Collapse evidence workspace' }).click();
    }

    await page.getByRole('button', { name: 'Open fullscreen view' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: 'Exit fullscreen view' }).click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // 9. Live AI Assistant with Attached Artifact Context
    await page.getByRole('button', { name: 'Artifact actions' }).click();
    await page.getByRole('menuitem', { name: 'Ask AI Assistant about artifact' }).click();
    const tutorDrawer = page.getByRole('dialog', { name: 'AI Assistant' });
    await expect(tutorDrawer).toBeVisible();
    await expect(tutorDrawer.getByText(/Focused:/i)).toBeVisible();
    await tutorDrawer.getByRole('button', { name: 'Remove attached evidence' }).click();
    await expect(tutorDrawer.getByText(/Focused:/i)).toHaveCount(0);

    if (!isMobile) {
      await tutorDrawer.getByRole('button', { name: 'Close AI Assistant' }).click();
      await page.getByRole('button', { name: 'Artifact actions' }).click();
      await page.getByRole('menuitem', { name: 'Ask AI Assistant about artifact' }).click();
      await expect(tutorDrawer.getByText(/Focused:/i)).toBeVisible();
      await tutorDrawer
        .getByLabel('Message AI Assistant')
        .fill('In one short sentence, what type of telemetry is shown in this focused artifact?');
      await tutorDrawer.getByRole('button', { name: 'Send message to AI Assistant' }).click();
      await expect(tutorDrawer.getByRole('button', { name: 'Copy AI Assistant response' })).toBeVisible({
        timeout: 45_000,
      });
    }
    await tutorDrawer.getByRole('button', { name: 'Close AI Assistant' }).click();

    // 10. Network Topology Tab (when scenario includes topology)
    const topologyTab = page.getByRole('tab', { name: /^Topology$/i });
    if (await topologyTab.isVisible()) {
      await topologyTab.click();
      const inspectJump = page
        .getByRole('region', { name: 'Network Topology' })
        .getByRole('button', { name: /^Inspect: /i })
        .first();
      if (await inspectJump.isVisible()) {
        await inspectJump.click();
      } else {
        await page.getByRole('tab', { name: /^Evidence/i }).click();
      }
    }

    // 11. Notes & Structured vs Free-Form Report + Live Submit Answer + Live View Solution
    if (isMobile) {
      await page.getByRole('tab', { name: /^Notes$/i }).click();
      await page.locator('#investigation-notebook-input').fill('Correlating ACL rule order and logs.');
      await page.getByRole('tab', { name: /^Report$/i }).click();
    } else {
      const sidePanelControls = page.getByRole('group', { name: 'Side panel controls' });
      await sidePanelControls.getByRole('button', { name: 'Notes' }).click();
      await page.locator('#investigation-notebook-input').fill('Correlating ACL rule order and logs.');
      await sidePanelControls.getByRole('button', { name: 'Report' }).click();
    }

    await page.getByRole('button', { name: 'Structured Report' }).click();
    await page.locator('#structured-rootCause').fill('Initial hypothesis: checking firewall rule order.');
    await page.locator('#structured-supportingEvidence').fill('Reviewed primary firewall and log artifacts.');
    await page.locator('#structured-impactAssessment').fill('Edge segment exposure under investigation.');
    await page.locator('#structured-containment').fill('Block untrusted source IP at perimeter.');
    await page.locator('#structured-remediation').fill('Reorder and tighten permissive ACL entries.');
    await page.locator('#structured-verification').fill('Re-test allowed and denied flows.');

    // Switch to Free-Form and back to Structured Report to confirm non-destructive toggle
    await page.getByRole('button', { name: 'Free-Form' }).click();
    await page.getByRole('button', { name: 'Structured Report' }).click();

    if (!isMobile) {
      // Live Submit Answer against real Gemini evaluator
      await page.getByRole('button', { name: 'Submit Answer' }).click();
      const evalRegion = page.getByRole('region', { name: 'Evaluation Results' });
      await expect(evalRegion).toBeVisible({ timeout: 60_000 });
      await evalRegion.getByText('Detailed Feedback & Next Steps').click();
    }

    // If still active (not completed on 1st attempt), test live View Solution (/give-up) + Solution & Analysis clickable evidence jump
    const viewSolutionBtn = page.getByRole('button', { name: /^View Solution$/ });
    if (await viewSolutionBtn.isVisible()) {
      await viewSolutionBtn.click();
      await page.getByRole('button', { name: 'Keep Investigating' }).click();
      await viewSolutionBtn.click();
      await page.getByRole('button', { name: 'Confirm & View Solution' }).click();
    }

    const liveSolution = page.getByRole('region', { name: 'Solution & Analysis' });
    await expect(liveSolution).toBeVisible({ timeout: 30_000 });
    const clickableEvidenceBtn = liveSolution.locator('ul button').first();
    if (await clickableEvidenceBtn.isVisible()) {
      await clickableEvidenceBtn.click();
    }

    // 12. Challenge Library: Search, Filters, Sort, Favorites, Review, Back to Library, Delete Cancel & Confirm Delete
    await page
      .getByRole('region', { name: 'Evaluation Results' })
      .getByRole('button', { name: 'Challenge Library' })
      .click();
    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib).toBeVisible();
    await expect(lib.getByText(generatedTitle)).toBeVisible();

    await lib.getByRole('button', { name: 'Sign In for Durable Library' }).click();
    await page.getByRole('button', { name: 'Close sign in dialog' }).click();

    await lib.getByLabel('Search saved challenges').fill(generatedTitle.slice(0, 8));
    await expect(lib.getByText(generatedTitle)).toBeVisible();

    await lib.getByRole('button', { name: 'Filter and sort saved challenges' }).click();
    await lib.getByLabel('Filter by difficulty').selectOption('Easy');
    await lib.getByLabel('Filter by completion status').selectOption('completed');
    await lib.getByLabel('Filter by generated date').selectOption('7d');
    await lib.getByLabel('Sort saved challenges', { exact: true }).selectOption('bestScore');
    await lib.getByRole('button', { name: 'Reset filters' }).click();
    await lib.getByRole('button', { name: 'Refresh saved challenges' }).click();

    // Mark Favorite -> Favorites Only -> Review -> Back to Library -> Delete -> Cancel -> Delete -> Confirm Delete
    await lib.getByRole('button', { name: `More actions for ${generatedTitle}` }).click();
    await page.getByRole('menuitem', { name: 'Mark Favorite' }).click();
    await lib.getByRole('button', { name: 'Favorites Only' }).click();
    await expect(lib.getByText(generatedTitle)).toBeVisible();

    await lib.getByRole('button', { name: 'Review' }).click();
    await expect(page.getByText(/Completed Investigation Review/i)).toBeVisible();
    await page.getByRole('button', { name: 'Back to Library' }).click();

    await lib.getByRole('button', { name: `More actions for ${generatedTitle}` }).click();
    await page.getByRole('menuitem', { name: `Delete ${generatedTitle}` }).click();
    await lib.getByRole('button', { name: 'Cancel' }).click();
    await expect(lib.getByText(generatedTitle)).toBeVisible();

    await lib.getByRole('button', { name: `More actions for ${generatedTitle}` }).click();
    await page.getByRole('menuitem', { name: `Delete ${generatedTitle}` }).click();
    await lib.getByRole('button', { name: 'Confirm Delete' }).click();
    await expect(lib.getByText(/No Saved Challenges Yet|No Challenges Match Your Filters/i)).toBeVisible();

    expect(server5xxErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
