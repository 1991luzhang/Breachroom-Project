import { expect, test } from '@playwright/test';

test.describe('Campaign Mode — All 10 Original Rooms, Hints, Scoring, Modes & Navigation', () => {
  test.beforeEach(async ({ page }) => {
    // Isolate browser storage so each run begins cleanly
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('completes all 10 original rooms sequentially, verifies incorrect feedback, hints, Threat Brief, scorecards, Leaderboard, and Reset Run', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByText('Choose your training mode.')).toBeVisible();
    await page.getByRole('button', { name: 'Enter Campaign Mode' }).click();

    // Verify initial Campaign Mode scorecard & Learning Mode default
    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();
    await expect(scorecard.getByText('0%')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Learning Mode' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );

    // Verify Room 02 is initially locked
    await expect(page.getByRole('button', { name: 'Clear Previous' }).first()).toBeDisabled();

    // Switch to Timed Mode briefly to verify timer appears inside a room, then back to Learning Mode
    await page.getByRole('button', { name: 'Timed Mode' }).click();
    await page.getByRole('button', { name: 'Enter Room' }).first().click();
    await expect(page.getByLabel('Room elapsed timer')).toBeVisible();
    await page.getByRole('button', { name: 'Back to Campaign' }).click();
    await page.getByRole('button', { name: 'Learning Mode' }).click();

    // --- ROOM 01: Phishing ---
    await page.getByRole('button', { name: 'Enter Room' }).first().click();
    await expect(page.getByLabel('Room elapsed timer')).toHaveCount(0);

    // Test Threat Brief and progressive hints
    await page.getByRole('button', { name: 'Threat Brief' }).click();
    await expect(page.getByText('Real-World Indicators (IOCs)')).toBeVisible();
    await page.getByRole('button', { name: 'Reveal Hint (0/3)' }).click();
    await expect(page.getByText('Beginner Hints (1 of 3 unlocked)')).toBeVisible();

    // Submit incomplete/wrong state first -> verify stays inside Room 01 with error feedback
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText(/Room 01 Escaped/)).toHaveCount(0);

    // Solve Room 01 cleanly
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByRole('button', { name: 'Extract Domain IOC' }).click();
    await page.getByText('Q4 Direct Deposit Statement Available').click();
    await page.getByRole('button', { name: 'Mark Safe' }).click();
    await page.getByText('OVERDUE: Final Wire Notice Invoice #88412').click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByText('Unrecognized Login Attempt From Unknown Device').click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Room 01 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 02: Password Hashing (Argon2id independent parameters) ---
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Salted Vault Breach');
    await page.getByPlaceholder('Enter cracked shared password...').fill('password');
    await page.getByRole('button', { name: 'argon2id' }).click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByLabel('Memory Cost (m)').fill('64');
    await page.getByLabel('Iterations (t)').fill('3');
    await page.getByLabel('Parallelism (p)').fill('1');
    await page.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }).click();
    await expect(page.getByText('Room 02 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 03: Firewall ACL ---
    await page.getByRole('button', { name: 'Move rule up' }).nth(2).click();
    await page.getByRole('button', { name: 'Move rule up' }).nth(1).click();
    const allowBtns = page.getByRole('button', { name: 'ALLOW' });
    await allowBtns.nth(1).click();
    await allowBtns.nth(2).click();
    await page.getByRole('button', { name: 'Test Traffic Flow' }).click();
    await expect(page.getByText('Room 03 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 04: Packet Forensics ---
    const flagBtns = page.getByRole('button', { name: 'Flag Anomaly', exact: true });
    await flagBtns.nth(4).click();
    await flagBtns.nth(4).click(); // After frame #5 becomes Flagged, frame #6 shifts to nth(4)
    await page.getByLabel('Leaked Override Key').fill('GATE-7492');
    await page.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }).click();
    await expect(page.getByText('Room 04 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 05: SQL Injection ---
    await page.getByRole('button', { name: "' OR 1=1 --" }).click();
    await page.getByRole('button', { name: 'Execute Sandbox Query' }).click();
    await page.getByText('Parameterized Prepared Statement').click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByRole('button', { name: 'Deploy Patch & Unlock Door' }).click();
    await expect(page.getByText('Room 05 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 06: DNS & TLS Trust ---
    await page.getByRole('button', { name: 'Reject Rogue Certificate' }).nth(0).click();
    await page.getByRole('button', { name: 'Quarantine Poisoned DNS' }).nth(1).click();
    await page.getByRole('button', { name: /Pin & Trust Tunnel/ }).nth(2).click();
    await page.getByPlaceholder('e.g. 7c4a8d09...').fill('7c4a8d09');
    await page.getByRole('button', { name: 'Establish Trusted Tunnel' }).click();
    await expect(page.getByText('Room 06 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 07: Identity & JWT ---
    const revokeBtns = page.getByRole('button', { name: 'Revoke', exact: true });
    await revokeBtns.nth(1).click();
    await revokeBtns.nth(1).click(); // sess-2 becomes Revoked, sess-3 shifts to index 1
    await page.getByRole('button', { name: /Strict RS256 \/ ES256 JWKS Allowlist/ }).click();
    await page.getByRole('button', { name: /FIDO2 \/ WebAuthn Hardware Keys/ }).click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByRole('button', { name: 'Apply Identity Lockdown' }).click();
    await expect(page.getByText('Room 07 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 08: Ransomware Containment ---
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: 'Isolate Host', exact: true }).first().click();
    }
    await page.getByRole('button', { name: 'vssadmin.exe' }).click();
    await page.getByRole('button', { name: /Preserve volatile memory/ }).click();
    await page.getByRole('button', { name: /Verify clean immutable Backup-NAS/ }).click();
    await page.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }).click();
    await expect(page.getByText('Room 08 Escaped')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // --- ROOM 09: Cloud SSRF & IAM ---
    await page.getByRole('button', { name: 'Permitted' }).click();
    await page.getByRole('button', { name: 'IMDSv2 (HttpTokens: required)' }).click();
    await page.getByRole('button', { name: 'Active' }).click();
    await page.getByRole('button', { name: '"*" (Admin Wildcard)' }).click();
    await page.getByRole('button', { name: '"*" (All Buckets)' }).click();
    await page.getByRole('button', { name: 'Deploy Cloud Hardening & Unlock' }).click();
    await expect(page.getByText('Room 09 Escaped')).toBeVisible();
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
    await expect(page.getByText('Room 10 Escaped')).toBeVisible();

    // Verify Leaderboard navigation from Room 10 completion panel
    await page.getByRole('button', { name: 'Campaign Leaderboard' }).click();
    await expect(page.getByRole('heading', { name: /Leaderboard/i })).toBeVisible();

    // Return to Escape Rooms view & verify 10 / 10 scorecard and 100% completion
    await page.getByRole('button', { name: 'Escape Rooms (10)' }).click();
    await expect(scorecard.getByText('10 / 10')).toBeVisible();
    await expect(scorecard.getByText('100%')).toBeVisible();

    // Verify Reset Run clears progress cleanly back to 0 / 10
    await page.getByRole('button', { name: 'Reset Run' }).click();
    await expect(scorecard.getByText('0 / 10')).toBeVisible();
    await expect(scorecard.getByText('0%')).toBeVisible();

    // Verify Practice Mode unlocks Room 10 immediately
    await page.getByRole('button', { name: 'Unlock All (Practice)' }).click();
    await expect(page.getByRole('button', { name: 'Practice Mode: All Open' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Clear Previous' })).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });
});
