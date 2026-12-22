import { expect, type APIRequestContext, type Page, type Route } from '@playwright/test';
import {
  CURRENT_PRIVACY_VERSION,
  CURRENT_TERMS_VERSION,
  ELIGIBILITY_TOKEN_HEADER,
  MINIMUM_AGE_REQUIREMENT,
} from '../../shared/eligibility';
import { installMockFirestore, type MockFirestoreController } from './mockFirestore';

export interface MockAuthAccount {
  uid: string;
  email: string;
  displayName: string;
  emailVerified?: boolean;
}

export const TEST_ACCOUNT_A: MockAuthAccount = {
  uid: 'e2e-user-alpha-001',
  email: 'alpha@breachroom.test',
  displayName: 'AlphaDefender',
  emailVerified: true,
};

export const TEST_ACCOUNT_B: MockAuthAccount = {
  uid: 'e2e-user-bravo-002',
  email: 'bravo@breachroom.test',
  displayName: 'BravoAnalyst',
  emailVerified: true,
};

function base64UrlEncode(input: string): string {
  return Buffer.from(input, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

export function buildFakeJwt(account: MockAuthAccount, expiresInSeconds = 3600): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iss: 'https://securetoken.google.com/breachroom-e2e',
      aud: 'breachroom-e2e',
      sub: account.uid,
      user_id: account.uid,
      email: account.email,
      email_verified: account.emailVerified !== false,
      name: account.displayName,
      auth_time: nowSec,
      iat: nowSec,
      exp: nowSec + expiresInSeconds,
    })
  );
  return `${header}.${payload}.e2e-signature`;
}

/**
 * Intercepts Firebase Auth & Firestore network requests so browser tests can execute
 * the real AuthModal / AuthContext / IndexedDB session restoration without touching
 * production Firebase accounts, Firestore records, or Google APIs.
 */
export async function installMockFirebaseAuth(
  page: Page,
  options?: {
    accounts?: MockAuthAccount[];
    firestoreStatus?: number;
    initialFirestoreDocs?: Record<string, Record<string, unknown>>;
    preAcceptAccounts?: boolean;
    acceptedUids?: string[];
    requiredTermsVersion?: string;
    requiredPrivacyVersion?: string;
  }
) {
  const accounts = new Map<string, MockAuthAccount>();
  for (const acc of options?.accounts ?? [TEST_ACCOUNT_A, TEST_ACCOUNT_B]) {
    accounts.set(acc.email.toLowerCase(), acc);
  }
  const byUid = new Map<string, MockAuthAccount>();
  for (const acc of accounts.values()) {
    byUid.set(acc.uid, acc);
  }

  let activeAccount: MockAuthAccount | null = null;
  let expiredTokens = false;

  const setActiveByEmail = (email?: string) => {
    const found = email ? accounts.get(email.toLowerCase()) : undefined;
    activeAccount = found ?? accounts.values().next().value ?? TEST_ACCOUNT_A;
    return activeAccount;
  };

  await page.route('**/*identitytoolkit.googleapis.com/**', async (route: Route) => {
    const url = route.request().url();
    const rawBody = route.request().postData() || '{}';
    let body: Record<string, unknown> = {};
    try {
      body = JSON.parse(rawBody) as Record<string, unknown>;
    } catch {
      body = {};
    }

    if (url.includes('accounts:signInWithPassword')) {
      const acc = setActiveByEmail(typeof body.email === 'string' ? body.email : undefined);
      const idToken = buildFakeJwt(acc);
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#VerifyPasswordResponse',
          localId: acc.uid,
          email: acc.email,
          displayName: acc.displayName,
          idToken,
          registered: true,
          refreshToken: `refresh-${acc.uid}`,
          expiresIn: '3600',
        }),
      });
      return;
    }

    if (url.includes('accounts:signUp')) {
      const email = typeof body.email === 'string' ? body.email : 'new@breachroom.test';
      const acc: MockAuthAccount = {
        uid: `e2e-user-${email.split('@')[0].replace(/[^a-z0-9]/gi, '')}`,
        email,
        displayName: email.split('@')[0],
        emailVerified: false,
      };
      accounts.set(email.toLowerCase(), acc);
      byUid.set(acc.uid, acc);
      activeAccount = acc;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#SignupNewUserResponse',
          localId: acc.uid,
          email: acc.email,
          idToken: buildFakeJwt(acc),
          refreshToken: `refresh-${acc.uid}`,
          expiresIn: '3600',
        }),
      });
      return;
    }

    if (url.includes('accounts:lookup')) {
      const token = typeof body.idToken === 'string' ? body.idToken : '';
      let target = activeAccount;
      if (token.includes('.')) {
        try {
          const decoded = JSON.parse(
            Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
          ) as { user_id?: string; email?: string };
          target = (decoded.user_id && byUid.get(decoded.user_id)) ||
            (decoded.email && accounts.get(decoded.email.toLowerCase())) ||
            activeAccount;
        } catch {
          // keep activeAccount
        }
      }
      if (!target || expiredTokens) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: { code: 400, message: 'INVALID_ID_TOKEN' } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [
            {
              localId: target.uid,
              email: target.email,
              emailVerified: target.emailVerified !== false,
              displayName: target.displayName,
              providerUserInfo: [
                {
                  providerId: 'password',
                  displayName: target.displayName,
                  email: target.email,
                },
              ],
              validSince: '1700000000',
              lastLoginAt: String(Date.now()),
              createdAt: '1700000000000',
            },
          ],
        }),
      });
      return;
    }

    if (url.includes('accounts:sendOobCode')) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ kind: 'identitytoolkit#GetOobConfirmationCodeResponse' }),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  await page.route('**/*securetoken.googleapis.com/**', async (route: Route) => {
    if (expiredTokens || !activeAccount) {
      await route.fulfill({
        status: 400,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 400, message: 'TOKEN_EXPIRED' } }),
      });
      return;
    }
    const idToken = buildFakeJwt(activeAccount);
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: idToken,
        expires_in: '3600',
        token_type: 'Bearer',
        refresh_token: `refresh-${activeAccount.uid}`,
        id_token: idToken,
        user_id: activeAccount.uid,
        project_id: 'breachroom-e2e',
      }),
    });
  });

  // Intercept all Firestore traffic deterministically via in-memory mock (or explicit HTTP error status)
  const firestoreStatus = options?.firestoreStatus ?? 200;
  const firestore: MockFirestoreController = await installMockFirestore(page, {
    status: firestoreStatus,
    initialDocs: options?.initialFirestoreDocs,
  });

  // Intercept /api/eligibility/** ONLY for mock-JWT authenticated requests (`.e2e-signature`).
  // Guest requests ALWAYS fall through to the real Express server.
  let requiredTermsVersion = options?.requiredTermsVersion ?? CURRENT_TERMS_VERSION;
  let requiredPrivacyVersion = options?.requiredPrivacyVersion ?? CURRENT_PRIVACY_VERSION;
  let failEligibilityStatus = false;
  let failEligibilityAccept = false;
  const acceptPayloads: Array<Record<string, unknown>> = [];
  const acceptedRecords = new Map<
    string,
    { termsVersion: string; privacyVersion: string; acceptedAt: string }
  >();

  const preAccept = options?.preAcceptAccounts !== false;
  if (preAccept) {
    for (const acc of accounts.values()) {
      acceptedRecords.set(acc.uid, {
        termsVersion: requiredTermsVersion,
        privacyVersion: requiredPrivacyVersion,
        acceptedAt: '2026-12-21T12:00:00.000Z',
      });
    }
  }
  for (const uid of options?.acceptedUids ?? []) {
    acceptedRecords.set(uid, {
      termsVersion: requiredTermsVersion,
      privacyVersion: requiredPrivacyVersion,
      acceptedAt: '2026-12-21T12:00:00.000Z',
    });
  }

  await page.route('**/api/eligibility/**', async (route: Route) => {
    const authHeader = route.request().headers()['authorization'] ?? '';
    const token = authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : '';
    if (!token.endsWith('.e2e-signature')) {
      await route.fallback();
      return;
    }

    let uid: string | null = null;
    try {
      const decoded = JSON.parse(
        Buffer.from(token.split('.')[1], 'base64url').toString('utf8')
      ) as { user_id?: string; sub?: string };
      uid = decoded.user_id || decoded.sub || null;
    } catch {
      uid = null;
    }
    if (!uid) {
      await route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Invalid authentication token.' }),
      });
      return;
    }

    const url = route.request().url();
    if (url.includes('/api/eligibility/status')) {
      if (failEligibilityStatus) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Unable to verify eligibility status right now. Please try again.',
            errorCode: 'eligibility_verification_unavailable',
            retryable: true,
          }),
        });
        return;
      }
      const rec = acceptedRecords.get(uid) ?? null;
      const eligible = Boolean(
        rec &&
          rec.termsVersion === requiredTermsVersion &&
          rec.privacyVersion === requiredPrivacyVersion
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          eligible,
          scope: 'user',
          requiredTermsVersion,
          requiredPrivacyVersion,
          minimumAge: MINIMUM_AGE_REQUIREMENT,
          acceptedTermsVersion: rec?.termsVersion ?? null,
          acceptedPrivacyVersion: rec?.privacyVersion ?? null,
          acceptedAt: rec?.acceptedAt ?? null,
          expiresAt: null,
          requiresReacceptance: Boolean(rec && !eligible),
          ...(eligible ? {} : { reason: rec ? 'outdated_policy' : 'missing' }),
        }),
      });
      return;
    }

    if (url.includes('/api/eligibility/accept')) {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(route.request().postData() || '{}') as Record<string, unknown>;
      } catch {
        body = {};
      }
      acceptPayloads.push(body);
      if (failEligibilityAccept) {
        await route.fulfill({
          status: 503,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Unable to save your eligibility confirmation right now. Please try again.',
            errorCode: 'eligibility_persistence_unavailable',
            retryable: true,
          }),
        });
        return;
      }
      if (body.ageConfirmed !== true || body.termsAccepted !== true) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'You must confirm age eligibility and accept the Terms of Use and Privacy Policy.',
            errorCode: 'eligibility_validation_failed',
          }),
        });
        return;
      }
      if (
        typeof body.termsVersion !== 'string' ||
        !body.termsVersion.trim() ||
        typeof body.privacyVersion !== 'string' ||
        !body.privacyVersion.trim()
      ) {
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'Explicit termsVersion and privacyVersion are required.',
            errorCode: 'eligibility_version_required',
          }),
        });
        return;
      }
      if (
        body.termsVersion !== requiredTermsVersion ||
        body.privacyVersion !== requiredPrivacyVersion
      ) {
        await route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: 'The Terms of Use or Privacy Policy has been updated. Please review and accept the latest version.',
            errorCode: 'eligibility_version_mismatch',
            requiredTermsVersion,
            requiredPrivacyVersion,
          }),
        });
        return;
      }

      const nowIso = new Date().toISOString();
      acceptedRecords.set(uid, {
        termsVersion: requiredTermsVersion,
        privacyVersion: requiredPrivacyVersion,
        acceptedAt: nowIso,
      });
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          eligible: true,
          scope: 'user',
          termsVersion: requiredTermsVersion,
          privacyVersion: requiredPrivacyVersion,
          minimumAge: MINIMUM_AGE_REQUIREMENT,
          acceptedAt: nowIso,
          expiresAt: null,
        }),
      });
      return;
    }

    await route.fallback();
  });

  return {
    setExpiredTokens(val: boolean) {
      expiredTokens = val;
    },
    getActiveAccount() {
      return activeAccount;
    },
    setActiveAccount(acc: MockAuthAccount | null) {
      activeAccount = acc;
    },
    firestore,
    eligibility: {
      setAccepted(
        uid: string,
        record: { termsVersion: string; privacyVersion: string; acceptedAt?: string } | null
      ) {
        if (!record) {
          acceptedRecords.delete(uid);
        } else {
          acceptedRecords.set(uid, {
            termsVersion: record.termsVersion,
            privacyVersion: record.privacyVersion,
            acceptedAt: record.acceptedAt ?? new Date().toISOString(),
          });
        }
      },
      setRequiredVersions(termsVersion: string, privacyVersion: string) {
        requiredTermsVersion = termsVersion;
        requiredPrivacyVersion = privacyVersion;
      },
      setFailStatus(val: boolean) {
        failEligibilityStatus = val;
      },
      setFailAccept(val: boolean) {
        failEligibilityAccept = val;
      },
      getAcceptPayloads() {
        return [...acceptPayloads];
      },
    },
  };
}

/**
 * Acquires a real server-issued opaque guest eligibility header via `POST /api/eligibility/accept`
 * for direct API checks or auth-stripped E2E test routes.
 */
export async function acquireLocalGuestEligibilityHeaders(
  request: APIRequestContext
): Promise<Record<string, string>> {
  const res = await request.post('/api/eligibility/accept', {
    data: {
      ageConfirmed: true,
      termsAccepted: true,
      termsVersion: CURRENT_TERMS_VERSION,
      privacyVersion: CURRENT_PRIVACY_VERSION,
    },
  });
  expect(res.status(), 'Guest eligibility accept should succeed').toBe(200);
  const body = (await res.json()) as { guestToken?: string };
  expect(typeof body.guestToken).toBe('string');
  expect(body.guestToken!.length).toBeGreaterThanOrEqual(32);
  return { [ELIGIBILITY_TOKEN_HEADER]: body.guestToken! };
}

export async function signInViaAuthModal(page: Page, account: MockAuthAccount) {
  const signInBtn = page.getByRole('banner').getByRole('button', { name: 'Sign In' });
  await expect(signInBtn).toBeVisible({ timeout: 15_000 });
  await signInBtn.click();

  const authDialog = page.getByRole('dialog', {
    name: /Sign In to Sync & Verify|Create Operator Account/i,
  });
  await expect(authDialog).toBeVisible();
  await authDialog.getByRole('button', { name: 'Sign In', exact: true }).click();
  await authDialog.getByLabel('Email Address').fill(account.email);
  await authDialog.getByLabel('Password').fill('TestPass123!');
  await authDialog.getByRole('button', { name: 'Sign In with Email' }).click();

  await expect(authDialog).toBeHidden({ timeout: 15_000 });
  await expect(
    page.getByRole('banner').getByRole('button', { name: new RegExp(account.displayName, 'i') })
  ).toBeVisible({ timeout: 15_000 });
}

export async function signOutFromHeader(page: Page) {
  const signOutBtn = page.getByRole('banner').getByRole('button', { name: 'Sign out' });
  await expect(signOutBtn).toBeVisible({ timeout: 10_000 });
  await signOutBtn.click();
  await expect(
    page.getByRole('banner').getByRole('button', { name: 'Sign In' })
  ).toBeVisible({ timeout: 15_000 });
}

export async function completeEligibilityGate(page: Page) {
  const checking = page.getByTestId('eligibility-checking-screen');
  await expect(checking).toBeHidden({ timeout: 15_000 });

  const gate = page.getByTestId('eligibility-gate-screen');
  const homeHeading = page.getByRole('heading', { name: 'Think Like a Defender.' });
  const nav = page.getByRole('navigation', { name: 'Primary navigation' });

  await expect(gate.or(homeHeading).or(nav).first()).toBeVisible({ timeout: 15_000 });

  if (await gate.isVisible()) {
    const ageCheckbox = page.getByTestId('eligibility-age-checkbox');
    const termsCheckbox = page.getByTestId('eligibility-terms-checkbox');
    const continueBtn = page.getByTestId('eligibility-continue-btn');
    if (!(await ageCheckbox.isChecked())) {
      await ageCheckbox.click();
    }
    if (!(await termsCheckbox.isChecked())) {
      await termsCheckbox.click();
    }
    await expect(continueBtn).toBeEnabled();
    await continueBtn.click();
    await expect(gate).toBeHidden({ timeout: 15_000 });
  }
}

export function createSelectionDynamicScenario(overrides?: {
  challengeId?: string;
  sessionId?: string;
  title?: string;
  difficulty?: 'Easy' | 'Medium' | 'Hard' | 'Expert';
  domain?: string;
  incidentId?: string;
  isReplay?: boolean;
  hintsRevealed?: number;
  revealedHints?: string[];
  attemptsUsed?: number;
}) {
  const challengeId = overrides?.challengeId ?? '11111111-2222-4333-8444-555555555555';
  const sessionId = overrides?.sessionId ?? 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const difficulty = overrides?.difficulty ?? 'Medium';
  const title =
    overrides?.title ?? 'Perimeter ACL Shadowing & Unauthorized TACACS+ Fallback';
  const hintsRevealed = overrides?.hintsRevealed ?? 0;
  const attemptsUsed = overrides?.attemptsUsed ?? 0;

  return {
    sessionId,
    challengeId,
    incidentId: overrides?.incidentId ?? 'INC-E2E-401',
    environment: 'Enterprise Dual-Homed Edge & Core SOC',
    severity: 'High' as const,
    title,
    domain: overrides?.domain ?? 'Firewall ACL and Rule-Order Security',
    difficulty,
    briefing:
      'During a maintenance window, external scans reached management services and an unauthorized VTY login succeeded during a brief AAA outage.',
    objective:
      'Correlate the syslog entries, Cisco config, firewall ACL, packet capture, and JSON telemetry to identify the root causes and required containment actions.',
    evidence: [
      {
        id: 'ev-syslog',
        label: 'EDGE-R1 Syslog Telemetry',
        category: 'Syslog',
        formatHint: 'syslog',
        content: [
          '2026-12-10T09:14:02Z EDGE-R1 %AAA-4-SERV_UNREACH: TACACS+ server 10.10.50.10 unreachable',
          '2026-12-10T09:14:10Z FW-EDGE-01 %FW-3-DENY: Denied TCP 203.0.113.44:51200 -> 10.20.40.15:445',
          '2026-12-10T09:15:30Z EDGE-R1 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: ops_temp] [Source: 198.51.100.22] [method: none]',
        ].join('\n'),
      },
      {
        id: 'ev-config',
        label: 'EDGE-R1 Running Config',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config',
        content: [
          'hostname EDGE-R1',
          'aaa new-model',
          'aaa authentication login default group tacacs+ none',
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
        {
          id: 'wan',
          label: 'WAN Uplink',
          type: 'segment',
          ipOrCidr: '198.51.100.0/24',
          evidenceIds: ['ev-pcap', 'ev-acl'],
        },
        {
          id: 'edge',
          label: 'EDGE-R1',
          type: 'router',
          ipOrCidr: '192.0.2.1/30',
          evidenceIds: ['ev-syslog', 'ev-config'],
        },
        {
          id: 'aaa',
          label: 'CORP-ISE-01',
          type: 'server',
          ipOrCidr: '10.10.50.10/32',
          evidenceIds: ['ev-syslog'],
        },
      ],
      links: [
        { from: 'wan', to: 'edge', label: 'Gi0/0', protocol: 'TCP/22,443' },
        { from: 'edge', to: 'aaa', label: 'Mgmt', protocol: 'TACACS+/49' },
      ],
    },
    investigationFields: [
      {
        id: 'root_cause',
        label: 'Primary Root Cause',
        prompt: 'Select the primary vulnerability that allowed unauthorized VTY access.',
        type: 'single_select' as const,
        weight: 50,
        required: true,
        expectedSelectionCount: 1,
        options: [
          {
            id: 'opt_aaa_acl',
            label: 'AAA login fallback set to "none" combined with WAN-IN permitting TCP/22 from any',
          },
          {
            id: 'opt_https_leak',
            label: 'HTTPS rule 20 exposed the TACACS+ database directly to 198.51.100.22',
          },
          {
            id: 'opt_smb_flood',
            label: 'Denied SMB probe on TCP/445 forced EDGE-R1 to reboot into recovery mode',
          },
        ],
      },
      {
        id: 'remediation_actions',
        label: 'Required Remediation Actions',
        prompt: 'Select ALL actions required to remediate the exposure safely.',
        type: 'multi_select' as const,
        weight: 50,
        required: true,
        expectedSelectionCount: 2,
        options: [
          {
            id: 'opt_local_fallback',
            label: 'Replace AAA fallback "none" with "local" break-glass authentication',
          },
          {
            id: 'opt_restrict_ssh',
            label: 'Restrict WAN-IN rule 10 SSH access to trusted management VPN CIDRs',
          },
          {
            id: 'opt_disable_443',
            label: 'Delete rule 20 and block all outbound HTTPS TCP/443 traffic',
          },
        ],
      },
    ],
    hintsTotal: 3,
    hintsRevealed,
    revealedHints: overrides?.revealedHints ?? [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxScore: 1000,
    attemptsUsed,
    maxAttempts: 3,
    attemptsRemaining: Math.max(0, 3 - attemptsUsed),
    generatedAt: '2026-12-10T09:00:00.000Z',
    savedToLibrary: true,
    isReplay: Boolean(overrides?.isReplay),
    unrankedPractice: Boolean(overrides?.isReplay),
  };
}

export async function installAiAssistantMock(
  page: Page,
  options?: {
    mode?: 'stream' | 'error_502' | 'error_429' | 'incomplete';
    replyText?: string;
  }
) {
  let chatCalls = 0;
  await page.route('**/api/tutor/chat', async (route: Route) => {
    chatCalls += 1;
    const mode = options?.mode ?? 'stream';

    if (mode === 'error_502') {
      await route.fulfill({
        status: 502,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'AI Assistant is temporarily unavailable. Please try again shortly.',
          retryable: true,
        }),
      });
      return;
    }

    if (mode === 'error_429') {
      await route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'Daily AI Assistant question quota reached. Resets at 00:00 UTC.',
          errorCode: 'tutor_quota_exceeded',
          quotaExceeded: true,
          retryable: false,
        }),
      });
      return;
    }

    if (mode === 'incomplete') {
      const sse = [
        `event: meta\ndata: ${JSON.stringify({ mode: 'active_learning', quota: { dailyUsed: 1, dailyLimit: 10, unlimitedQuota: false } })}\n\n`,
        `event: delta\ndata: ${JSON.stringify({ text: 'Partial guidance started regarding the ' })}\n\n`,
        `event: error\ndata: ${JSON.stringify({ error: 'Stream interrupted before completion. Please try again.', retryable: true })}\n\n`,
      ].join('');
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: sse,
      });
      return;
    }

    const reply =
      options?.replyText ??
      'SPF (Sender Policy Framework) verifies whether the sending IP is authorized to send email for a domain.';
    const sse = [
      `event: meta\ndata: ${JSON.stringify({ mode: 'active_learning', quota: { dailyUsed: 1, dailyLimit: 10, unlimitedQuota: false } })}\n\n`,
      `event: delta\ndata: ${JSON.stringify({ text: reply })}\n\n`,
      `event: done\ndata: ${JSON.stringify({ reply, mode: 'active_learning', quota: { dailyUsed: 1, dailyLimit: 10, unlimitedQuota: false } })}\n\n`,
    ].join('');
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      body: sse,
    });
  });

  return {
    getChatCalls: () => chatCalls,
  };
}

export async function openFloatingHints(page: Page) {
  const panel = page.locator('[data-hint-panel="true"]');
  if (await panel.isVisible()) return panel;
  const trigger = page.locator('[data-hint-floating="true"]');
  await expect(trigger).toBeVisible({ timeout: 10_000 });
  await trigger.click();
  await expect(panel).toBeVisible({ timeout: 10_000 });
  return panel;
}

export async function closeFloatingHints(page: Page) {
  const panel = page.locator('[data-hint-panel="true"]');
  if (!(await panel.isVisible())) return;
  await panel.getByRole('button', { name: 'Close hints panel' }).click();
  await expect(panel).toBeHidden();
}

export async function revealNextFloatingHint(page: Page) {
  const panel = await openFloatingHints(page);
  const revealBtn = panel.locator('[data-hint-reveal-next="true"]');
  await expect(revealBtn).toBeVisible({ timeout: 10_000 });
  await expect(revealBtn).toBeEnabled({ timeout: 5_000 });
  await revealBtn.click();
  return panel;
}

export async function assertDomAndLayoutIntegrity(page: Page, label: string) {
  const audit = await page.evaluate(() => {
    const ids = Array.from(document.querySelectorAll('[id]')).map((el) => el.id).filter(Boolean);
    const dupIds = ids.filter((id, idx) => ids.indexOf(id) !== idx);
    const interactiveSelector = 'button, [role="button"]';
    const nested: Array<{ outer: string; inner: string }> = [];
    for (const el of Array.from(document.querySelectorAll(interactiveSelector))) {
      const parentInteractive = el.parentElement?.closest(interactiveSelector);
      if (parentInteractive) {
        nested.push({
          outer: (parentInteractive.textContent || '').trim().slice(0, 60),
          inner: (el.textContent || '').trim().slice(0, 40),
        });
      }
    }
    const overflowPx =
      document.documentElement.scrollWidth - document.documentElement.clientWidth;
    return {
      dupIds: Array.from(new Set(dupIds)),
      nested,
      overflowPx,
    };
  });
  expect(audit.dupIds, `Duplicate IDs on ${label}: ${audit.dupIds.join(', ')}`).toEqual([]);
  expect(audit.nested, `Nested buttons on ${label}: ${JSON.stringify(audit.nested)}`).toEqual([]);
  expect(
    audit.overflowPx,
    `Horizontal overflow on ${label} (${audit.overflowPx}px)`
  ).toBeLessThanOrEqual(4);
}

export async function assertFloatingControlsDoNotObstruct(page: Page, targetLocatorText?: RegExp) {
  const result = await page.evaluate((targetReSource) => {
    const dock = document.querySelector<HTMLElement>('[data-floating-workspace-actions="true"]');
    if (!dock) return { dockPresent: false, obstructed: false, reason: '' };
    const dockRect = dock.getBoundingClientRect();
    if (dockRect.width === 0 || dockRect.height === 0) {
      return { dockPresent: false, obstructed: false, reason: '' };
    }
    const targetRe = targetReSource ? new RegExp(targetReSource, 'i') : null;
    if (!targetRe) {
      return {
        dockPresent: true,
        obstructed: dockRect.right > window.innerWidth + 4 || dockRect.left < -4,
        reason: 'Floating controls outside viewport bounds',
      };
    }
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('button'));
    for (const btn of buttons) {
      if (dock.contains(btn)) continue;
      if (!targetRe.test(btn.textContent || '')) continue;
      btn.scrollIntoView({ block: 'center' });
      const rect = btn.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (cy >= 0 && cy <= window.innerHeight && cx >= 0 && cx <= window.innerWidth) {
        const hit = document.elementFromPoint(cx, cy);
        if (hit && dock.contains(hit)) {
          return {
            dockPresent: true,
            obstructed: true,
            reason: `Button "${btn.textContent?.trim()}" center covered by floating controls`,
          };
        }
      }
    }
    return { dockPresent: true, obstructed: false, reason: '' };
  }, targetLocatorText?.source ?? null);

  expect(result.obstructed, result.reason).toBe(false);
}

export function buildCampaignServerSolutionMock(roomId: number) {
  return {
    incidentSummary: `Room ${String(roomId).padStart(2, '0')} official incident summary for E2E verification.`,
    rootCause: `Room ${String(roomId).padStart(2, '0')} root cause verified on server.`,
    supportingEvidence: [
      {
        evidenceId: `room-${roomId}-ev-1`,
        artifactLabel: `Room ${String(roomId).padStart(2, '0')} Primary Evidence`,
        finding: 'Confirmed indicator matching canonical rule set.',
      },
    ],
    stepByStepSolution: [
      'Correlate primary evidence artifacts.',
      'Apply containment and remediation controls.',
    ],
    containment: ['Isolate affected resource.'],
    remediation: ['Apply hardened configuration.'],
    verification: ['Confirm unauthorized access is blocked.'],
    keyTakeaways: ['Defense in Depth', 'Least Privilege'],
  };
}
