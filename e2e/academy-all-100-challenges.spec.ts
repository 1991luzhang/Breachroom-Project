import { expect, test } from './helpers/testFixtures';
import {
  buildAcademyCatalogResponse,
  getAcademyChallengeById,
  getAllAcademyChallenges,
} from '../server/academy';
import { gradeAcademySubmission } from '../server/academy/grader';
import {
  acquireLocalGuestEligibilityHeaders,
  assertDomAndLayoutIntegrity,
  completeEligibilityGate,
  installMockFirebaseAuth,
  signInViaAuthModal,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';

test.describe('Training Academy — All 100 Challenges Verification, Grading & Module Coverage', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      if (!window.sessionStorage.getItem('__e2e_academy100_cleared__')) {
        window.localStorage.clear();
        window.sessionStorage.setItem('__e2e_academy100_cleared__', '1');
      }
    });
  });

  test('verifies all 100 Academy challenges via live API catalog, guest 10/90 access enforcement, hints, incorrect & correct grading, and solution parity', async ({
    request,
  }) => {
    test.setTimeout(90_000);

    // 1. Live /api/academy/catalog must serve all 100 challenges across all 10 modules (10 per module)
    const catalogRes = await request.get('/api/academy/catalog');
    expect(catalogRes.status()).toBe(200);
    const catalog = (await catalogRes.json()) as {
      totalChallenges: number;
      topics: Array<{ slug: string; order: number; title: string }>;
      challenges: Array<{
        challengeId: string;
        topicSlug: string;
        topicOrder: number;
        orderInTopic: number;
        title: string;
        difficulty: string;
      }>;
    };

    expect(catalog.totalChallenges).toBe(100);
    expect(catalog.topics).toHaveLength(10);
    expect(catalog.challenges).toHaveLength(100);

    const uniqueIds = new Set(catalog.challenges.map((c) => c.challengeId));
    expect(uniqueIds.size).toBe(100);

    const countByTopic = new Map<string, number>();
    for (const ch of catalog.challenges) {
      countByTopic.set(ch.topicSlug, (countByTopic.get(ch.topicSlug) ?? 0) + 1);
      // Catalog must NEVER leak canonical answers or solutions
      expect(ch).not.toHaveProperty('gradingRules');
      expect(ch).not.toHaveProperty('solution');
      expect(ch).not.toHaveProperty('hints');
    }
    for (const topic of catalog.topics) {
      expect(countByTopic.get(topic.slug), `Module ${topic.order} (${topic.title}) count`).toBe(10);
    }

    const allServerChallenges = getAllAcademyChallenges();
    expect(allServerChallenges).toHaveLength(100);
    const serverById = new Map(allServerChallenges.map((c) => [c.challengeId, c]));

    // 2. Verify all 100 challenges:
    //    - Every #1 challenge (10 across all 10 modules): live GET detail, hint reveal, incorrect submission, correct submission, reveal-solution
    //    - Every #2..#10 challenge (90 locked): live guest GET detail denied (403) + deterministic grading sanity verified on server definitions
    let guestUnlockedChecked = 0;
    let guestLockedChecked = 0;

    for (const summary of catalog.challenges) {
      const def = serverById.get(summary.challengeId);
      expect(def, `Server definition exists for ${summary.challengeId}`).toBeTruthy();

      // Build canonical correct and intentionally incorrect answers for deterministic grading verification
      const correctAnswers: Record<string, string | string[]> = {};
      const wrongAnswers: Record<string, string | string[]> = {};
      for (const field of def!.investigationFields) {
        const rule = def!.gradingRules.find((r) => r.fieldId === field.id);
        expect(rule, `Grading rule exists for ${summary.challengeId}.${field.id}`).toBeTruthy();
        const canonical = rule!.canonicalAnswer;
        correctAnswers[field.id] = canonical;
        const canonicalSet = new Set(Array.isArray(canonical) ? canonical : [canonical]);
        const wrongOpt = field.options.find((o) => !canonicalSet.has(o.id));
        expect(wrongOpt, `Distractor option exists for ${summary.challengeId}.${field.id}`).toBeTruthy();
        wrongAnswers[field.id] = field.type === 'multi_select' ? [wrongOpt!.id] : wrongOpt!.id;
      }

      if (summary.orderInTopic === 1) {
        guestUnlockedChecked += 1;
        const guestHeaders = await acquireLocalGuestEligibilityHeaders(request);

        const detailRes = await request.get(`/api/academy/challenges/${summary.challengeId}`, {
          headers: guestHeaders,
        });
        expect(detailRes.status(), `Guest detail 200 for ${summary.challengeId}`).toBe(200);
        const detail = (await detailRes.json()) as {
          challengeId: string;
          evidence: unknown[];
          investigationFields: Array<Record<string, unknown>>;
          hintsTotal: number;
        };
        expect(detail.challengeId).toBe(summary.challengeId);
        expect(detail.evidence.length).toBeGreaterThan(0);
        expect(detail.investigationFields.length).toBeGreaterThan(0);
        expect(detail.hintsTotal).toBe(3);
        for (const f of detail.investigationFields) {
          expect(f).not.toHaveProperty('canonicalAnswer');
          expect(f).not.toHaveProperty('gradingRules');
        }

        // Progressive Hint #1 via live HTTP
        const hintRes = await request.post(`/api/academy/challenges/${summary.challengeId}/hints`, {
          headers: guestHeaders,
          data: { hintIndex: 0 },
        });
        expect(hintRes.status()).toBe(200);
        const hintBody = (await hintRes.json()) as { hintText?: string };
        expect(typeof hintBody.hintText).toBe('string');
        expect(hintBody.hintText!.length).toBeGreaterThan(5);

        // Incorrect submission via live HTTP -> must score < 100 and NOT solve or leak solution
        const wrongRes = await request.post(`/api/academy/challenges/${summary.challengeId}/submit`, {
          headers: guestHeaders,
          data: { answers: wrongAnswers },
        });
        expect(wrongRes.status()).toBe(200);
        const wrongEval = (await wrongRes.json()) as {
          correct: boolean;
          scorePercent: number;
          solutionBreakdown?: unknown;
        };
        expect(wrongEval.correct).toBe(false);
        expect(wrongEval.scorePercent).toBeLessThan(100);
        expect(wrongEval.solutionBreakdown ?? null).toBeNull();

        // Correct submission via live HTTP -> must score 100% and unlock solution
        const rightRes = await request.post(`/api/academy/challenges/${summary.challengeId}/submit`, {
          headers: guestHeaders,
          data: { answers: correctAnswers },
        });
        expect(rightRes.status()).toBe(200);
        const rightEval = (await rightRes.json()) as {
          correct: boolean;
          scorePercent: number;
          solutionBreakdown?: { rootCause?: string } | null;
        };
        expect(rightEval.correct).toBe(true);
        expect(rightEval.scorePercent).toBe(100);
        expect(rightEval.solutionBreakdown).toBeTruthy();
      } else {
        guestLockedChecked += 1;

        // Live server MUST block guest access on all 90 locked Academy challenges
        const lockedRes = await request.get(`/api/academy/challenges/${summary.challengeId}`);
        expect(
          [401, 403],
          `Locked challenge ${summary.challengeId} (#${summary.orderInTopic}) must reject guests`
        ).toContain(lockedRes.status());

        // Verify deterministic grading engine correctness for every locked challenge as well
        const wrongGrade = gradeAcademySubmission(def!, wrongAnswers, { revealSolution: false });
        expect(wrongGrade.correct, `Wrong answers fail for ${summary.challengeId}`).toBe(false);
        expect(wrongGrade.scorePercent).toBeLessThan(100);

        const correctGrade = gradeAcademySubmission(def!, correctAnswers, { revealSolution: false });
        expect(correctGrade.correct, `Correct answers pass for ${summary.challengeId}`).toBe(true);
        expect(correctGrade.scorePercent).toBe(100);
        expect(correctGrade.solutionBreakdown).toBeTruthy();
      }
    }

    expect(guestUnlockedChecked).toBe(10);
    expect(guestLockedChecked).toBe(90);
  });

  test('renders all 100 Academy challenges across all 10 modules for signed-in users and verifies incorrect -> correct submission flow and persistent progress tracking', async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    const isMobile = testInfo.project.name === 'mobile-chromium';
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installMockFirebaseAuth(page, { accounts: [TEST_ACCOUNT_A] });

    const entitlement = {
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
            callsign: 'Academy100Tester',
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

    // Strip mock Bearer header on Module 01 #1 requests and attach a real guest eligibility header
    const guestEligHeaders = await acquireLocalGuestEligibilityHeaders(page.request);
    await page.route('**/api/academy/challenges/**', async (route) => {
      const headers = { ...route.request().headers(), ...guestEligHeaders };
      delete headers.authorization;
      await route.continue({ headers });
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await completeEligibilityGate(page);
    await signInViaAuthModal(page, TEST_ACCOUNT_A);
    await page.getByRole('button', { name: 'Explore Academy' }).click();

    await expect(page.getByRole('heading', { name: /Training Academy/i })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText('Showing 100 of 100 challenges')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign up to unlock' })).toHaveCount(0);

    // Filter across EVERY ONE of the 10 modules and verify 10 unlocked challenges per module (10 x 10 = 100)
    const topicsRegion = page.getByRole('region', { name: 'Training Academy Topics' });
    const moduleButtons = topicsRegion.getByRole('button', { name: /Module \d{2}/i });
    await expect(moduleButtons).toHaveCount(10);

    const academyList = page.getByRole('region', { name: 'Academy challenges list' });
    for (let m = 0; m < 10; m += 1) {
      await moduleButtons.nth(m).click();
      await expect(page.getByText('Showing 10 of 100 challenges')).toBeVisible();
      await expect(
        academyList.getByRole('button', { name: /^Investigate$|^Resume$|^Review$/i })
      ).toHaveCount(10);
      await expect(academyList.getByRole('button', { name: 'Sign up to unlock' })).toHaveCount(0);
    }

    // Open Module 01 #1 and test explicit INCORRECT submission followed by exact CORRECT submission
    await moduleButtons.nth(0).click();
    await expect(page.getByText('Showing 10 of 100 challenges')).toBeVisible();
    await academyList.getByRole('button', { name: /^Investigate$/i }).first().click();

    await expect(page.getByText(/Incident Briefing|Investigation Objective/i).first()).toBeVisible({
      timeout: 15_000,
    });
    await assertDomAndLayoutIntegrity(page, 'Academy Challenge 01-1');

    if (isMobile) {
      const findingsTab = page.getByRole('tab', { name: /Findings|Tasks/i }).first();
      if (await findingsTab.isVisible()) {
        await findingsTab.click();
      }
    }

    // Locate Module 01 #1 definition from catalog order so we pick guaranteed-wrong and guaranteed-right options by label
    const firstCatalogSummary = buildAcademyCatalogResponse().challenges[0];
    const firstChallenge = getAcademyChallengeById(firstCatalogSummary.challengeId)!;
    expect(firstChallenge).toBeTruthy();

    const taskFields = page.locator('[data-investigation-task-field]');
    await expect(taskFields.first()).toBeVisible({ timeout: 15_000 });

    // 1. Submit explicitly WRONG answers across all fields -> must NOT solve or reveal solution
    for (const field of firstChallenge.investigationFields) {
      const rule = firstChallenge.gradingRules.find((r) => r.fieldId === field.id)!;
      const canonicalSet = new Set(
        Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]
      );
      const wrongOpt = field.options.find((o) => !canonicalSet.has(o.id))!;
      const fieldEl = page.locator(`[data-investigation-task-field="${field.id}"]`);
      if (field.type === 'multi_select') {
        await fieldEl.getByRole('checkbox', { name: wrongOpt.label }).check();
      } else {
        await fieldEl.getByRole('radio', { name: wrongOpt.label }).check();
      }
    }

    await page.getByRole('button', { name: /Submit Answer|Re-submit Answer/i }).first().click();
    await expect(page.locator('[data-field-eval-status]').first()).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toHaveCount(0);

    // 2. Replace with exact CORRECT answers -> must score 100%, unlock Solution & Analysis, and track completion
    for (const field of firstChallenge.investigationFields) {
      const rule = firstChallenge.gradingRules.find((r) => r.fieldId === field.id)!;
      const canonicalList = Array.isArray(rule.canonicalAnswer)
        ? rule.canonicalAnswer
        : [rule.canonicalAnswer];
      const canonicalSet = new Set(canonicalList);
      const fieldEl = page.locator(`[data-investigation-task-field="${field.id}"]`);

      if (field.type === 'multi_select') {
        for (const opt of field.options) {
          const box = fieldEl.getByRole('checkbox', { name: opt.label });
          if (canonicalSet.has(opt.id)) {
            await box.check();
          } else {
            await box.uncheck();
          }
        }
      } else {
        const correctOpt = field.options.find((o) => canonicalSet.has(o.id))!;
        await fieldEl.getByRole('radio', { name: correctOpt.label }).check();
      }
    }

    await page.getByRole('button', { name: /Re-submit Answer|Submit Answer/i }).first().click();
    await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(page.getByText(/100%/).first()).toBeVisible();

    // Return to Academy Hub -> Completed: 1 must persist across reload
    await page.getByRole('button', { name: /Back to (Training )?Academy/i }).first().click();
    await expect(page.getByText(/Completed: 1\b/i)).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(
      page.getByRole('banner').getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
    ).toBeVisible({ timeout: 15_000 });
    await completeEligibilityGate(page);
    await page.getByRole('button', { name: 'Explore Academy' }).click();
    await expect(page.getByText(/Completed: 1\b/i)).toBeVisible();

    expect(pageErrors).toEqual([]);
  });
});
