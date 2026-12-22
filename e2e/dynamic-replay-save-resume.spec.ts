import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import type { GeminiGateway } from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore } from '../server/store';
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '../shared/eligibility';
import { expect, test } from './helpers/testFixtures';
import {
  completeEligibilityGate,
  createSelectionDynamicScenario,
  installMockFirebaseAuth,
  signInViaAuthModal,
  signOutFromHeader,
  TEST_ACCOUNT_A,
} from './helpers/breachroomFixtures';
import type { MockFirestoreController } from './helpers/mockFirestore';

interface RealBackendFixture {
  baseUrl: string;
  dataDir: string;
  store: LocalAtomicStore;
  close: () => Promise<void>;
}

async function startRealDynamicBackend(challengeId: string, title: string): Promise<RealBackendFixture> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-e2e-replay-persist-'));
  const config = loadServerConfig({
    dataDir,
    geminiApiKey: 'e2e-test-gemini-key',
    fallbackChallengePoolEnabled: false,
    validatedPoolInstantServe: false,
    firestoreAdminEnabled: false,
  });
  const store = new LocalAtomicStore(config);
  const scenarioTemplate = createSelectionDynamicScenario({
    challengeId,
    title,
  });

  const tokenVerifier: TokenVerifier = async (idToken: string) => {
    const parts = idToken.split('.');
    if (parts.length === 3 && parts[2] === 'e2e-signature') {
      const decoded = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
        user_id?: string;
        sub?: string;
        email?: string;
        email_verified?: boolean;
      };
      const uid = decoded.user_id || decoded.sub || TEST_ACCOUNT_A.uid;
      return {
        uid,
        email: decoded.email || TEST_ACCOUNT_A.email,
        emailVerified: decoded.email_verified !== false,
        name: TEST_ACCOUNT_A.displayName,
      };
    }
    throw new Error('Invalid token');
  };

  const gemini: GeminiGateway = {
    generateScenario: async () => ({
      title: scenarioTemplate.title,
      domain: scenarioTemplate.domain,
      difficulty: scenarioTemplate.difficulty,
      environment: scenarioTemplate.environment,
      severity: scenarioTemplate.severity,
      briefing: scenarioTemplate.briefing,
      objective: scenarioTemplate.objective,
      evidence: scenarioTemplate.evidence,
      topology: scenarioTemplate.topology,
      hints: [
        'Inspect EDGE-R1 syslog for method: none login.',
        'Check EDGE-R1 AAA fallback configuration.',
        'Review WAN-IN rule 10 SSH source CIDR.',
      ] as [string, string, string],
      expectedAnswer:
        'Replace AAA fallback none with local and restrict WAN-IN rule 10 SSH access.',
      explanation:
        'AAA fallback none combined with WAN-IN rule 10 permitting TCP/22 from any allowed unauthorized login.',
      investigationFields: scenarioTemplate.investigationFields,
      gradingRules: [
        {
          fieldId: 'root_cause',
          matchMode: 'exact_single' as const,
          canonicalAnswer: 'opt_aaa_acl',
          explanation: 'AAA fallback none + WAN-IN rule 10.',
        },
        {
          fieldId: 'remediation_actions',
          matchMode: 'exact_set' as const,
          canonicalAnswer: ['opt_local_fallback', 'opt_restrict_ssh'],
          explanation: 'Use local break-glass auth and restrict SSH.',
        },
      ],
      evaluationCriteria: ['Identify AAA fallback none and WAN-IN rule 10'],
      stepByStepExplanation: ['Inspect syslog and running config', 'Harden AAA and WAN-IN ACL'],
      keyEvidenceSupportingSolution: ['ev-syslog', 'ev-config', 'ev-acl'],
      cybersecurityConcepts: ['Fail-closed AAA', 'Least-privilege perimeter ACLs'],
      defensiveRecommendations: ['Restrict management plane access to trusted VPN CIDRs'],
    }),
    askTutorStream: async () => {},
    managesGlobalBudget: false,
  } as unknown as GeminiGateway;

  const { app } = await createApp({
    config,
    store,
    logger: new StructuredLogger(true),
    metrics: new MetricsRegistry(),
    tokenVerifier,
    gemini,
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${port}`;

  // Pre-record Phase 1.6 legal acceptance on the real backend for TEST_ACCOUNT_A to match preAcceptAccounts
  const nowIso = new Date().toISOString();
  await store.saveUserLegalAcceptance({
    uid: TEST_ACCOUNT_A.uid,
    minimumAge: 18,
    ageConfirmed: true,
    termsAccepted: true,
    privacyAcknowledged: true,
    termsVersion: CURRENT_TERMS_VERSION,
    privacyVersion: CURRENT_PRIVACY_VERSION,
    acceptedAt: nowIso,
    updatedAt: nowIso,
  });

  return {
    baseUrl,
    dataDir,
    store,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

function exportFirestoreDocs(firestore: MockFirestoreController): Record<string, Record<string, unknown>> {
  const snapshot: Record<string, Record<string, unknown>> = {};
  for (const name of firestore.listDocumentNames()) {
    const doc = firestore.getDocument(name);
    if (doc) {
      snapshot[name] = doc.fields;
    }
  }
  return snapshot;
}

async function attachRealBackendProxy(
  page: Page,
  backendBaseUrl: string,
  options?: { shouldFailDraftSave?: () => boolean }
) {
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const parsedUrl = new URL(req.url());
    if (
      options?.shouldFailDraftSave?.() &&
      req.method() === 'PUT' &&
      parsedUrl.pathname.endsWith('/draft')
    ) {
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Simulated draft storage outage. Please retry.',
          errorCode: 'storage_unavailable',
        }),
      });
      return;
    }

    const targetUrl = `${backendBaseUrl}${parsedUrl.pathname}${parsedUrl.search}`;
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(req.headers())) {
      const lower = k.toLowerCase();
      if (lower === 'host' || lower === 'content-length') continue;
      if (lower === 'origin') {
        headers[k] = backendBaseUrl;
        continue;
      }
      if (lower === 'referer') {
        headers[k] = `${backendBaseUrl}/`;
        continue;
      }
      headers[k] = v;
    }
    const postBuffer = req.postDataBuffer();
    const upstreamRes = await fetch(targetUrl, {
      method: req.method(),
      headers,
      body:
        req.method() !== 'GET' && req.method() !== 'HEAD' && postBuffer
          ? new Uint8Array(postBuffer)
          : undefined,
    });
    const resBuffer = Buffer.from(await upstreamRes.arrayBuffer());
    const resHeaders: Record<string, string> = {};
    upstreamRes.headers.forEach((value, key) => {
      if (key.toLowerCase() === 'transfer-encoding' || key.toLowerCase() === 'content-encoding') {
        return;
      }
      resHeaders[key] = value;
    });
    await route.fulfill({
      status: upstreamRes.status,
      headers: resHeaders,
      body: resBuffer,
    });
  });
}

async function openDynamicLibrary(page: Page) {
  const lib = page.getByRole('region', { name: 'Saved Challenges Library' });
  if (await lib.isVisible().catch(() => false)) {
    return lib;
  }
  const backToLibBtn = page.getByRole('button', { name: /Back to Challenge Library/i });
  if (await backToLibBtn.isVisible().catch(() => false)) {
    await backToLibBtn.click();
    await expect(lib).toBeVisible({ timeout: 10_000 });
    return lib;
  }
  const sectionsNav = page.locator('[aria-label="Dynamic Challenge Mode sections"]');
  if (!(await sectionsNav.isVisible().catch(() => false))) {
    const exploreBtn = page.getByRole('button', { name: 'Explore Dynamic Mode' });
    if (await exploreBtn.isVisible({ timeout: 2_500 }).catch(() => false)) {
      await exploreBtn.click();
    } else {
      await page
        .getByRole('navigation', { name: 'Primary navigation' })
        .getByRole('button', { name: /Dynamic Challenge/i })
        .click();
    }
    if (await backToLibBtn.isVisible({ timeout: 1_500 }).catch(() => false)) {
      await backToLibBtn.click();
      await expect(lib).toBeVisible({ timeout: 10_000 });
      return lib;
    }
  }
  await sectionsNav.getByRole('button', { name: /Library/i }).click();
  await expect(lib).toBeVisible({ timeout: 10_000 });
  return lib;
}

test.describe('Dynamic Challenge Replay Save & Resume End-to-End Persistence Regression', () => {
  test('verifies all 8 replay save/resume scenarios against a real Express + LocalAtomicStore backend and synced Firestore (including refresh, sign-out/sign-in, independent Device B context, unsaved replay guard, save failure feedback, and best-score integrity)', async ({
    page,
    browser,
  }) => {
    test.setTimeout(75_000);

    const challengeId = '77777777-8888-4999-8aaa-bbbbbbbbbbbb';
    const scenarioTitle = 'E2E Replay Save & Resume Regression Incident';
    const backend = await startRealDynamicBackend(challengeId, scenarioTitle);
    let failDraftSave = false;
    let deviceBContext: BrowserContext | null = null;

    try {
      await attachRealBackendProxy(page, backend.baseUrl, {
        shouldFailDraftSave: () => failDraftSave,
      });
      const authA = await installMockFirebaseAuth(page, {
        accounts: [TEST_ACCOUNT_A],
        preAcceptAccounts: true,
      });

      // Sign in & generate a real Dynamic Challenge on the real Express backend
      await page.goto('/');
      await completeEligibilityGate(page);
      await signInViaAuthModal(page, TEST_ACCOUNT_A);
      await page.getByRole('button', { name: 'Explore Dynamic Mode' }).click();
      await page
        .locator('[aria-label="Dynamic Challenge Mode sections"]')
        .getByRole('button', { name: /New Challenge/i })
        .click();
      await page.getByRole('button', { name: 'Generate New Challenge' }).click();
      await expect(page.getByRole('heading', { name: scenarioTitle })).toBeVisible({
        timeout: 15_000,
      });

      const rootField = page.locator('[data-investigation-task-field="root_cause"]');
      const remField = page.locator('[data-investigation-task-field="remediation_actions"]');
      const notesBox = page.getByRole('textbox', { name: /Notes/i });

      // Step 1: Complete the Dynamic Challenge with 100% canonical answers & original notes
      await rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i }).check();
      await remField
        .getByRole('checkbox', { name: /Replace AAA fallback "none" with "local"/i })
        .check();
      await remField
        .getByRole('checkbox', { name: /Restrict WAN-IN rule 10 SSH access/i })
        .check();
      await notesBox.fill('ORIGINAL COMPLETED ATTEMPT NOTES');
      await page.getByRole('button', { name: /Submit Answer/i }).first().click();
      await expect(page.getByRole('region', { name: 'Solution & Analysis' })).toBeVisible({
        timeout: 10_000,
      });

      // Return to Library and Step 2: Open completed challenge via Review
      const lib = await openDynamicLibrary(page);
      await expect(lib.getByText(scenarioTitle)).toBeVisible();
      await expect(lib.getByText(/100%/)).toBeVisible();
      await lib.getByRole('button', { name: /^Review$/i }).click();
      await expect(page.getByRole('heading', { name: scenarioTitle })).toBeVisible();
      await expect(
        rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i })
      ).toBeChecked();
      await expect(notesBox).toHaveValue('ORIGINAL COMPLETED ATTEMPT NOTES');

      // Step 3: Click Replay -> starts with completely empty answers & notes
      await page
        .getByTestId('dynamic-replay-challenge-btn')
        .or(page.getByTestId('dynamic-top-replay-challenge-btn'))
        .first()
        .click();
      await expect(page.getByText(/Unranked Challenge Replay/i)).toBeVisible({ timeout: 10_000 });
      await expect(
        rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i })
      ).not.toBeChecked();
      await expect(
        rootField.getByRole('radio', { name: /HTTPS rule 20 exposed/i })
      ).not.toBeChecked();
      await expect(notesBox).toHaveValue('');

      // Step 4 & 5 (Scenario 1): Enter distinct replay answers & notes -> Click Save Changes -> wait for Saved
      await rootField.getByRole('radio', { name: /HTTPS rule 20 exposed/i }).check();
      await remField
        .getByRole('checkbox', { name: /Delete rule 20 and block all outbound HTTPS/i })
        .check();
      await notesBox.fill('REPLAY DRAFT V1 DISTINCT NOTES');

      const saveBtn = page.getByTestId('workspace-save-progress-btn');
      await saveBtn.click();
      await expect(saveBtn).toHaveText(/^Saved$/, { timeout: 10_000 });

      // Step 6 & 7 (Scenario 1): Click Back to Library -> Click Resume -> MUST restore Replay Draft V1
      await page.getByRole('button', { name: /Back to Challenge Library/i }).click();
      await expect(lib.getByRole('button', { name: /^Resume$/i })).toBeVisible({
        timeout: 10_000,
      });
      await lib.getByRole('button', { name: /^Resume$/i }).click();

      await expect(
        rootField.getByRole('radio', { name: /HTTPS rule 20 exposed/i })
      ).toBeChecked({ timeout: 10_000 });
      await expect(
        rootField.getByRole('radio', { name: /AAA login fallback set to "none"/i })
      ).not.toBeChecked();
      await expect(
        remField.getByRole('checkbox', { name: /Delete rule 20 and block all outbound HTTPS/i })
      ).toBeChecked();
      await expect(notesBox).toHaveValue('REPLAY DRAFT V1 DISTINCT NOTES');

      // Scenario 2: Resume -> Modify answers & notes -> Save Changes -> Back -> Resume restores V2
      await rootField.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i }).check();
      await remField
        .getByRole('checkbox', { name: /Restrict WAN-IN rule 10 SSH access/i })
        .check();
      await notesBox.fill('REPLAY DRAFT V2 REPLACED NOTES');
      await saveBtn.click();
      await expect(saveBtn).toHaveText(/^Saved$/, { timeout: 10_000 });

      await page.getByRole('button', { name: /Back to Challenge Library/i }).click();
      await lib.getByRole('button', { name: /^Resume$/i }).click();
      await expect(
        rootField.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i })
      ).toBeChecked({ timeout: 10_000 });
      await expect(
        remField.getByRole('checkbox', { name: /Delete rule 20 and block all outbound HTTPS/i })
      ).toBeChecked();
      await expect(
        remField.getByRole('checkbox', { name: /Restrict WAN-IN rule 10 SSH access/i })
      ).toBeChecked();
      await expect(notesBox).toHaveValue('REPLAY DRAFT V2 REPLACED NOTES');

      // Scenario 7: Failed save requests display accurate failure feedback (never false Saved)
      failDraftSave = true;
      authA.firestore.setStatus(503);
      await notesBox.fill('UNSAVED OUTAGE EDIT');
      await saveBtn.click();
      await expect(saveBtn).toHaveText(/Saved locally — cloud sync pending|Save failed — retry/i, {
        timeout: 10_000,
      });
      await expect(saveBtn).not.toHaveText(/^Saved$/);

      // Recover persistence & save V3 cleanly before testing Refresh, Sign-Out/In, and Device B!
      failDraftSave = false;
      authA.firestore.setStatus(200);
      await notesBox.fill('REPLAY DRAFT V3 PERSISTED ACROSS SESSIONS');
      await saveBtn.click();
      await expect(saveBtn).toHaveText(/^Saved$/, { timeout: 10_000 });

      // Scenario 3: Refresh browser -> Open Library -> Resume restores V3
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('eligibility-checking-screen')).toBeHidden({ timeout: 15_000 });
      if (await page.getByTestId('eligibility-gate-screen').isVisible().catch(() => false)) {
        await completeEligibilityGate(page);
      }
      await expect(
        page
          .getByRole('banner')
          .getByRole('button', { name: new RegExp(TEST_ACCOUNT_A.displayName, 'i') })
      ).toBeVisible({ timeout: 15_000 });
      const libAfterRefresh = await openDynamicLibrary(page);
      await libAfterRefresh.getByRole('button', { name: /^Resume$/i }).click();
      await expect(
        rootField.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i })
      ).toBeChecked({ timeout: 10_000 });
      await expect(notesBox).toHaveValue('REPLAY DRAFT V3 PERSISTED ACROSS SESSIONS');

      // Scenario 4: Sign out -> Sign in -> Resume restores V3
      await signOutFromHeader(page);
      if (await page.getByTestId('eligibility-gate-screen').isVisible().catch(() => false)) {
        await completeEligibilityGate(page);
      }
      await signInViaAuthModal(page, TEST_ACCOUNT_A);
      const libAfterRelogin = await openDynamicLibrary(page);
      await libAfterRelogin.getByRole('button', { name: /^Resume$/i }).click();
      await expect(
        rootField.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i })
      ).toBeChecked({ timeout: 10_000 });
      await expect(notesBox).toHaveValue('REPLAY DRAFT V3 PERSISTED ACROSS SESSIONS');

      // Scenario 6: Replay without saving MUST NOT overwrite previously saved V3 data
      await page.getByRole('button', { name: /Back to Challenge Library/i }).click();
      await libAfterRelogin
        .getByRole('button', { name: `More actions for ${scenarioTitle}` })
        .click();
      await page.getByRole('menuitem', { name: /Replay Challenge/i }).click();
      await expect(notesBox).toHaveValue('');
      await expect(
        rootField.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i })
      ).not.toBeChecked();

      // Leave fresh Replay WITHOUT saving -> Resume MUST still restore V3!
      await page.getByRole('button', { name: /Back to Challenge Library/i }).click();
      await expect(libAfterRelogin.getByRole('button', { name: /^Resume$/i })).toBeVisible();
      await libAfterRelogin.getByRole('button', { name: /^Resume$/i }).click();
      await expect(
        rootField.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i })
      ).toBeChecked({ timeout: 10_000 });
      await expect(notesBox).toHaveValue('REPLAY DRAFT V3 PERSISTED ACROSS SESSIONS');

      // Scenario 5 & Scenario 8: Independent browser context (Device B with clean localStorage)
      // restores exact saved V3 replay draft AND preserves verified 100% / 1000-pt completion!
      const sharedFirestoreDocs = exportFirestoreDocs(authA.firestore);
      deviceBContext = await browser.newContext({
        viewport: page.viewportSize() ?? undefined,
      });
      const pageB = await deviceBContext.newPage();
      await attachRealBackendProxy(pageB, backend.baseUrl);
      await installMockFirebaseAuth(pageB, {
        accounts: [TEST_ACCOUNT_A],
        preAcceptAccounts: true,
        initialFirestoreDocs: sharedFirestoreDocs,
      });

      await pageB.goto('/');
      await completeEligibilityGate(pageB);
      await signInViaAuthModal(pageB, TEST_ACCOUNT_A);
      const libB = await openDynamicLibrary(pageB);
      await expect(libB.getByText(scenarioTitle)).toBeVisible();
      await expect(libB.getByText(/100%/)).toBeVisible();
      await expect(libB.getByRole('button', { name: /^Resume$/i })).toBeVisible();
      await libB.getByRole('button', { name: /^Resume$/i }).click();

      const rootFieldB = pageB.locator('[data-investigation-task-field="root_cause"]');
      const remFieldB = pageB.locator('[data-investigation-task-field="remediation_actions"]');
      await expect(
        rootFieldB.getByRole('radio', { name: /Denied SMB probe on TCP\/445/i })
      ).toBeChecked({ timeout: 10_000 });
      await expect(
        remFieldB.getByRole('checkbox', { name: /Delete rule 20 and block all outbound HTTPS/i })
      ).toBeChecked();
      await expect(
        remFieldB.getByRole('checkbox', { name: /Restrict WAN-IN rule 10 SSH access/i })
      ).toBeChecked();
      await expect(pageB.getByRole('textbox', { name: /Notes/i })).toHaveValue(
        'REPLAY DRAFT V3 PERSISTED ACROSS SESSIONS'
      );

      // Verify backend store entry still holds official verified 1000+ / 100% completion untouched
      const listed = await backend.store.listUserSavedChallenges(TEST_ACCOUNT_A.uid, {}, 50);
      expect(listed.items.length).toBe(1);
      const generatedChallengeId = listed.items[0].challengeId;
      const finalOwnerLookup = await backend.store.getSavedChallengeForOwner(
        TEST_ACCOUNT_A.uid,
        generatedChallengeId
      );
      expect(finalOwnerLookup.status).toBe('ok');
      expect(finalOwnerLookup.entry?.status).toBe('completed');
      expect(finalOwnerLookup.entry?.solved).toBe(true);
      expect(finalOwnerLookup.entry?.bestScore).toBeGreaterThanOrEqual(1000);
      expect(finalOwnerLookup.entry?.bestScorePercent).toBe(100);
      expect(finalOwnerLookup.entry?.draftState?.notes).toBe(
        'REPLAY DRAFT V3 PERSISTED ACROSS SESSIONS'
      );
    } finally {
      if (deviceBContext) {
        await deviceBContext.close().catch(() => {});
      }
      await backend.close();
    }
  });
});
