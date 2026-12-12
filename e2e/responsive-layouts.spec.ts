import { expect, test } from '@playwright/test';

const RESPONSIVE_MOCK_CHALLENGE = {
  sessionId: 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff',
  incidentId: 'INC-RESP-01',
  environment: 'Multi-Segment Enterprise Edge',
  severity: 'High',
  title: 'Cross-VRF Route Leak & Responsive Telemetry Verification',
  domain: 'VLAN and VRF Segmentation',
  difficulty: 'Medium',
  briefing: 'Investigate cross-VRF reachability between tenant workload and management subnet.',
  objective: 'Pinpoint route-target misconfiguration and specify safe containment.',
  evidence: [
    {
      id: 'ev-1',
      label: 'Bastion SSH Auth Log',
      category: 'Syslog',
      formatHint: 'syslog',
      content: [
        '2026-12-10T14:05:12Z mgmt-bastion sshd[4412]: Failed password for admin from 10.100.10.54 port 53210 ssh2',
        '2026-12-10T14:05:19Z mgmt-bastion sshd[4418]: Accepted publickey for netops from 10.250.99.12 port 49102 ssh2',
      ].join('\n'),
    },
  ],
  topology: {
    summary: 'PE-LEAF-01 connecting VRF-GUEST and VRF-MGMT.',
    nodes: [
      { id: 'guest', label: 'VRF-GUEST', type: 'segment', ipOrCidr: '10.100.10.0/24', evidenceIds: ['ev-1'] },
      { id: 'mgmt', label: 'VRF-MGMT', type: 'server', ipOrCidr: '10.250.99.0/24', evidenceIds: ['ev-1'] },
    ],
    links: [{ from: 'guest', to: 'mgmt', label: 'RT Leak', protocol: 'BGP-VPNv4' }],
  },
  recommendedReportSections: ['rootCause', 'remediation'],
  hintsTotal: 3,
  hintsRevealed: 0,
  revealedHints: [],
  hintPenaltyPerHint: 75,
  expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  maxScore: 1350,
  attemptsUsed: 0,
  maxAttempts: 3,
  attemptsRemaining: 3,
  quotaRemainingDaily: 2,
  unlimitedQuota: false,
};

async function assertNoHorizontalOverflow(page: import('@playwright/test').Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected on ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
  ).toBeLessThanOrEqual(metrics.clientWidth + 2);
}

test.describe('Responsive Desktop & Mobile Layout Audit', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('verifies zero horizontal overflow, navigation usability, and adaptive Evidence Explorer layout across all primary views', async ({
    page,
  }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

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

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(RESPONSIVE_MOCK_CHALLENGE),
      });
    });

    // 1. Landing Page
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Train in open labs. Prove it in the campaign.' })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Landing Page');

    // 2. Campaign Mode & Room 01
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();
    await expect(
      page.getByRole('heading', { name: 'Campaign Mode · Prove Your Skills' })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Campaign Mode');

    await page.getByRole('button', { name: 'Enter Room' }).first().click();
    await expect(page.getByText('Incident Briefing')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Campaign Room 01');

    // 3. Dynamic Challenge Mode + Evidence Explorer + Topology
    await page.getByRole('button', { name: 'Back to Campaign' }).click();
    await page.getByRole('button', { name: 'Train in Dynamic Challenge Mode' }).click();
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(
      page.getByRole('heading', { name: RESPONSIVE_MOCK_CHALLENGE.title })
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Dynamic Challenge Workspace');

    if (isMobile) {
      // Mobile workspace tabs must be visible and functional
      await expect(page.getByRole('tablist', { name: 'Investigation workspace panels' })).toBeVisible();
      // Open display settings drawer to verify mobile defaults to Card Layout (offering "Table Layout" toggle)
      await page.getByRole('button', { name: 'Filters and display settings' }).click();
      await expect(page.getByRole('button', { name: 'Table Layout' })).toBeVisible();
      await page.getByRole('button', { name: 'Filters and display settings' }).click();

      await page.getByRole('tab', { name: /^Topology$/i }).click();
      await expect(page.getByRole('button', { name: 'Inspect topology node VRF-GUEST' })).toBeVisible();
      await page.getByRole('tab', { name: /^Report$/i }).click();
      await expect(page.getByLabel(/Your Investigation Answer/i)).toBeVisible();
      await page.getByRole('tab', { name: /^Notes$/i }).click();
      await expect(
        page.getByRole('region', { name: 'Investigation Notebook' }).last()
      ).toBeVisible();
      await assertNoHorizontalOverflow(page, 'Mobile Dynamic Tabs');
    } else {
      // Desktop shows table layout by default (offering "Card Layout" toggle inside Filters drawer) and simultaneous Report panel
      await page.getByRole('button', { name: 'Filters and display settings' }).click();
      await expect(page.getByRole('button', { name: 'Card Layout' })).toBeVisible();
      await page.getByRole('button', { name: 'Filters and display settings' }).click();
      await expect(page.getByLabel(/Your Investigation Answer/i)).toBeVisible();
      await expect(page.locator('table')).toBeVisible();
    }

    expect(pageErrors).toEqual([]);
  });

  test('verifies Challenge Library switcher, search/filters, resume, inline delete, and zero overflow on desktop and mobile', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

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

    await page.route('**/api/dynamic-challenges/generate*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...RESPONSIVE_MOCK_CHALLENGE,
          challengeId: 'cccccccc-dddd-4eee-8fff-111111111111',
          savedToLibrary: false,
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: 'Train Your Skills' }).click();

    // Verify Dynamic Challenge Mode switcher offers Generate New Challenge & Challenge Library
    const generateSectionBtn = page.getByRole('button', { name: /Generate New Challenge/i });
    const librarySectionBtn = page.getByRole('button', { name: /Challenge Library/i });
    await expect(generateSectionBtn).toBeVisible();
    await expect(librarySectionBtn).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Dynamic Setup With Library Switcher');

    // Generate challenge (auto-saved to temporary browser library for guests)
    await page.getByRole('button', { name: 'Generate Challenge' }).click();
    await expect(
      page.getByRole('heading', { name: RESPONSIVE_MOCK_CHALLENGE.title })
    ).toBeVisible();

    // Switch to Challenge Library and verify saved entry, guest notice, filters, and zero overflow
    await page.getByRole('button', { name: /Challenge Library/i }).click();
    const libraryRegion = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(libraryRegion.getByText(/Temporary Browser Storage/i)).toBeVisible();
    await expect(libraryRegion.getByText(RESPONSIVE_MOCK_CHALLENGE.title)).toBeVisible();
    await expect(libraryRegion.getByLabel('Search saved challenges')).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Challenge Library View');

    // Toggle favorite via row actions menu and filter by favorites via Filters drawer
    await libraryRegion
      .getByRole('button', { name: `More actions for ${RESPONSIVE_MOCK_CHALLENGE.title}` })
      .click();
    await page.getByRole('menuitem', { name: 'Mark Favorite' }).click();
    await libraryRegion.getByRole('button', { name: 'Filter and sort saved challenges' }).click();
    await libraryRegion.getByRole('button', { name: /Favorites Only/i }).click();
    await expect(libraryRegion.getByText(RESPONSIVE_MOCK_CHALLENGE.title)).toBeVisible();

    // Resume from library without triggering a new generate call
    await libraryRegion.getByRole('button', { name: /^Resume$/i }).click();
    await expect(
      page.getByRole('heading', { name: RESPONSIVE_MOCK_CHALLENGE.title })
    ).toBeVisible();

    // Return to library and delete via inline confirmation (never window.confirm)
    await page.getByRole('button', { name: /Challenge Library/i }).click();
    await libraryRegion
      .getByRole('button', { name: `More actions for ${RESPONSIVE_MOCK_CHALLENGE.title}` })
      .click();
    await page.getByRole('menuitem', { name: `Delete ${RESPONSIVE_MOCK_CHALLENGE.title}` }).click();
    await libraryRegion.getByRole('button', { name: /Confirm Delete/i }).click();
    await expect(libraryRegion.getByText(/No Saved Challenges Yet/i)).toBeVisible();
    await assertNoHorizontalOverflow(page, 'Challenge Library Empty View');

    expect(pageErrors).toEqual([]);
  });
});
