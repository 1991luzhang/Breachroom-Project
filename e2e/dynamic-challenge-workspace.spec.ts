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
        averageScorePercent: challengesAttempted > 0 ? Math.round((totalPoints / (challengesAttempted * 1350)) * 100) : 0,
      }),
    });
  });

  await page.route('**/api/dynamic-challenges/generate', async (route) => {
    genCount += 1;
    if (options?.failFirstGenerateWith502 && genCount === 1) {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'New challenges are temporarily unavailable. Please try again shortly or play an available challenge.',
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
          whatYouMissed: ['Did not identify AAA fallback "none" or WAN-IN rule 10 permitting TCP/22 from any.'],
          unsupportedAssumptions: ['No evidence supports a printer cable fault.'],
          recommendedNextSteps: ['Inspect EDGE-R1 Running Config and Perimeter Inbound ACL.'],
          rubricBreakdown: [
            { category: 'Root-cause identification', scorePercent: 10, maxWeight: 40, assessment: 'incorrect', rationale: 'Missed AAA fallback and ACL exposure.' },
            { category: 'Remediation & verification', scorePercent: 10, maxWeight: 60, assessment: 'missing', rationale: 'No valid remediation provided.' },
          ],
          attemptsUsed: 1,
          maxAttempts: 3,
          attemptsRemaining: 2,
          canRetry: true,
          completed: false,
          gaveUp: false,
          solutionBreakdown: null,
          alreadySubmitted: false,
          dynamicStats: { challengesAttempted: 1, challengesSolved: 0, totalPoints: 60, averageScorePercent: 10 },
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
          feedback: 'You accurately identified the AAA fallback issue but omitted ACL remediation and verification.',
          whatYouGotRight: ['Identified AAA fallback method "none" on EDGE-R1.'],
          whatYouMissed: ['Missing restriction of WAN-IN rule 10 (permit tcp any any eq 22) and verification steps.'],
          recommendedNextSteps: ['Restrict SSH access to management CIDRs and keep HTTPS TCP/443 permitted.'],
          rubricBreakdown: [
            { category: 'Root-cause identification', scorePercent: 90, maxWeight: 40, assessment: 'strong', rationale: 'Correctly cited AAA fallback none.' },
            { category: 'Remediation & verification', scorePercent: 23, maxWeight: 60, assessment: 'partial', rationale: 'Did not address WAN-IN ACL hardening.' },
          ],
          attemptsUsed: 2,
          maxAttempts: 3,
          attemptsRemaining: 1,
          canRetry: true,
          completed: false,
          gaveUp: false,
          solutionBreakdown: null,
          alreadySubmitted: false,
          dynamicStats: { challengesAttempted: 1, challengesSolved: 0, totalPoints: 600, averageScorePercent: 50 },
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
          { category: 'Root-cause identification', scorePercent: 95, maxWeight: 40, assessment: 'strong', rationale: 'Correlated syslog, config, and pcap accurately.' },
          { category: 'Remediation & verification', scorePercent: 93, maxWeight: 60, assessment: 'strong', rationale: 'Safe AAA local fallback + scoped SSH ACL + verification.' },
        ],
        attemptsUsed: 3,
        maxAttempts: 3,
        attemptsRemaining: 0,
        canRetry: false,
        completed: true,
        gaveUp: false,
        solutionBreakdown: {
          correctSolution:
            'Replace AAA fallback "none" with "local", scope WAN-IN rule 10 to trusted admin VPN CIDRs, keep HTTPS 443 allowed, and verify VTY access.',
          stepByStepExplanation: [
            'Correlate TACACS+ unreachable event with method: none login from 198.51.100.22.',
            'Harden AAA fallback and perimeter ACL rule 10.',
          ],
          keyEvidence: ['ev-syslog shows method: none privilege 15 login', 'ev-acl rule 10 permits TCP/22 from any'],
          cybersecurityConcepts: ['AAA Fail-Safe Defaults', 'Firewall Least Privilege'],
          defensiveRecommendations: ['Use local encrypted break-glass credentials and out-of-band management ACLs.'],
        },
        alreadySubmitted: false,
        dynamicStats: { challengesAttempted: 1, challengesSolved: 1, totalPoints: 1200, averageScorePercent: 94 },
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
          correctSolution: 'Replace AAA fallback "none" with "local" and restrict WAN-IN SSH access.',
          stepByStepExplanation: ['Inspect AAA config and WAN-IN rule 10.'],
          keyEvidence: ['ev-syslog', 'ev-config', 'ev-acl'],
          cybersecurityConcepts: ['AAA Fallback Hardening'],
          defensiveRecommendations: ['Restrict management plane access to VPN CIDRs.'],
        },
        alreadySubmitted: false,
        dynamicStats: { challengesAttempted: 1, challengesSolved: 0, totalPoints: 0, averageScorePercent: 0 },
      }),
    });
  });
}

test.describe('Dynamic Challenge Mode — Evidence Explorer, Grading Lifecycle, Hints, Errors & Session Preservation', () => {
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
    await page.getByRole('button', { name: 'Enter Dynamic Challenge Mode' }).click();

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
    await expect(
      page.getByRole('heading', { name: MOCK_DYNAMIC_CHALLENGE.title })
    ).toBeVisible();

    // 2. Verify Evidence Explorer auto-formatting across all 5 artifacts
    // 2a. Syslog formatted view, chronological sort, multiline expand, search navigation, Raw toggle, Fullscreen
    await expect(page.getByText('Formatted View')).toBeVisible();
    await expect(page.getByText('EDGE-R1').first()).toBeVisible();

    // Verify readable monospace font size >= 14px in evidence surface
    const computedMonoSize = await page
      .locator('[data-evidence-line]')
      .first()
      .evaluate((el) => Number.parseFloat(window.getComputedStyle(el).fontSize));
    expect(computedMonoSize).toBeGreaterThanOrEqual(14);

    // Mark line 1 & switch Formatted -> Raw -> Formatted verifying mark persists
    await page.getByRole('button', { name: /Mark line 1 suspicious/i }).first().click();
    await page.getByRole('button', { name: 'Raw View' }).click();
    await expect(page.getByText('Marked (1)')).toBeVisible();
    await page.getByRole('button', { name: 'Formatted View' }).click();
    await expect(page.getByText('Marked (1)')).toBeVisible();

    // Test keyword search & Prev/Next navigation
    await page.getByLabel('Search evidence lines').fill('EDGE-R1');
    await expect(page.getByText(/1 \/ \d+ matches/)).toBeVisible();
    await page.getByRole('button', { name: 'Next search match' }).click();
    await page.getByRole('button', { name: 'Reset Filters' }).click();

    // Test Fullscreen & Escape
    await page.getByRole('button', { name: 'Fullscreen' }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // 2b. Switch across Config, ACL, PCAP, JSON tabs and confirm formatted views render cleanly
    await page.getByRole('tab', { name: /EDGE-R1 Running Config/i }).click();
    await expect(page.getByText('aaa authentication login default group tacacs+ none')).toBeVisible();

    await page.getByRole('tab', { name: /Perimeter Inbound ACL/i }).click();
    await expect(page.getByText('WAN-IN')).toBeVisible();
    await expect(page.locator('[data-evidence-line]').filter({ hasText: 'PERMIT' }).first()).toBeVisible();

    await page.getByRole('tab', { name: /WAN Capture Excerpt/i }).click();
    await expect(
      page.locator('[data-evidence-line]').filter({ hasText: '198.51.100.22.54102' }).first()
    ).toBeVisible();
    if (isMobileProject) {
      await page.getByRole('button', { name: 'Inspect packet details' }).first().click();
    } else {
      await page.getByRole('button', { name: 'Expand packet 1' }).click();
    }

    await page.getByRole('tab', { name: /IAM Audit Webhook Response/i }).click();
    await expect(page.getByText('Formatted JSON Tree')).toBeVisible();

    // 3. Test progressive hint reveal
    await page.getByRole('button', { name: 'Reveal Hint (0/3)' }).click();
    await expect(page.getByText('Investigation Hints (1 of 3 unlocked)')).toBeVisible();
    await expect(page.getByText('-75 pts server deduction')).toBeVisible();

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
    await expect(page.getByText('Official Solution & Technical Debrief')).toHaveCount(0);

    // 6. Test mode-switching preserves active dynamic session & typed draft
    await answerBox.fill('Partial analysis: EDGE-R1 AAA fallback uses method none.');
    await page.getByRole('button', { name: 'Switch to Campaign Mode' }).click();
    await expect(page.getByText('Guided Incident Containment Campaign')).toBeVisible();
    await page.getByRole('button', { name: 'Switch to Dynamic Mode' }).click();
    await expect(page.getByRole('heading', { name: MOCK_DYNAMIC_CHALLENGE.title })).toBeVisible();
    if (isMobileProject) {
      await page.getByRole('tab', { name: /^Report$/i }).click();
    }
    await expect(answerBox).toHaveValue('Partial analysis: EDGE-R1 AAA fallback uses method none.');

    // 7. Submit Partially Correct -> verifies Rubric Breakdown & still NO solution leak
    await page.getByRole('button', { name: 'Revise & Resubmit' }).click();
    await expect(page.getByText('Result: Partially Correct')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Rubric Breakdown' })).toBeVisible();
    await expect(page.getByText('Official Solution & Technical Debrief')).toHaveCount(0);

    // 8. Submit Complete Correct answer -> verifies Result: Correct, Official Debrief, & Scorecard update
    await answerBox.fill(
      'EDGE-R1 uses AAA fallback "none" and WAN-IN rule 10 allows TCP/22 from any. Replace "none" with "local", scope SSH to admin VPN CIDR, preserve HTTPS 443, and verify.'
    );
    await page.getByRole('button', { name: 'Revise & Resubmit' }).click();
    await expect(page.getByText('Result: Correct')).toBeVisible();
    await expect(page.getByText('Official Solution & Technical Debrief')).toBeVisible();

    const dynScorecard = page.getByRole('region', { name: 'Dynamic Challenge Mode Scorecard' });
    await expect(dynScorecard.getByText('1,200')).toBeVisible();
    expect(pageErrors).toEqual([]);
  });

  test('verifies View Solution confirmation guard and full debrief disclosure on give-up', async ({
    page,
  }, testInfo) => {
    const isMobileProject = testInfo.project.name === 'mobile-chromium';
    await installDynamicMocks(page);

    await page.goto('/');
    await page.getByRole('button', { name: 'Enter Dynamic Challenge Mode' }).click();
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(page.getByRole('heading', { name: MOCK_DYNAMIC_CHALLENGE.title })).toBeVisible();

    if (isMobileProject) {
      await page.getByRole('tab', { name: /^Report$/i }).click();
    }

    await page.getByRole('button', { name: /^View Solution$/ }).click();
    await expect(page.getByText(/Viewing the solution will end this challenge/i)).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & View Solution' }).click();
    await expect(page.getByText('Official Solution & Technical Debrief')).toBeVisible();
    await expect(
      page.getByText('Replace AAA fallback "none" with "local" and restrict WAN-IN SSH access.')
    ).toBeVisible();
  });
});
