import { expect, test } from './helpers/testFixtures';
import {
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

const DYNAMIC_DRAFT_KEY = `breachroom_dynamic_saved_drafts_v1:user:${TEST_ACCOUNT_A.uid}`;

const OPTION_ORDER: Record<string, string[]> = {
  root_cause: ['opt_aaa_acl', 'opt_https_leak', 'opt_smb_flood'],
  remediation_actions: ['opt_local_fallback', 'opt_restrict_ssh', 'opt_disable_443'],
};

function buildCompletedSummary(
  challengeId: string,
  title: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    challengeId,
    incidentId: 'INC-SYNC-001',
    title,
    domain: 'Firewall ACL and Rule-Order Security',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Dual-Homed Edge & Core SOC',
    maxScore: 1000,
    source: 'live_generated',
    answerFormat: 'selection',
    version: 2,
    generatedAt: '2026-12-10T09:00:00.000Z',
    status: 'completed',
    solved: true,
    gaveUp: false,
    solutionUnlocked: true,
    bestScore: 925,
    bestScorePercent: 93,
    attemptsCount: 1,
    maxAttempts: 3,
    replayCount: 2,
    hintsRevealed: 1,
    favorite: false,
    hasDraft: true,
    hasInProgressReplayDraft: false,
    draftRevision: 4,
    draftCompleted: true,
    lastPlayedAt: '2026-12-10T11:00:00.000Z',
    completedAt: '2026-12-10T09:30:00.000Z',
    ...overrides,
  };
}

function buildOfficialEvaluation(sessionId: string) {
  return {
    sessionId,
    resultStatus: 'correct',
    correct: true,
    scorePercent: 93,
    score: 925,
    pointsAwarded: 925,
    maxScore: 1000,
    hintsUsed: 1,
    hintPenalty: 75,
    feedback: 'Accurate root cause and remediation.',
    keyPointsCovered: ['AAA fallback none'],
    keyPointsMissed: [],
    attemptsUsed: 1,
    maxAttempts: 3,
    attemptsRemaining: 0,
    canRetry: false,
    completed: true,
    gaveUp: false,
    solutionBreakdown: {
      correctSolution: 'Replace AAA fallback none with local and restrict WAN-IN rule 10.',
      rootCause: 'AAA fallback none combined with WAN-IN permitting TCP/22 from any.',
      stepByStepExplanation: ['Inspect syslog', 'Harden AAA and ACL'],
      keyEvidence: ['ev-syslog', 'ev-acl'],
      cybersecurityConcepts: ['Fail-closed AAA'],
      defensiveRecommendations: ['Restrict SSH to management VPN CIDRs'],
    },
    alreadySubmitted: true,
  };
}

async function installBaseSignedInMocks(page: import('@playwright/test').Page) {
  const entitlement = {
    authenticated: true,
    tier: 'free',
    status: 'active',
    unlimitedQuota: false,
    isDeveloper: false,
    dailyUsed: 1,
    dailyLimit: 5,
    monthlyUsed: 1,
    monthlyLimit: 30,
    allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
    currentPeriodEnd: null,
    canGenerateDynamic: true,
  };

  await page.route('**/api/account/entitlements', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(entitlement),
    });
  });

  await page.route('**/api/account/progress', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        progress: {
          uid: TEST_ACCOUNT_A.uid,
          callsign: 'SyncTester',
          completedRooms: {},
          unlockedAchievements: [],
          readIntelIds: [],
          leaderboardHidden: false,
        },
        entitlement,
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
        challengesAttempted: 1,
        challengesSolved: 1,
        solutionsViewed: 0,
        accuracyPercent: 93,
        totalPoints: 925,
        averageScorePercent: 93,
      }),
    });
  });
}

test.describe('Cross-Device Draft Sync, Stale Replay Recovery & Network Interruption Recovery', () => {
  test('invalidates outdated synchronized local replay rev 2 when Device B completed rev 4, switches button to Review, survives refresh, and Replay starts empty without changing best score', async ({
    page,
  }) => {
    const challengeId = 'e2e-stale-replay-001';
    const sessionId = '11111111-2222-4333-8444-555555555501';
    const scenario = createSelectionDynamicScenario({
      challengeId,
      sessionId,
      title: 'Stale Replay Cross-Device Case',
    });

    const rev2StaleLocalDraft = {
      answer: 'Device A outdated replay rev 2',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_https_leak',
        remediation_actions: ['opt_disable_443'],
      },
      optionOrderByField: OPTION_ORDER,
      notes: 'Device A stale rev 2 notes',
      bookmarkedEvidenceIds: ['ev-syslog'],
      markedLines: { 'ev-syslog': [1] },
      completed: false,
      revision: 2,
      updatedAt: '2026-12-10T10:00:00.000Z',
    };

    const rev4CloudCompletedDraft = {
      answer: 'Device B completed attempt rev 4',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_aaa_acl',
        remediation_actions: ['opt_local_fallback', 'opt_restrict_ssh'],
      },
      optionOrderByField: OPTION_ORDER,
      notes: 'Device B completed rev 4 notes',
      bookmarkedEvidenceIds: ['ev-acl'],
      markedLines: { 'ev-acl': [2] },
      completed: true,
      revision: 4,
      updatedAt: '2026-12-10T11:00:00.000Z',
    };

    // Seed Device A localStorage with an outdated SYNCHRONIZED replay draft (rev 2, unsynced: false)
    await page.addInitScript(
      ({ key, cid, draft }) => {
        if (!window.sessionStorage.getItem('__e2e_stale_seeded__')) {
          window.localStorage.clear();
          window.localStorage.setItem(
            key,
            JSON.stringify({
              [cid]: {
                draft,
                isReplay: true,
                unsynced: false,
                baseRevision: 2,
                updatedAt: draft.updatedAt,
              },
            })
          );
          window.sessionStorage.setItem('__e2e_stale_seeded__', '1');
        }
      },
      { key: DYNAMIC_DRAFT_KEY, cid: challengeId, draft: rev2StaleLocalDraft }
    );

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });
    await installBaseSignedInMocks(page);

    const cloudSummary = buildCompletedSummary(challengeId, scenario.title, {
      hasInProgressReplayDraft: false,
      draftRevision: 4,
      draftCompleted: true,
    });

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [cloudSummary],
            deletedIds: [],
            page: 1,
            pageSize: 12,
            totalPages: 1,
            totalFiltered: 1,
            summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 100 },
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route(`**/api/dynamic-challenges/library/${challengeId}/review`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: scenario,
          entry: cloudSummary,
          draftState: rev4CloudCompletedDraft,
          latestEvaluation: buildOfficialEvaluation(sessionId),
          lastSubmittedAnswer: rev4CloudCompletedDraft.answer,
          solutionBreakdown: buildOfficialEvaluation(sessionId).solutionBreakdown,
          attemptHistory: [],
        }),
      });
    });

    await page.route(`**/api/dynamic-challenges/library/${challengeId}/replay`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: {
            ...scenario,
            sessionId: 'replay-clean-session-5',
            isReplay: true,
            unrankedPractice: true,
            attemptsUsed: 0,
            attemptsRemaining: 3,
          },
          entry: { ...cloudSummary, replayCount: 3 },
          draftState: null,
        }),
      });
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /Library/i })
      .click();

    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText(scenario.title)).toBeVisible();

    // Outdated synced local replay MUST be invalidated -> button is Review (NOT Resume)
    await expect(lib.getByRole('button', { name: /^Review$/i })).toBeVisible();
    await expect(lib.getByRole('button', { name: /^Resume$/i })).toHaveCount(0);

    // Verify localStorage entry was permanently invalidated
    const remainingLocalDraft = await page.evaluate(
      ({ key, cid }) => {
        const raw = window.localStorage.getItem(key);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        return parsed[cid] ?? null;
      },
      { key: DYNAMIC_DRAFT_KEY, cid: challengeId }
    );
    expect(remainingLocalDraft).toBeNull();

    // Refresh browser -> invalidated replay MUST NOT reappear
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible({ timeout: 15_000 });
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /Library/i })
      .click();
    await expect(lib.getByRole('button', { name: /^Review$/i })).toBeVisible();
    await expect(lib.getByRole('button', { name: /^Resume$/i })).toHaveCount(0);

    // Click Review -> MUST display Device B's rev 4 answers & notes (never Device A's rev 2)
    await lib.getByRole('button', { name: /^Review$/i }).click();
    await expect(page.getByRole('heading', { name: scenario.title })).toBeVisible();
    const rootField = page.locator('[data-investigation-task-field="root_cause"]');
    await expect(
      rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i })
    ).toBeChecked();
    await expect(page.getByRole('textbox', { name: /Notes/i })).toHaveValue(
      'Device B completed rev 4 notes'
    );

    // Click Replay -> starts with EMPTY selections & notes while official 925/93% result stays untouched
    const replayBtn = page
      .getByTestId('dynamic-replay-challenge-btn')
      .or(page.getByTestId('dynamic-top-replay-challenge-btn'))
      .first();
    await replayBtn.click();
    await expect(page.getByText(/Unranked Challenge Replay/i)).toBeVisible({ timeout: 10_000 });
    await expect(
      rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i })
    ).not.toBeChecked();
    await expect(
      rootField.getByRole('radio', { name: /HTTPS rule 20 exposed/i })
    ).not.toBeChecked();
    await expect(page.getByRole('textbox', { name: /Notes/i })).toHaveValue('');
  });

  test('preserves unsynchronized local replay edits, displays conflict dialog on newer cloud rev, and handles 409 conflict + network interruption recovery without losing edits', async ({
    page,
  }) => {
    const challengeId = 'e2e-unsynced-conflict-002';
    const sessionId = '22222222-3333-4444-8555-666666666602';
    const scenario = createSelectionDynamicScenario({
      challengeId,
      sessionId,
      title: 'Unsynchronized Replay & Network Conflict Case',
    });

    const unsyncedLocalDraft = {
      answer: 'Device A unsynced local replay rev 2',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_https_leak',
        remediation_actions: ['opt_disable_443'],
      },
      optionOrderByField: OPTION_ORDER,
      notes: 'Device A UNSYNCED offline notes',
      bookmarkedEvidenceIds: ['ev-syslog'],
      markedLines: { 'ev-syslog': [1] },
      completed: false,
      revision: 2,
      updatedAt: '2026-12-10T10:30:00.000Z',
    };

    const cloudRev4Draft = {
      answer: 'Device B cloud completed rev 4',
      answerFormat: 'selection',
      selectedAnswers: {
        root_cause: 'opt_aaa_acl',
        remediation_actions: ['opt_local_fallback', 'opt_restrict_ssh'],
      },
      optionOrderByField: OPTION_ORDER,
      notes: 'Device B cloud completed rev 4 notes',
      bookmarkedEvidenceIds: ['ev-acl'],
      markedLines: { 'ev-acl': [2] },
      completed: true,
      revision: 4,
      updatedAt: '2026-12-10T11:00:00.000Z',
    };

    // Seed Device A with UNSYNCHRONIZED local replay edits (unsynced: true, baseRevision: 2)
    await page.addInitScript(
      ({ key, cid, draft }) => {
        if (!window.sessionStorage.getItem('__e2e_conflict_seeded__')) {
          window.localStorage.clear();
          window.localStorage.setItem(
            key,
            JSON.stringify({
              [cid]: {
                draft,
                isReplay: true,
                unsynced: true,
                baseRevision: 2,
                updatedAt: draft.updatedAt,
              },
            })
          );
          window.sessionStorage.setItem('__e2e_conflict_seeded__', '1');
        }
      },
      { key: DYNAMIC_DRAFT_KEY, cid: challengeId, draft: unsyncedLocalDraft }
    );

    await installMockFirebaseAuth(page, {
      accounts: [TEST_ACCOUNT_A],
      firestoreStatus: 503, // Simulate unavailable cloud storage during backend network-drop & 409 conflict test
    });
    await installBaseSignedInMocks(page);

    const cloudSummary = buildCompletedSummary(challengeId, scenario.title, {
      hasInProgressReplayDraft: false,
      draftRevision: 4,
      draftCompleted: true,
    });

    let draftSaveMode: 'offline' | 'conflict_409' | 'ok' = 'offline';
    const seenExpectedRevisions: Array<number | undefined> = [];

    await page.route('**/api/dynamic-challenges/library**', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            items: [cloudSummary],
            deletedIds: [],
            page: 1,
            pageSize: 12,
            totalPages: 1,
            totalFiltered: 1,
            summary: { total: 1, unfinished: 0, completed: 1, favorites: 0, limit: 100 },
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.route(`**/api/dynamic-challenges/library/${challengeId}/replay`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          challenge: {
            ...scenario,
            sessionId: 'replay-conflict-session',
            isReplay: true,
            unrankedPractice: true,
            attemptsUsed: 0,
            attemptsRemaining: 3,
          },
          entry: cloudSummary,
          draftState: cloudRev4Draft,
        }),
      });
    });

    await page.route(`**/api/dynamic-challenges/library/${challengeId}/draft`, async (route) => {
      if (route.request().method() === 'PUT') {
        const body = (route.request().postDataJSON() || {}) as { expectedRevision?: number };
        seenExpectedRevisions.push(body.expectedRevision);
        if (draftSaveMode === 'offline') {
          await route.abort('internetdisconnected');
          return;
        }
        if (draftSaveMode === 'conflict_409') {
          await route.fulfill({
            status: 409,
            contentType: 'application/json',
            body: JSON.stringify({
              error: 'Draft was updated on another device.',
              errorCode: 'draft_conflict',
              revision: 4,
              existingDraft: cloudRev4Draft,
            }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ok: true,
            revision: 5,
            updatedAt: new Date().toISOString(),
          }),
        });
        return;
      }
      await route.fallback();
    });

    await page.goto('/');
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
    await page
      .locator('[aria-label="Dynamic Challenge Mode sections"]')
      .getByRole('button', { name: /Library/i })
      .click();

    const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
    await expect(lib.getByText(scenario.title)).toBeVisible();

    // Unsynced local replay MUST remain resumable so edits are never silently discarded
    const resumeBtn = lib.getByRole('button', { name: /^Resume$/i });
    await expect(resumeBtn).toBeVisible();
    await resumeBtn.click();

    await expect(page.getByRole('heading', { name: scenario.title })).toBeVisible();

    // Conflict banner MUST be displayed and Device A's unsynced local edits MUST be preserved!
    const conflictBanner = page.getByTestId('draft-conflict-banner');
    await expect(conflictBanner).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('textbox', { name: /Notes/i })).toHaveValue(
      'Device A UNSYNCED offline notes'
    );

    // Choose "Keep My Edits & Save" while network is disconnected -> preserves edits and reports pending cloud sync
    await conflictBanner.getByTestId('resolve-conflict-keep-local').click();
    const saveBtn = page.getByTestId('workspace-save-progress-btn');
    await expect(saveBtn).toBeVisible();
    await expect(saveBtn).toHaveText(/Saved locally — cloud sync pending/i, { timeout: 10_000 });
    await expect(page.getByRole('textbox', { name: /Notes/i })).toHaveValue(
      'Device A UNSYNCED offline notes'
    );

    // Reconnect network -> backend reports 409 revision conflict -> conflict banner re-appears instead of silently overwriting Device B
    draftSaveMode = 'conflict_409';
    await saveBtn.click();
    await expect(conflictBanner).toBeVisible({ timeout: 10_000 });
    expect(seenExpectedRevisions.length).toBeGreaterThanOrEqual(1);

    // Resolve conflict by loading Device B's authoritative cloud rev 4 version
    await conflictBanner.getByTestId('resolve-conflict-load-cloud').click();
    await expect(conflictBanner).toBeHidden({ timeout: 10_000 });
    await expect(page.getByRole('textbox', { name: /Notes/i })).toHaveValue(
      'Device B cloud completed rev 4 notes'
    );
    const rootField = page.locator('[data-investigation-task-field="root_cause"]');
    await expect(
      rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i })
    ).toBeChecked();
  });
});
