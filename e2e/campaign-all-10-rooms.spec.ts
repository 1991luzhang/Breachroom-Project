import { expect, test } from './helpers/testFixtures';
import {
  buildCampaignServerSolutionMock,
  closeFloatingHints,
  completeEligibilityGate,
  installAiAssistantMock,
  installMockFirebaseAuth,
  openFloatingHints,
  revealNextFloatingHint,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

interface MockRoomRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  evaluatedAttempts: number;
  outcome: 'solved' | 'unsuccessful';
  firstAttemptSuccess: boolean;
  forfeited: boolean;
  completedAt: string;
  verified: boolean;
}

function createSignedInCampaignMockState() {
  const completedRooms: Record<number, MockRoomRecord> = {};
  const roomAttempts = new Map<number, number>();
  const roomHints = new Map<number, number>();
  const roomDrafts = new Map<number, Record<string, unknown>>();
  let forfeitDraftSaved = false;

  const buildProgress = () => ({
    uid: TEST_ACCOUNT_A.uid,
    callsign: 'CampaignTester',
    completedRooms: { ...completedRooms },
    unlockedAchievements: [],
    readIntelIds: [],
    leaderboardHidden: false,
    roomDrafts: Object.fromEntries(roomDrafts.entries()),
  });

  return {
    completedRooms,
    roomAttempts,
    roomHints,
    roomDrafts,
    getForfeitDraftSaved: () => forfeitDraftSaved,
    markForfeitDraftSaved: () => {
      forfeitDraftSaved = true;
    },
    buildProgress,
  };
}

async function installCampaignApiMocks(
  page: import('@playwright/test').Page,
  state: ReturnType<typeof createSignedInCampaignMockState>,
  options?: { exhaustOnAttempt3?: boolean }
) {
  await page.route('**/api/account/entitlements', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        authenticated: true,
        tier: 'free',
        status: 'active',
        unlimitedQuota: false,
        isDeveloper: false,
        dailyUsed: 0,
        dailyLimit: 5,
        monthlyUsed: 0,
        monthlyLimit: 30,
        allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
        currentPeriodEnd: null,
        canGenerateDynamic: true,
      }),
    });
  });

  await page.route('**/api/account/progress', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        progress: state.buildProgress(),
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
          allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
          currentPeriodEnd: null,
          canGenerateDynamic: true,
        },
        leaderboardRank: null,
        totalRankedPlayers: 0,
      }),
    });
  });

  await page.route('**/api/leaderboard', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        entries: [],
        userRank: null,
        userWithdrawn: false,
        totalRankedPlayers: 0,
      }),
    });
  });

  await page.route('**/api/campaign/rooms/*/session', async (route) => {
    const match = route.request().url().match(/\/rooms\/(\d+)\/session/);
    const roomId = match ? Number(match[1]) : 1;
    const finalized = state.completedRooms[roomId] ?? null;
    const used = state.roomAttempts.get(roomId) ?? 0;
    const hints = state.roomHints.get(roomId) ?? 0;
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        sessionId: `e2e-session-room-${roomId}`,
        hintsRevealed: hints,
        revealedHints: Array.from({ length: hints }, (_, i) => `Hint ${i + 1} for Room ${roomId}.`),
        mistakes: used,
        attemptsUsed: used,
        attemptsRemaining: Math.max(0, 3 - used),
        maxAttempts: 3,
        isReplay: Boolean(finalized),
        finalizedRecord: finalized,
        roomDrafts: state.roomDrafts.get(roomId) ?? null,
      }),
    });
  });

  await page.route('**/api/campaign/rooms/*/draft', async (route) => {
    const match = route.request().url().match(/\/rooms\/(\d+)\/draft/);
    const roomId = match ? Number(match[1]) : 1;
    const body = (route.request().postDataJSON() || {}) as Record<string, unknown>;
    state.roomDrafts.set(roomId, body);
    if (roomId === 2) {
      state.markForfeitDraftSaved();
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, roomDrafts: body }),
    });
  });

  await page.route('**/api/campaign/sessions/*/hints', async (route) => {
    const match = route.request().url().match(/room-(\d+)\/hints/);
    const roomId = match ? Number(match[1]) : 1;
    const next = Math.min(3, (state.roomHints.get(roomId) ?? 0) + 1);
    state.roomHints.set(roomId, next);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        hintsRevealed: next,
        revealedHints: Array.from({ length: next }, (_, i) => `Hint ${i + 1} guidance for Room ${roomId}.`),
      }),
    });
  });

  await page.route('**/api/campaign/rooms/*/forfeit', async (route) => {
    const match = route.request().url().match(/\/rooms\/(\d+)\/forfeit/);
    const roomId = match ? Number(match[1]) : 2;
    const hints = state.roomHints.get(roomId) ?? 0;
    state.completedRooms[roomId] = {
      roomId,
      bestScore: 0,
      bestTimeSeconds: 30,
      hintsUsed: hints,
      attempts: state.roomAttempts.get(roomId) ?? 0,
      evaluatedAttempts: state.roomAttempts.get(roomId) ?? 0,
      outcome: 'unsuccessful',
      firstAttemptSuccess: false,
      forfeited: true,
      completedAt: new Date().toISOString(),
      verified: true,
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        progress: state.buildProgress(),
        roomScore: 0,
        hintsUsed: hints,
        evaluatedAttempts: state.roomAttempts.get(roomId) ?? 0,
        outcome: 'unsuccessful',
        forfeited: true,
        alreadyFinalized: false,
        leaderboardRank: null,
        solutionAnalysis: buildCampaignServerSolutionMock(roomId),
      }),
    });
  });

  await page.route('**/api/campaign/rooms/*/complete', async (route) => {
    const match = route.request().url().match(/\/rooms\/(\d+)\/complete/);
    const roomId = match ? Number(match[1]) : 1;
    const existing = state.completedRooms[roomId];
    const used = (state.roomAttempts.get(roomId) ?? 0) + 1;
    const hints = state.roomHints.get(roomId) ?? 0;

    if (options?.exhaustOnAttempt3 && roomId === 1 && !existing) {
      state.roomAttempts.set(roomId, used);
      if (used < 3) {
        await route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Verification failed. Review the evidence and try again.',
            errorCode: 'incorrect_solution',
            mistakes: used,
            attemptsUsed: used,
            attemptsRemaining: 3 - used,
            finalized: false,
          }),
        });
        return;
      }
      state.completedRooms[roomId] = {
        roomId,
        bestScore: 0,
        bestTimeSeconds: 60,
        hintsUsed: hints,
        attempts: 3,
        evaluatedAttempts: 3,
        outcome: 'unsuccessful',
        firstAttemptSuccess: false,
        forfeited: false,
        completedAt: new Date().toISOString(),
        verified: true,
      };
      await route.fulfill({
        status: 422,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Maximum attempts reached. Room finalized as unsuccessful.',
          errorCode: 'max_attempts_reached',
          mistakes: 3,
          attemptsUsed: 3,
          attemptsRemaining: 0,
          finalized: true,
          progress: state.buildProgress(),
          solutionAnalysis: buildCampaignServerSolutionMock(roomId),
        }),
      });
      return;
    }

    if (existing) {
      // Replay does NOT alter official results!
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          progress: state.buildProgress(),
          roomScore: existing.bestScore,
          pointsAwarded: 0,
          isReplay: true,
          outcome: 'solved',
          evaluatedAttempts: used,
          firstAttemptSuccess: false,
          elapsedSeconds: 20,
          hintsUsed: hints,
          mistakes: 0,
          newlyUnlocked: [],
          leaderboardRank: null,
          solutionAnalysis: buildCampaignServerSolutionMock(roomId),
        }),
      });
      return;
    }

    state.roomAttempts.set(roomId, used);
    const score = Math.max(500, 1000 - hints * 75);
    state.completedRooms[roomId] = {
      roomId,
      bestScore: score,
      bestTimeSeconds: 40,
      hintsUsed: hints,
      attempts: used,
      evaluatedAttempts: used,
      outcome: 'solved',
      firstAttemptSuccess: used === 1,
      forfeited: false,
      completedAt: new Date().toISOString(),
      verified: true,
    };
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        progress: state.buildProgress(),
        roomScore: score,
        pointsAwarded: score,
        isReplay: false,
        outcome: 'solved',
        evaluatedAttempts: used,
        firstAttemptSuccess: used === 1,
        elapsedSeconds: 40,
        hintsUsed: hints,
        mistakes: 0,
        newlyUnlocked: [],
        leaderboardRank: null,
        solutionAnalysis: buildCampaignServerSolutionMock(roomId),
      }),
    });
  });

  await page.route('**/api/campaign/rooms/*/solution', async (route) => {
    const match = route.request().url().match(/\/rooms\/(\d+)\/solution/);
    const roomId = match ? Number(match[1]) : 1;
    if (!state.completedRooms[roomId]) {
      await route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Not unlocked.' }) });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        roomId,
        solutionAnalysis: buildCampaignServerSolutionMock(roomId),
      }),
    });
  });
}

test.describe('Signed-In Campaign Mode: All 10 Rooms, 3-Attempt Cap, View Solution Draft Save, Replay, Resume & Mocked AI Assistant', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.clear();
    });
  });

  test('verifies Room 01 floating hints, mocked AI Assistant (stream, error, incomplete), 3-attempt cap, evidence visibility, replay immutability, and Room 02 View Solution draft auto-save', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });
    const state = createSignedInCampaignMockState();
    await installCampaignApiMocks(page, state, { exhaustOnAttempt3: true });
    await installAiAssistantMock(page, { mode: 'stream' });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();

    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign up to unlock' })).toHaveCount(0);

    // Launch Room 01
    await page.getByRole('button', { name: 'Start Campaign (Room 01)' }).click();
    await expect(page.getByRole('heading', { name: 'The Poisoned Inbox' })).toBeVisible();
    await expect(page.getByText('Attempts: 3 / 3 left')).toBeVisible();

    // Briefing region is rendered inline and visible
    await expect(page.getByRole('region', { name: 'Incident Briefing' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Investigation Objective' })).toBeVisible();

    // Global mute toggle lives in header (not inside Room actions menu)
    const globalSoundToggle = page.getByTestId('global-sound-toggle');
    const prevMute = await globalSoundToggle.getAttribute('aria-label');
    await globalSoundToggle.click();
    await expect(globalSoundToggle).not.toHaveAttribute('aria-label', prevMute || '');
    await globalSoundToggle.click();

    await page.getByRole('button', { name: 'Room actions' }).click();
    await expect(page.getByRole('menuitem', { name: /Mute audio|Unmute audio/i })).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Progressive floating hints (0..3)
    for (const n of [1, 2, 3]) {
      const panel = await revealNextFloatingHint(page);
      await expect(panel.getByText(new RegExp(`Hint ${n} guidance`, 'i'))).toBeVisible();
    }
    await expect(page.locator('[data-hint-panel="true"]').getByText(/All 3 hints revealed/i)).toBeVisible();
    await closeFloatingHints(page);

    // Mocked AI Assistant streaming + Copy + New Chat + Fullscreen on desktop
    await page.locator('[data-ask-gemini-trigger="primary"]').click();
    const tutorDialog = page.getByRole('dialog', { name: 'AI Assistant' });
    await expect(tutorDialog).toBeVisible();
    await expect(tutorDialog.getByText(/Context Active ·/i)).toBeVisible();

    if (!isMobile) {
      await tutorDialog.getByRole('button', { name: 'Open AI Assistant fullscreen' }).click();
      await tutorDialog.getByRole('button', { name: 'Exit AI Assistant fullscreen' }).click();
    }

    await tutorDialog.getByLabel('Message AI Assistant').fill('What is SPF?');
    await tutorDialog.getByRole('button', { name: 'Send message to AI Assistant' }).click();
    await expect(tutorDialog.getByText(/Sender Policy Framework/i)).toBeVisible({ timeout: 10_000 });
    await tutorDialog.getByRole('button', { name: 'Copy AI Assistant response' }).click();
    await tutorDialog.getByRole('button', { name: 'New Chat' }).click();
    await expect(tutorDialog.getByText('Suggested Questions')).toBeVisible();
    await tutorDialog.getByRole('button', { name: 'Close AI Assistant' }).click();

    // Test AI Assistant incomplete stream error recovery
    await page.unroute('**/api/tutor/chat');
    await installAiAssistantMock(page, { mode: 'incomplete' });
    await page.locator('[data-ask-gemini-trigger="primary"]').click();
    await tutorDialog.getByLabel('Message AI Assistant').fill('Trigger partial stream');
    await tutorDialog.getByRole('button', { name: 'Send message to AI Assistant' }).click();
    await expect(tutorDialog.getByText(/interrupted|try again/i).first()).toBeVisible({ timeout: 10_000 });
    await tutorDialog.getByRole('button', { name: 'Close AI Assistant' }).click();

    // Incomplete guard does NOT consume an attempt
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Classify all 4 emails as Safe or Phishing before locking the inbox.')).toBeVisible();
    await expect(page.getByText('Attempts: 3 / 3 left')).toBeVisible();

    // Classify all 4 emails and burn 3 attempts -> finalized unsuccessful (0 pts)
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
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible();
    // Evidence & workspace remain visible after completion
    await expect(page.getByTestId('campaign-puzzle-workspace')).toBeVisible();

    // Replay Room does NOT alter official 0-pt result
    await page.getByRole('button', { name: /Replay (Challenge|Room)/i }).first().click();
    await expect(page.getByText(/Educational Replay|Practice Replay/i).first()).toBeVisible();
    await page.getByRole('button', { name: 'Back to Campaign' }).click();
    await expect(scorecard.getByText('1 / 10')).toBeVisible();

    // Room 02: type answer, click View Solution -> auto-saves draft before forfeiting, unlocks Room 03
    await page.getByRole('button', { name: 'Continue Campaign (Room 02)' }).click();
    await expect(page.getByRole('heading', { name: /Salted Vault Breach/i })).toBeVisible();
    await page.getByPlaceholder('Enter cracked shared password...').fill('draft-before-forfeit');
    await page.getByTestId('campaign-view-solution-btn').click();
    await page.getByRole('button', { name: 'Confirm & Reveal Solution (0 pts)' }).click();
    await expect(page.getByText('Room 02 Finalized · Solution Revealed')).toBeVisible();
    expect(state.getForfeitDraftSaved()).toBe(true);

    // Next Room unlocks Room 03
    await page.getByRole('button', { name: 'Next Room' }).click();
    await expect(page.getByRole('heading', { name: /Perimeter Gatekeeper/i })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });

  test('completes all 10 Campaign rooms sequentially (Rooms 01-10) as signed-in user and verifies scorecard and Replay CTA', async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });
    const state = createSignedInCampaignMockState();
    await installCampaignApiMocks(page, state);

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Enter Campaign' }).click();

    const scorecard = page.getByRole('region', { name: 'Campaign Mode Scorecard' });
    await expect(scorecard.getByText('0 / 10')).toBeVisible();

    // ROOM 01
    await page.getByRole('button', { name: 'Enter Room' }).first().click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByRole('button', { name: 'Extract Domain IOC' }).click();
    await page.getByText('Q4 Direct Deposit Statement Available').click();
    await page.getByRole('button', { name: 'Mark Safe' }).click();
    await page.getByText('OVERDUE: Final Wire Notice Invoice #88412').click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByText('Unrecognized Login Attempt From Unknown Device').click();
    await page.getByRole('button', { name: 'Flag Phishing' }).click();
    await page.getByRole('button', { name: 'Verify & Unlock Door' }).click();
    await expect(page.getByText('Room 01 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 02
    await page.getByPlaceholder('Enter cracked shared password...').fill('password');
    await page.getByRole('button', { name: 'argon2id' }).click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByLabel('Memory Cost (m)').fill('64');
    await page.getByLabel('Iterations (t)').fill('3');
    await page.getByLabel('Parallelism (p)').fill('1');
    await page.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }).click();
    await expect(page.getByText('Room 02 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 03
    await page.getByRole('button', { name: 'Move rule up' }).nth(2).click();
    await page.getByRole('button', { name: 'Move rule up' }).nth(1).click();
    const allowBtns = page.getByRole('button', { name: 'ALLOW' });
    await allowBtns.nth(1).click();
    await allowBtns.nth(2).click();
    await page.getByRole('button', { name: 'Test Traffic Flow' }).click();
    await expect(page.getByText('Room 03 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 04
    const flagBtns = page.getByRole('button', { name: 'Flag Anomaly', exact: true });
    await flagBtns.nth(4).click();
    await flagBtns.nth(4).click();
    await page.getByLabel('Leaked Override Key').fill('GATE-7492');
    await page.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }).click();
    await expect(page.getByText('Room 04 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 05
    await page.getByLabel(/Login Form Input:/i).fill("' OR 1=1 --");
    await page.getByRole('button', { name: 'Execute Sandbox Query' }).click();
    await page.getByText('Implementation C').click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByRole('button', { name: 'Deploy Patch & Unlock Door' }).click();
    await expect(page.getByText('Room 05 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 06
    await page.getByRole('button', { name: 'Reject Rogue Certificate' }).nth(0).click();
    await page.getByRole('button', { name: 'Quarantine Poisoned DNS' }).nth(1).click();
    await page.getByRole('button', { name: /Pin & Trust Tunnel/ }).nth(2).click();
    await page.getByPlaceholder('e.g. a1b2c3d4...').fill('7c4a8d09');
    await page.getByRole('button', { name: 'Establish Trusted Tunnel' }).click();
    await expect(page.getByText('Room 06 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 07
    const revokeBtns = page.getByRole('button', { name: 'Revoke', exact: true });
    await revokeBtns.nth(1).click();
    await revokeBtns.nth(1).click();
    await page.getByRole('button', { name: /Strict RS256 JWKS Allowlist/ }).click();
    await page.getByRole('button', { name: /FIDO2 \/ WebAuthn Hardware Keys/ }).click();
    await page.getByRole('button', { name: 'Disabled' }).click();
    await page.getByRole('button', { name: 'Apply Identity Lockdown' }).click();
    await expect(page.getByText('Room 07 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 08
    for (let i = 0; i < 4; i++) {
      await page.getByRole('button', { name: 'Isolate Host', exact: true }).first().click();
    }
    await page.getByRole('button', { name: 'vssadmin.exe' }).click();
    await page.getByRole('button', { name: /preserve volatile memory\/logs/i }).click();
    await page.getByRole('button', { name: /Verify clean immutable snapshots/i }).click();
    await page.getByRole('button', { name: 'Execute Network Containment (4 hosts)' }).click();
    await expect(page.getByText('Room 08 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 09
    await page.getByRole('button', { name: 'Permitted' }).click();
    await page.getByRole('button', { name: 'IMDSv2 (HttpTokens: required)' }).click();
    await page.getByRole('button', { name: 'Active' }).click();
    await page.getByRole('button', { name: '"*" (Admin Wildcard)' }).click();
    await page.getByRole('button', { name: '"*" (All Buckets)' }).click();
    await page.getByRole('button', { name: 'Deploy Cloud Hardening & Unlock' }).click();
    await expect(page.getByText('Room 09 Solved')).toBeVisible();
    await page.getByRole('button', { name: 'Next Room' }).click();

    // ROOM 10
    await page.getByText('auth-helper-2.4.1.tgz').click();
    await page.getByRole('button', { name: '3. Runtime & DNS' }).click();
    await page.getByRole('button', { name: 'Load into Decoder' }).click();
    await page.getByRole('button', { name: 'Decode Base64' }).click();
    await expect(page.getByText(/exfil-vault\.badc2\.net/)).toBeVisible();
    await page.getByPlaceholder('e.g. 3a7c9e').fill('9f8e7d');
    await page.getByPlaceholder('Decoded domain...').fill('exfil-vault.badc2.net');
    await page.getByRole('button', { name: 'Inactive' }).click();
    await page.getByRole('button', { name: 'Pending' }).first().click();
    await page.getByRole('button', { name: 'Pending' }).first().click();
    await page.getByRole('button', { name: /Seal Core Vault & Escape/ }).click();
    await expect(page.getByText('Room 10 Solved')).toBeVisible();

    await page.getByRole('button', { name: 'Campaign Leaderboard' }).click();
    await expect(page.getByRole('heading', { name: 'Campaign Leaderboard' })).toBeVisible();

    await page.getByRole('button', { name: 'Campaign Rooms (10)' }).click();
    await expect(scorecard.getByText('10 / 10')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Replay Campaign Rooms' })).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
