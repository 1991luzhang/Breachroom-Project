import { expect, test } from '@playwright/test';

test.describe('Home, Auth, Campaign Hub, All 10 Rooms, Competitive Rules & Live Ask Gemini', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('tests Home, Header nav, AuthModal tabs/validation, Campaign subviews, difficulty filters, 3-attempt cap, View Solution forfeit, Educational Replay, and live Ask Gemini', async ({
    page,
  }, testInfo) => {
    test.setTimeout(120_000);
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    const server5xxErrors: string[] = [];

    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.url().includes('/api/') && res.status() >= 500) {
        server5xxErrors.push(`${res.status()} ${res.request().method()} ${res.url()}`);
      }
    });

    // 1. Landing Page & AuthModal interactions
    await page.goto('/');
    await expect(
      page.getByRole('heading', { name: 'Train in open labs. Prove it in the campaign.' })
    ).toBeVisible();

    // Open Sign In modal from header
    await page.getByRole('banner').getByRole('button', { name: 'Sign In' }).click();
    const authDialog = page.getByRole('dialog', {
      name: /Sign In to Sync & Verify|Create Operator Account/i,
    });
    await expect(authDialog).toBeVisible();
    await expect(authDialog.getByRole('button', { name: 'Continue with Google' })).toBeVisible();

    // Switch Sign In <-> Register tabs in AuthModal
    await authDialog.getByRole('button', { name: 'Register', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Create Operator Account' })).toBeVisible();
    await expect(authDialog.getByRole('button', { name: 'Create Account' })).toBeVisible();

    await authDialog.getByRole('button', { name: 'Sign In', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Sign In to Sync & Verify' })).toBeVisible();

    // Test client-side validation message via short password bypass / empty email check
    await authDialog.getByLabel('Email Address').fill('analyst@breachroom.test');
    await authDialog.getByLabel('Password').evaluate((el: HTMLInputElement) => {
      el.removeAttribute('minlength');
    });
    await authDialog.getByLabel('Password').fill('123');
    await authDialog.getByRole('button', { name: 'Sign In with Email' }).click();
    await expect(
      authDialog.getByText('Enter a valid email and a password with at least 6 characters.')
    ).toBeVisible();
    await authDialog.getByRole('button', { name: 'Close sign in dialog' }).click();
    await expect(authDialog).toHaveCount(0);

    // 2. Primary Navigation & Home CTA Cards
    await page.getByRole('button', { name: 'Train Your Skills' }).click();
    await expect(
      page.getByRole('heading', { name: /Dynamic Challenge Mode · Train Your Skills/i })
    ).toBeVisible();

    if (isMobile) {
      await page.getByRole('banner').getByRole('button', { name: 'Home' }).click();
    } else {
      const nav = page.getByRole('navigation', { name: 'Primary navigation' });
      await nav.getByRole('button', { name: 'Performance Profile' }).click();
      await expect(page.getByRole('region', { name: 'Campaign Performance Profile' })).toBeVisible();
      await nav.getByRole('button', { name: 'Leaderboard' }).click();
      await expect(page.getByRole('heading', { name: 'Campaign Leaderboard' })).toBeVisible();
      await nav.getByRole('button', { name: 'Dynamic Challenge' }).click();
      await expect(
        page.getByRole('heading', { name: /Dynamic Challenge Mode · Train Your Skills/i })
      ).toBeVisible();
      await nav.getByRole('button', { name: 'Home' }).click();
    }

    await expect(
      page.getByRole('heading', { name: 'Train in open labs. Prove it in the campaign.' })
    ).toBeVisible();

    // Enter Campaign Mode via Home card
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();
    await expect(
      page.getByRole('heading', { name: 'Campaign Mode · Prove Your Skills' })
    ).toBeVisible();

    // Test Campaign Hub cross-navigation links
    await page.getByRole('button', { name: 'Back to Home' }).click();
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();
    await page.getByRole('button', { name: 'Train in Dynamic Challenge Mode' }).click();
    await page.getByRole('button', { name: 'Switch to Campaign Mode' }).click();
    await page.getByRole('button', { name: 'Train Your Skills →' }).click();
    await page.getByRole('button', { name: 'Switch to Campaign Mode' }).click();

    // Verify initial Campaign Mode Scorecard & sequential room locking (no Unlock All)
    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();
    await expect(page.getByRole('button', { name: /Unlock All/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Complete Previous' }).first()).toBeDisabled();

    // Test all 5 Difficulty Filter buttons
    for (const filterLevel of ['Easy', 'Medium', 'Hard', 'Expert', 'All'] as const) {
      await page.getByRole('button', { name: filterLevel, exact: true }).click();
    }
    await expect(page.getByText('The Poisoned Inbox')).toBeVisible();
    await expect(page.getByText('Core Vault Lockdown')).toBeVisible();

    // Test Performance Profile sub-tab controls
    await page.getByRole('button', { name: 'Performance Profile' }).last().click();
    const profileRegion = page.getByRole('region', { name: 'Campaign Performance Profile' });
    await expect(profileRegion).toBeVisible();
    await profileRegion.getByRole('button', { name: 'Copy Profile Summary' }).click();
    await profileRegion.getByRole('button', { name: 'Sign In to Verify' }).click();
    await page.getByRole('button', { name: 'Close sign in dialog' }).click();

    // Test Campaign Leaderboard sub-tab controls
    await page.getByRole('button', { name: 'Campaign Leaderboard' }).last().click();
    await expect(page.getByRole('heading', { name: 'Campaign Leaderboard' })).toBeVisible();
    await page.getByRole('button', { name: 'Refresh Rankings' }).click();
    await page.getByRole('button', { name: 'Sign In to Compete' }).click();
    await page.getByRole('button', { name: 'Close sign in dialog' }).click();

    // Return to Campaign Rooms sub-tab and launch Room 01 via top CTA
    await page.getByRole('button', { name: 'Campaign Rooms (10)' }).click();
    await page.getByRole('button', { name: 'Start Campaign (Room 01)' }).click();
    await expect(page.getByRole('heading', { name: 'The Poisoned Inbox' })).toBeVisible();
    await expect(page.getByText('Attempts: 3 / 3 left')).toBeVisible();

    // 3. Test Room 01 Controls: Briefing toggle, Overflow menu (Mute/Unmute, View Solution -> Cancel), Hints (0..3)
    const briefingToggle = page.getByRole('button', { name: 'Incident Briefing' });
    const initialExpanded = await briefingToggle.getAttribute('aria-expanded');
    await briefingToggle.click();
    await expect(briefingToggle).toHaveAttribute(
      'aria-expanded',
      initialExpanded === 'true' ? 'false' : 'true'
    );
    await briefingToggle.click();

    await page.getByRole('button', { name: 'Room actions' }).click();
    await page.getByRole('menuitem', { name: 'Mute audio' }).click();
    await page.getByRole('button', { name: 'Room actions' }).click();
    await page.getByRole('menuitem', { name: 'Unmute audio' }).click();

    await page.getByRole('button', { name: 'Room actions' }).click();
    await page.getByRole('menuitem', { name: 'View Solution (Forfeits Points)' }).click();
    await expect(
      page.getByRole('alertdialog', { name: /Reveal Solution & Forfeit Competitive Points/i })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('alertdialog')).toHaveCount(0);

    // Reveal all 3 progressive hints
    await page.getByRole('button', { name: 'Reveal Hint (0/3)' }).click();
    await expect(page.getByText('Optional Hints (1 of 3 unlocked)')).toBeVisible();
    await expect(page.getByText('-75 pts deduction')).toBeVisible();

    await page.getByRole('button', { name: 'Reveal Hint (1/3)' }).click();
    await expect(page.getByText('Optional Hints (2 of 3 unlocked)')).toBeVisible();
    await expect(page.getByText('-150 pts deduction')).toBeVisible();

    await page.getByRole('button', { name: 'Reveal Hint (2/3)' }).click();
    await expect(page.getByText('Optional Hints (3 of 3 unlocked)')).toBeVisible();
    await expect(page.getByText('-225 pts deduction')).toBeVisible();
    await expect(page.getByRole('button', { name: 'All Hints Shown' })).toBeDisabled();

    // 4. Test Live Ask Gemini in Active Competitive Room (Conceptual Guidance Only)
    await page.getByRole('button', { name: /Ask Gemini/i }).first().click();
    const tutorDialog = page.getByRole('dialog', { name: 'Ask Gemini Cybersecurity Tutor' });
    await expect(tutorDialog).toBeVisible();
    await expect(
      tutorDialog.getByText('Conceptual Guidance Only (Competitive Room)')
    ).toBeVisible();

    if (!isMobile) {
      await tutorDialog.getByRole('button', { name: 'Open Ask Gemini fullscreen' }).click();
      await tutorDialog.getByRole('button', { name: 'Exit Ask Gemini fullscreen' }).click();
    }

    // Send a live conceptual question on desktop project (tests real streaming end-to-end)
    if (!isMobile) {
      await tutorDialog
        .getByLabel('Ask Gemini about this challenge')
        .fill('In one short sentence, what is SPF in email authentication?');
      await tutorDialog.getByRole('button', { name: 'Send question to Ask Gemini' }).click();
      await expect(
        tutorDialog.getByRole('button', { name: 'Copy tutor response' })
      ).toBeVisible({ timeout: 45_000 });
      await tutorDialog.getByRole('button', { name: 'Copy tutor response' }).click();

      // Test Clear conversation -> Cancel -> Confirm Clear
      await tutorDialog.getByRole('button', { name: 'Clear Ask Gemini conversation' }).click();
      await tutorDialog.getByRole('button', { name: 'Cancel' }).click();
      await tutorDialog.getByRole('button', { name: 'Clear Ask Gemini conversation' }).click();
      await tutorDialog.getByRole('button', { name: 'Confirm Clear' }).click();
      await expect(tutorDialog.getByText('Suggested Questions')).toBeVisible();
    }

    await tutorDialog.getByRole('button', { name: 'Close Ask Gemini' }).click();

    // 5. Test Incomplete Guard (does NOT burn an attempt) followed by 3-Attempt Exhaustion Finalization
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(
      page.getByText('Classify all 4 emails as Safe or Phishing before locking the inbox.')
    ).toBeVisible();
    await expect(page.getByText('Attempts: 3 / 3 left')).toBeVisible();

    // Classify all 4 emails inaccurately (Mark Safe on all 4) to trigger 3 evaluated attempts
    await page.getByRole('button', { name: 'Mark Safe' }).click();
    await page.getByText('Q4 Direct Deposit Statement Available').click();
    await page.getByRole('button', { name: 'Mark Safe' }).click();
    await page.getByText('OVERDUE: Final Wire Notice Invoice #88412').click();
    await page.getByRole('button', { name: 'Mark Safe' }).click();
    await page.getByText('Unrecognized Login Attempt From Unknown Device').click();
    await page.getByRole('button', { name: 'Mark Safe' }).click();

    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Attempts: 2 / 3 left')).toBeVisible();
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Attempts: 1 / 3 left')).toBeVisible();
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();

    await expect(page.getByText('Room 01 Finalized · 3 Attempts Used')).toBeVisible();
    await expect(
      page.getByRole('heading', { name: /The Poisoned Inbox — Recorded as Unsuccessful \(0 pts\)/i })
    ).toBeVisible();

    // Verify core semantic sections of Solution & Analysis render
    const solutionRegion = page.getByRole('region', { name: 'Solution & Analysis' });
    await expect(solutionRegion).toBeVisible();
    for (const headingPattern of [
      /^Incident summary$/i,
      /^Root cause$/i,
      /^Supporting evidence$/i,
      /^Step-by-step solution$/i,
      /^Containment$/i,
      /^Remediation$/i,
      /^Verification$/i,
      /^Key takeaways$/i,
    ]) {
      await expect(solutionRegion.getByRole('heading', { name: headingPattern })).toBeVisible();
    }

    // Verify Ask Gemini switches to Post-Completion Debrief after room finalization
    await page.getByRole('button', { name: /Ask Gemini/i }).first().click();
    await expect(
      page
        .getByRole('dialog', { name: 'Ask Gemini Cybersecurity Tutor' })
        .getByText('Post-Completion Debrief', { exact: true })
    ).toBeVisible();
    await page
      .getByRole('dialog', { name: 'Ask Gemini Cybersecurity Tutor' })
      .getByRole('button', { name: 'Close Ask Gemini' })
      .click();

    // Test Educational Replay & replay solution toggles without mutating 0-pt official result
    await page.getByRole('button', { name: 'Replay Room (Educational)' }).click();
    await expect(page.getByText(/Educational Replay · Official Result Locked/i)).toBeVisible();
    await page.getByRole('button', { name: 'View Solution & Analysis' }).click();
    await expect(page.getByRole('button', { name: 'Return to Educational Replay' })).toBeVisible();
    await page.getByRole('button', { name: 'Return to Educational Replay' }).click();

    await page.getByRole('button', { name: 'Room actions' }).click();
    await page.getByRole('menuitem', { name: 'Reset replay workspace' }).click();

    // 6. Navigate to Room 02 (unlocked by Room 01 unsuccessful completion!) and test Voluntary View Solution Forfeit
    await page.getByRole('button', { name: 'Back to Campaign' }).click();
    await expect(scorecard.getByText('1 / 10')).toBeVisible();
    await page.getByRole('button', { name: 'Continue Campaign (Room 02)' }).click();
    await expect(page.getByRole('heading', { name: /Salted Vault Breach/i })).toBeVisible();

    await page.getByRole('button', { name: 'View Solution', exact: true }).click();
    await expect(
      page.getByRole('alertdialog', { name: /Reveal Solution & Forfeit Competitive Points/i })
    ).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & Reveal Solution (0 pts)' }).click();
    await expect(page.getByText('Room 02 Finalized · Solution Revealed')).toBeVisible();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible();

    // Advance directly to Room 03 via Next Room button to confirm forfeit unlocks Room 03
    await page.getByRole('button', { name: 'Next Room' }).click();
    await expect(page.getByRole('heading', { name: /Perimeter Gatekeeper/i })).toBeVisible();

    // Return Home via Breachroom header logo
    await page.getByRole('banner').getByRole('button', { name: 'Breachroom' }).click();
    await expect(
      page.getByRole('heading', { name: 'Train in open labs. Prove it in the campaign.' })
    ).toBeVisible();

    expect(server5xxErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('completes all 10 standardized Campaign rooms sequentially (Rooms 01–10) and verifies scorecards, Performance Profile, and Leaderboard', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await page.getByRole('button', { name: 'Prove Your Skills' }).click();

    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();

    // --- ROOM 01: Phishing ---
    await page.getByRole('button', { name: 'Enter Room' }).first().click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByText('Q4 Direct Deposit Statement Available').click();
    await page.getByRole('button', { name: 'Mark Safe' }).click();
    await page.getByText('OVERDUE: Final Wire Notice Invoice #88412').click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByText('Unrecognized Login Attempt From Unknown Device').click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();

    // 1st evaluated attempt without extracted domain IOC -> consumes 1 attempt, stays in room
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Attempts: 2 / 3 left')).toBeVisible();

    // Return to Message 01, extract lookalike SSO domain, and solve on attempt 2
    await page.getByText('Action Required: Corporate SSO Password Expiring in 2 Hours').first().click();
    await page.getByRole('button', { name: 'Extract Domain IOC' }).click();
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Room 01 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 02: Password Hashing ---
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Salted Vault Breach');
    await page.getByPlaceholder('Enter cracked shared password...').fill('password');
    await page.getByRole('button', { name: 'argon2id' }).click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByLabel('Memory Cost (m)').fill('64');
    await page.getByLabel('Iterations (t)').fill('3');
    await page.getByLabel('Parallelism (p)').fill('1');
    await page.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }).click();
    await expect(page.getByText('Room 02 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 03: Firewall ACL ---
    await page.getByRole('button', { name: 'Move rule up' }).nth(2).click();
    await page.getByRole('button', { name: 'Move rule up' }).nth(1).click();
    const allowBtns = page.getByRole('button', { name: 'ALLOW' });
    await allowBtns.nth(1).click();
    await allowBtns.nth(2).click();
    await page.getByRole('button', { name: 'Test Traffic Flow' }).click();
    await expect(page.getByText('Room 03 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 04: Packet Forensics ---
    const flagBtns = page.getByRole('button', { name: 'Flag Anomaly', exact: true });
    await flagBtns.nth(4).click();
    await flagBtns.nth(4).click();
    await page.getByLabel('Leaked Override Key').fill('GATE-7492');
    await page.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }).click();
    await expect(page.getByText('Room 04 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 05: SQL Injection ---
    await page.getByRole('button', { name: "' OR 1=1 --" }).click();
    await page.getByRole('button', { name: 'Execute Sandbox Query' }).click();
    await page.getByText('Parameterized Prepared Statement').click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByRole('button', { name: 'Deploy Patch & Unlock Door' }).click();
    await expect(page.getByText('Room 05 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 06: DNS & TLS Trust ---
    await page.getByRole('button', { name: 'Reject Rogue Certificate' }).nth(0).click();
    await page.getByRole('button', { name: 'Quarantine Poisoned DNS' }).nth(1).click();
    await page.getByRole('button', { name: /Pin & Trust Tunnel/ }).nth(2).click();
    await page.getByPlaceholder('e.g. 7c4a8d09...').fill('7c4a8d09');
    await page.getByRole('button', { name: 'Establish Trusted Tunnel' }).click();
    await expect(page.getByText('Room 06 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 07: Identity & JWT ---
    const revokeBtns = page.getByRole('button', { name: 'Revoke', exact: true });
    await revokeBtns.nth(1).click();
    await revokeBtns.nth(1).click();
    await page.getByRole('button', { name: /Strict RS256 \/ ES256 JWKS Allowlist/ }).click();
    await page.getByRole('button', { name: /FIDO2 \/ WebAuthn Hardware Keys/ }).click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByRole('button', { name: 'Apply Identity Lockdown' }).click();
    await expect(page.getByText('Room 07 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 08: Ransomware Containment ---
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: 'Isolate Host', exact: true }).first().click();
    }
    await page.getByRole('button', { name: 'vssadmin.exe' }).click();
    await page.getByRole('button', { name: /Preserve volatile memory/ }).click();
    await page.getByRole('button', { name: /Verify clean immutable Backup-NAS/ }).click();
    await page.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }).click();
    await expect(page.getByText('Room 08 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 09: Cloud SSRF & IAM ---
    await page.getByRole('button', { name: 'Permitted' }).click();
    await page.getByRole('button', { name: 'IMDSv2 (HttpTokens: required)' }).click();
    await page.getByRole('button', { name: 'Active' }).click();
    await page.getByRole('button', { name: '"*" (Admin Wildcard)' }).click();
    await page.getByRole('button', { name: '"*" (All Buckets)' }).click();
    await page.getByRole('button', { name: 'Deploy Cloud Hardening & Unlock' }).click();
    await expect(page.getByText('Room 09 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 10: Supply Chain APT ---
    await page.getByText('auth-helper-2.4.1.tgz').click();
    await page.getByRole('button', { name: '3. Runtime & DNS' }).click();
    await page.getByRole('button', { name: 'Load into Decoder' }).click();
    await page.getByRole('button', { name: 'Decode Base64' }).click();
    await expect(page.getByText(/exfil-vault\.badc2\.net/)).toBeVisible();
    await page.getByPlaceholder('e.g. 9f8e7d').fill('9f8e7d');
    await page.getByPlaceholder('Decoded domain...').fill('exfil-vault.badc2.net');
    await page.getByRole('button', { name: 'Inactive' }).click();
    await page.getByRole('button', { name: 'Pending' }).first().click();
    await page.getByRole('button', { name: 'Pending' }).first().click();
    await page.getByRole('button', { name: /Seal Core Vault & Escape/ }).click();
    await expect(page.getByText('Room 10 Solved')).toBeVisible();

    // Navigate to Campaign Leaderboard from Room 10 completion summary
    await page.getByRole('button', { name: 'Campaign Leaderboard' }).click();
    await expect(page.getByRole('heading', { name: 'Campaign Leaderboard' })).toBeVisible();

    // Check Performance Profile shows 10 / 10 completed, 10 solved, 90% first-attempt rate (9 of 10 on 1st try)
    await page.getByRole('button', { name: 'Performance Profile' }).last().click();
    const profile = page.getByRole('region', { name: 'Campaign Performance Profile' });
    await expect(profile.getByText('10 / 10')).toBeVisible();
    await expect(profile.getByText('90%')).toBeVisible();

    // Return to Campaign Rooms view & verify Replay Campaign Rooms CTA
    await page.getByRole('button', { name: 'Campaign Rooms (10)' }).click();
    await expect(scorecard.getByText('10 / 10')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Replay Campaign Rooms' })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
