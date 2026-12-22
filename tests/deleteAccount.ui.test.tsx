// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { AccountProfileModal } from '../src/components/AccountProfileModal';
import { DeleteAccountDialog } from '../src/components/DeleteAccountDialog';
import {
  ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE,
  ACCOUNT_DELETION_IN_PROGRESS_MESSAGE,
  ACCOUNT_DELETION_SUPPORT_EMAIL,
  ACCOUNT_DELETION_UNAVAILABLE_MESSAGE,
  doesFirebaseTokenMatchUid,
  extractFirebaseIdTokenSubjectUid,
  ReauthenticationError,
} from '../src/utils/accountDeletionClient';
import {
  ANONYMIZED_GUEST_CLAIM_UID,
  beginAuthenticatedSession,
  beginSignOutCleanup,
  cleanupAccountBrowserStorage,
  getAccountScopedStorageKeys,
  GUEST_MIGRATION_CLAIMS_KEY,
  isUidStorageWriteAllowed,
  resetAccountSessionFenceForTests,
  scrubDeletedUidFromGuestMigrationLedger,
} from '../src/utils/accountSessionCleanup';
import {
  createEmptyProgress,
  getPendingGuestMigrationCandidate,
  markGuestSnapshotClaimed,
  markGuestSnapshotDismissed,
  saveProgress,
} from '../src/utils/storage';

function buildMockFirebaseJwt(
  uid: string,
  options?: { authTimeSec?: number; subOverride?: string | null; userIdOverride?: string | null }
): string {
  const authTimeSec = options?.authTimeSec ?? Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payloadObj: Record<string, unknown> = {
    auth_time: authTimeSec,
    email_verified: true,
  };
  const subVal = options?.subOverride !== undefined ? options.subOverride : uid;
  const userIdVal = options?.userIdOverride !== undefined ? options.userIdOverride : uid;
  if (subVal !== null) payloadObj.sub = subVal;
  if (userIdVal !== null) payloadObj.user_id = userIdVal;
  const payload = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${header}.${payload}.mock-signature`;
}

function createMockUser(overrides?: {
  uid?: string;
  email?: string;
  providerIds?: string[];
  authTimeSec?: number;
  token?: string;
}): User {
  const uid = overrides?.uid ?? 'uid-delete-ui-1';
  const email = overrides?.email ?? 'operator@breachroom.test';
  const providerIds = overrides?.providerIds ?? ['password'];
  const authTimeSec = overrides?.authTimeSec ?? Math.floor(Date.now() / 1000);
  const token = overrides?.token ?? buildMockFirebaseJwt(uid, { authTimeSec });

  return {
    uid,
    email,
    displayName: 'Operator One',
    emailVerified: true,
    providerData: providerIds.map((providerId) => ({
      providerId,
      uid: email,
      displayName: 'Operator One',
      email,
      phoneNumber: null,
      photoURL: null,
    })),
    getIdToken: vi.fn().mockResolvedValue(token),
    getIdTokenResult: vi.fn().mockResolvedValue({
      token,
      authTime: new Date(authTimeSec * 1000).toISOString(),
      claims: { sub: uid, user_id: uid, auth_time: authTimeSec, email_verified: true },
    }),
  } as unknown as User;
}

describe('Phase 1.12 — Delete Account UI & Security Integration', () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    sessionStorage.clear();
    resetAccountSessionFenceForTests();
  });

  afterEach(() => {
    cleanup();
    globalThis.fetch = originalFetch;
    localStorage.clear();
    sessionStorage.clear();
    resetAccountSessionFenceForTests();
  });

  it('shows Delete Account below Download My Data for authenticated users and never for guests', () => {
    const guestRender = render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={null}
        resolvedDisplayName="Guest"
        displayNameSource="provider"
        providerDisplayName={null}
        campaignCallsign=""
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );
    expect(screen.queryByTestId('account-delete-section')).toBeNull();
    expect(screen.queryByTestId('open-delete-account-btn')).toBeNull();
    guestRender.unmount();

    const user = createMockUser();
    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="Operator One"
        displayNameSource="provider"
        providerDisplayName="Operator One"
        campaignCallsign="ALPHA"
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const downloadBtn = screen.getByTestId('download-my-data-btn');
    const deleteSection = screen.getByTestId('account-delete-section');
    const deleteBtn = screen.getByTestId('open-delete-account-btn');
    expect(downloadBtn).toBeTruthy();
    expect(deleteSection).toBeTruthy();
    expect(deleteBtn.textContent).toContain('Delete Account');

    // Delete Account section must appear after Download My Data in DOM order
    expect(
      Boolean(downloadBtn.compareDocumentPosition(deleteSection) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);
  });

  it('requires exact DELETE text, sends no request on open/Cancel/Escape/backdrop, and restores focus', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const user = createMockUser();
    const onClose = vi.fn();
    render(
      <AccountProfileModal
        open={true}
        onClose={onClose}
        user={user}
        resolvedDisplayName="Operator One"
        displayNameSource="provider"
        providerDisplayName="Operator One"
        campaignCallsign="ALPHA"
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    const openBtn = screen.getByTestId('open-delete-account-btn');
    fireEvent.click(openBtn);

    const dialog = screen.getByTestId('delete-account-dialog');
    expect(dialog.getAttribute('role')).toBe('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.textContent).toContain('Anonymized security, rate-limit');
    expect(fetchMock).not.toHaveBeenCalled();

    const input = screen.getByTestId('delete-account-confirm-input') as HTMLInputElement;
    const confirmBtn = screen.getByTestId('confirm-delete-account-btn') as HTMLButtonElement;
    expect(confirmBtn.disabled).toBe(true);

    // Wrong text variations keep Confirm Delete disabled
    for (const wrong of ['delete', 'DELET', 'DELETE ', ' DELETE', 'confirm']) {
      fireEvent.change(input, { target: { value: wrong } });
      expect(confirmBtn.disabled).toBe(true);
    }

    // Exact DELETE enables button
    fireEvent.change(input, { target: { value: 'DELETE' } });
    expect(confirmBtn.disabled).toBe(false);

    // Cancel closes dialog without calling API and restores focus to trigger button
    fireEvent.click(screen.getByTestId('delete-account-cancel-btn'));
    expect(screen.queryByTestId('delete-account-dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    await waitFor(() => {
      expect(document.activeElement).toBe(openBtn);
    });

    // Escape closes dialog without calling API or closing parent AccountProfileModal
    fireEvent.click(openBtn);
    expect(screen.getByTestId('delete-account-dialog')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByTestId('delete-account-dialog')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();

    // Backdrop click closes dialog without calling API
    fireEvent.click(openBtn);
    fireEvent.mouseDown(screen.getByTestId('delete-account-dialog'));
    expect(screen.queryByTestId('delete-account-dialog')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows Download My Data and Privacy Policy links from the dialog without triggering deletion', async () => {
    const createObjectURL = vi.fn().mockReturnValue('blob:mock-export');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: createObjectURL });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: revokeObjectURL });
    const clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          exportMetadata: {
            schemaVersion: '1.0',
            exportedAt: '2026-12-22T15:00:00.000Z',
            format: 'json',
          },
          account: { uid: 'uid-delete-ui-1' },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'Content-Disposition': 'attachment; filename="breachroom-data-export.json"',
          },
        }
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const onOpenPrivacyPolicy = vi.fn();
    const user = createMockUser();
    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="Operator One"
        displayNameSource="provider"
        providerDisplayName="Operator One"
        campaignCallsign="ALPHA"
        getIdToken={vi.fn().mockResolvedValue('tok-export')}
        onOpenPrivacyPolicy={onOpenPrivacyPolicy}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('open-delete-account-btn'));
    fireEvent.click(screen.getByTestId('delete-dialog-download-data-btn'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
    });
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe('/api/account/export');

    fireEvent.click(screen.getByTestId('delete-dialog-privacy-policy-btn'));
    expect(onOpenPrivacyPolicy).toHaveBeenCalledTimes(1);
    // Deletion endpoint was never called
    expect(fetchMock.mock.calls.some((call) => String(call[0]).includes('/api/account/delete'))).toBe(
      false
    );
  });

  it('prompts Google reauthentication when recent auth is stale, sends fresh token, and handles cancel/popup-blocked', async () => {
    const staleAuthSec = Math.floor(Date.now() / 1000) - 600;
    const user = createMockUser({
      uid: 'uid-google-1',
      providerIds: ['google.com'],
      authTimeSec: staleAuthSec,
    });

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({ deleted: true, status: 'completed', completedAt: '2026-12-22T00:00:00Z' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const freshGoogleJwt = buildMockFirebaseJwt('uid-google-1');
    const reauthGoogle = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(
        new ReauthenticationError('cancelled', 'Verification was cancelled. No account data was deleted.')
      )
      .mockRejectedValueOnce(
        new ReauthenticationError(
          'popup_blocked',
          'Your browser blocked the Google verification popup. Allow popups for Breachroom and try again.'
        )
      )
      .mockResolvedValueOnce(freshGoogleJwt);

    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);

    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="Google Operator"
        displayNameSource="provider"
        providerDisplayName="Google Operator"
        campaignCallsign=""
        reauthenticateWithGoogle={reauthGoogle}
        onAccountDeleted={onAccountDeleted}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('open-delete-account-btn'));
    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    // Proactive auth_time check detects stale login -> shows Google reauth without calling backend
    await waitFor(() => {
      expect(screen.getByTestId('delete-reauth-google-btn')).toBeTruthy();
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // 1) Cancelled popup -> error shown, NO deletion request
    fireEvent.click(screen.getByTestId('delete-reauth-google-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('delete-account-reauth-error').textContent).toContain('cancelled');
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // 2) Popup blocked -> error shown, NO deletion request
    fireEvent.click(screen.getByTestId('delete-reauth-google-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('delete-account-reauth-error').textContent).toContain('blocked');
    });
    expect(fetchMock).not.toHaveBeenCalled();

    // 3) Successful Google reauth -> fresh token sent to POST /api/account/delete
    fireEvent.click(screen.getByTestId('delete-reauth-google-btn'));
    await waitFor(() => {
      expect(onAccountDeleted).toHaveBeenCalledWith('uid-google-1', undefined);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/account/delete');
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Bearer ${freshGoogleJwt}`);
    expect(headers['X-Breachroom-Eligibility-Token']).toBeUndefined();
    const parsedBody = JSON.parse(String(init.body));
    expect(parsedBody).toEqual({ confirmAccountDeletion: true });
    expect(parsedBody.uid).toBeUndefined();
  });

  it('handles 403 recent_login_required with password reauth, never sends password to backend or browser storage, and handles wrong password', async () => {
    const user = createMockUser({
      uid: 'uid-pass-1',
      providerIds: ['password'],
      authTimeSec: Math.floor(Date.now() / 1000),
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Recent sign-in required.',
            errorCode: 'recent_login_required',
            maxAuthAgeSeconds: 300,
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ deleted: true, status: 'completed', completedAt: '2026-12-22T00:00:00Z' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const freshPasswordJwt = buildMockFirebaseJwt('uid-pass-1');
    const unboundWrongTokenGetter = vi.fn().mockResolvedValue(buildMockFirebaseJwt('uid-wrong-global'));
    const reauthPassword = vi
      .fn<(pw: string) => Promise<string>>()
      .mockRejectedValueOnce(
        new ReauthenticationError('invalid_credential', 'Incorrect password. Please try again.')
      )
      .mockResolvedValueOnce(freshPasswordJwt);

    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);

    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="Password User"
        displayNameSource="provider"
        providerDisplayName="Password User"
        campaignCallsign=""
        getIdToken={unboundWrongTokenGetter}
        reauthenticateWithPassword={reauthPassword}
        onAccountDeleted={onAccountDeleted}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('open-delete-account-btn'));
    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    // Server returned 403 recent_login_required -> UI transitions to password reauth panel
    await waitFor(() => {
      expect(screen.getByTestId('delete-reauth-password-input')).toBeTruthy();
    });
    // Token acquisition bound directly to confirmed user.getIdToken, never the unbound global getter
    expect(unboundWrongTokenGetter).not.toHaveBeenCalled();

    const pwInput = screen.getByTestId('delete-reauth-password-input') as HTMLInputElement;
    // Wrong password -> cleared immediately, error shown, NO second POST /api/account/delete
    fireEvent.change(pwInput, { target: { value: 'WrongSecret!1' } });
    fireEvent.click(screen.getByTestId('delete-reauth-password-btn'));
    expect(pwInput.value).toBe('');
    await waitFor(() => {
      expect(screen.getByTestId('delete-account-reauth-error').textContent).toContain(
        'Incorrect password'
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Correct password -> fresh token sent, password NEVER in request body or browser storage
    fireEvent.change(pwInput, { target: { value: 'SuperSecretPass!2026' } });
    fireEvent.click(screen.getByTestId('delete-reauth-password-btn'));
    expect(pwInput.value).toBe('');

    await waitFor(() => {
      expect(onAccountDeleted).toHaveBeenCalledWith('uid-pass-1', undefined);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondInit = fetchMock.mock.calls[1]?.[1] as RequestInit;
    expect((secondInit.headers as Record<string, string>).Authorization).toBe(
      `Bearer ${freshPasswordJwt}`
    );
    expect(String(secondInit.body)).not.toContain('SuperSecretPass!2026');
    expect(JSON.stringify(localStorage)).not.toContain('SuperSecretPass!2026');
    expect(JSON.stringify(sessionStorage)).not.toContain('SuperSecretPass!2026');
  });

  it('prevents duplicate submissions on rapid repeated clicks and displays required processing text', async () => {
    let resolveResponse!: (res: Response) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveResponse = resolve;
        })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const user = createMockUser();
    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);
    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="Operator One"
        displayNameSource="provider"
        providerDisplayName="Operator One"
        campaignCallsign=""
        onAccountDeleted={onAccountDeleted}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('open-delete-account-btn'));
    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });

    const confirmBtn = screen.getByTestId('confirm-delete-account-btn');
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(screen.getByTestId('delete-account-processing-banner').textContent).toContain(
        ACCOUNT_DELETION_IN_PROGRESS_MESSAGE
      );
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Escape cannot dismiss while request is actively in flight
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByTestId('delete-account-dialog')).toBeTruthy();

    resolveResponse(
      new Response(JSON.stringify({ deleted: true, status: 'completed' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );
    await waitFor(() => {
      expect(onAccountDeleted).toHaveBeenCalledTimes(1);
    });
  });

  it('handles 503 account_deletion_unavailable, 409 in_progress, retryable partial failures, 401/non-retryable failures, and network unknown outcome', async () => {
    const user = createMockUser();
    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);

    const fetchMock = vi
      .fn()
      // 1) 503 account_deletion_unavailable (ACCOUNT_DELETION_ENABLED=false)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Account deletion is not enabled in this environment.',
            errorCode: 'account_deletion_unavailable',
            retryable: false,
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 2) 409 account_deletion_in_progress
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Account deletion is already in progress.',
            errorCode: 'account_deletion_in_progress',
            retryable: true,
            retryAfterSeconds: 30,
          }),
          { status: 409, headers: { 'Content-Type': 'application/json', 'Retry-After': '30' } }
        )
      )
      // 3) 503 account_deletion_incomplete (partial deletion - retryable)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Some data remains.',
            errorCode: 'account_deletion_incomplete',
            retryable: true,
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 4) 503 account_deletion_auth_failed (retryable)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Auth deletion failed.',
            errorCode: 'account_deletion_auth_failed',
            retryable: true,
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 5) 429 rate_limit_exceeded (retryable)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Rate limited.',
            errorCode: 'rate_limit_exceeded',
            retryable: true,
            retryAfterSeconds: 60,
          }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '60' } }
        )
      )
      // 6) 401 unauthorized (non-retryable)
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: 'Invalid or expired authentication token.' }),
          { status: 401, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 7) 403 non-retryable failure
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Guest sessions do not have an account to delete.',
            errorCode: 'guest_account_not_supported',
            retryable: false,
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        )
      )
      // 8) Network error -> unknown outcome
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));

    globalThis.fetch = fetchMock as unknown as typeof fetch;

    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="Operator One"
        displayNameSource="provider"
        providerDisplayName="Operator One"
        campaignCallsign=""
        onAccountDeleted={onAccountDeleted}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('open-delete-account-btn'));
    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });

    // 1) 503 unavailable
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));
    await waitFor(() => {
      const banner = screen.getByTestId('delete-account-unavailable-banner');
      expect(banner.textContent).toContain(ACCOUNT_DELETION_UNAVAILABLE_MESSAGE);
      expect(banner.textContent).toContain(ACCOUNT_DELETION_SUPPORT_EMAIL);
    });
    expect(onAccountDeleted).not.toHaveBeenCalled();

    // 2) 409 in_progress
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));
    await waitFor(() => {
      const banner = screen.getByTestId('delete-account-status-in_progress');
      expect(banner.textContent).toContain('already in progress');
      expect(banner.textContent).toContain('30 seconds');
    });
    expect(screen.getByTestId('delete-account-retry-btn')).toBeTruthy();

    // 3) 503 account_deletion_incomplete -> manual Retry button, never claims intact
    fireEvent.click(screen.getByTestId('delete-account-retry-btn'));
    await waitFor(() => {
      const banner = screen.getByTestId('delete-account-status-retryable_failure');
      expect(banner.textContent).toContain('Account deletion started');
      expect(banner.textContent?.toLowerCase()).not.toContain('no account data was modified');
    });
    expect(screen.getByTestId('delete-account-retry-btn')).toBeTruthy();

    // 4) 503 account_deletion_auth_failed -> manual Retry button
    fireEvent.click(screen.getByTestId('delete-account-retry-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('delete-account-status-retryable_failure').textContent).toContain(
        'sign-in account failed'
      );
    });

    // 5) 429 rate limit
    fireEvent.click(screen.getByTestId('delete-account-retry-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('delete-account-status-retryable_failure').textContent).toContain(
        'Too many account deletion requests'
      );
    });

    // 6) 401 unauthorized -> no Retry button, no auto-retry
    fireEvent.click(screen.getByTestId('delete-account-retry-btn'));
    await waitFor(() => {
      expect(
        screen.getByTestId('delete-account-status-non_retryable_failure').textContent
      ).toContain('no longer valid');
    });
    expect(screen.queryByTestId('delete-account-retry-btn')).toBeNull();

    // 7) 403 non-retryable
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));
    await waitFor(() => {
      expect(
        screen.getByTestId('delete-account-status-non_retryable_failure').textContent
      ).toContain('Guest sessions do not have an account to delete');
    });
    expect(screen.queryByTestId('delete-account-retry-btn')).toBeNull();

    // 8) Network failure -> unknown outcome warning, never false success
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('delete-account-status-network_unknown').textContent).toContain(
        'final status of your account is unknown'
      );
    });
    expect(onAccountDeleted).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(8);
  });

  it('ignores stale deletion response after session/account switch so Account B is never signed out', async () => {
    let resolveFirstFetch!: (res: Response) => void;
    const fetchMock = vi.fn().mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFirstFetch = resolve;
        })
    );
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    let sessionEpoch = 1;
    const userA = createMockUser({ uid: 'uid-account-a', email: 'a@breachroom.test' });
    const userB = createMockUser({ uid: 'uid-account-b', email: 'b@breachroom.test' });
    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);

    const { rerender } = render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={userA}
        resolvedDisplayName="Account A"
        displayNameSource="provider"
        providerDisplayName="Account A"
        campaignCallsign=""
        getAuthSessionEpoch={() => sessionEpoch}
        onAccountDeleted={onAccountDeleted}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    fireEvent.click(screen.getByTestId('open-delete-account-btn'));
    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    // Simulate switching to Account B before Account A's deletion request resolves
    sessionEpoch = 2;
    rerender(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={userB}
        resolvedDisplayName="Account B"
        displayNameSource="provider"
        providerDisplayName="Account B"
        campaignCallsign=""
        getAuthSessionEpoch={() => sessionEpoch}
        onAccountDeleted={onAccountDeleted}
        onSignOut={vi.fn().mockResolvedValue(undefined)}
      />
    );

    resolveFirstFetch(
      new Response(JSON.stringify({ deleted: true, status: 'completed' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    await new Promise((r) => setTimeout(r, 30));
    expect(onAccountDeleted).not.toHaveBeenCalled();
  });

  it('cleans up deleted Account A browser caches while preserving Account B data, guest data, guest eligibility, and global preferences', () => {
    const uidA = 'uid-deleted-alpha';
    const uidB = 'uid-preserved-bravo';

    for (const key of getAccountScopedStorageKeys(uidA)) {
      localStorage.setItem(key, JSON.stringify({ secret: 'alpha-only' }));
    }

    for (const key of getAccountScopedStorageKeys(uidB)) {
      localStorage.setItem(key, JSON.stringify({ secret: 'bravo-safe' }));
    }
    localStorage.setItem('breachroom_ui_settings_v1', JSON.stringify({ theme: 'dark', muted: true }));
    localStorage.setItem('breachroom_progress_v2:guest', JSON.stringify({ xp: 250 }));
    sessionStorage.setItem('breachroom_guest_eligibility_v1', 'guest-token-preserved');

    const result = beginSignOutCleanup(uidA, { reason: 'account_deleted', broadcast: false });
    expect(result.ok).toBe(true);
    expect(isUidStorageWriteAllowed(uidA)).toBe(false);

    // All Account A keys removed
    for (const key of getAccountScopedStorageKeys(uidA)) {
      expect(localStorage.getItem(key)).toBeNull();
    }

    // Account B keys, global preferences, guest progress, and guest eligibility untouched
    for (const key of getAccountScopedStorageKeys(uidB)) {
      expect(localStorage.getItem(key)).toBe(JSON.stringify({ secret: 'bravo-safe' }));
    }
    expect(localStorage.getItem('breachroom_ui_settings_v1')).toBe(
      JSON.stringify({ theme: 'dark', muted: true })
    );
    expect(localStorage.getItem('breachroom_progress_v2:guest')).toBe(JSON.stringify({ xp: 250 }));
    expect(sessionStorage.getItem('breachroom_guest_eligibility_v1')).toBe(
      'guest-token-preserved'
    );

    // Secondary cleanup reports failure cleanly if storage throws without crashing
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('Quota / Storage denied');
    });
    const failedSweep = cleanupAccountBrowserStorage(uidA);
    expect(failedSweep.ok).toBe(false);
    expect(failedSweep.failedKeys.length).toBeGreaterThan(0);
    removeSpy.mockRestore();
  });

  it('scrubs deleted UID from guest migration ledger, preserves anti-replay protection and other users/guest records, does not create missing ledger, and leaves ledger intact on normal sign-out', () => {
    const deletedUid = 'uid-deleted-ledger-a';
    const otherUidB = 'uid-keep-ledger-b';
    const otherUidC = 'uid-keep-ledger-c';

    // 1) Does NOT create a migration ledger when none exists
    expect(localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY)).toBeNull();
    const emptyRes = scrubDeletedUidFromGuestMigrationLedger(deletedUid);
    expect(emptyRes).toEqual({ ok: true, modified: false });
    expect(localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY)).toBeNull();

    // 2) Seed guest progress, have deletedUid claim snapshot, and add otherUidB/otherUidC to dismissedByUids
    const guestProg = createEmptyProgress(null);
    guestProg.readIntelIds = ['intel-1'];
    saveProgress(guestProg, null);
    markGuestSnapshotClaimed('gs_anti_replay_snap_01', deletedUid);
    markGuestSnapshotDismissed('gs_anti_replay_snap_01', otherUidB);
    markGuestSnapshotDismissed('gs_anti_replay_snap_01', otherUidC);

    const beforeRaw = localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY)!;
    const beforeParsed = JSON.parse(beforeRaw) as {
      snapshotId: string;
      claimedByUid: string | null;
      claimedAt: string | null;
      dismissedByUids: string[];
    };
    expect(beforeParsed.claimedByUid).toBe(deletedUid);
    expect(beforeParsed.dismissedByUids).toEqual([deletedUid, otherUidB, otherUidC]);

    // 3) Normal sign-out MUST NOT modify the migration ledger
    beginSignOutCleanup(deletedUid, { reason: 'user_sign_out', broadcast: false });
    beginSignOutCleanup(deletedUid, { reason: 'account_switch', nextUid: otherUidB, broadcast: false });
    expect(localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY)).toBe(beforeRaw);

    // 4) Authoritative account_deleted cleanup scrubs deletedUid and anonymizes claimedByUid
    const delCleanup = beginSignOutCleanup(deletedUid, {
      reason: 'account_deleted',
      broadcast: false,
    });
    expect(delCleanup.ok).toBe(true);

    const afterRaw = localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY)!;
    expect(afterRaw).not.toContain(deletedUid);
    const afterParsed = JSON.parse(afterRaw) as {
      snapshotId: string;
      claimedByUid: string | null;
      claimedAt: string | null;
      dismissedByUids: string[];
    };
    expect(afterParsed.snapshotId).toBe('gs_anti_replay_snap_01');
    expect(afterParsed.claimedAt).toBe(beforeParsed.claimedAt);
    expect(afterParsed.claimedByUid).toBe(ANONYMIZED_GUEST_CLAIM_UID);
    expect(afterParsed.dismissedByUids).toEqual([otherUidB, otherUidC]);

    // 5) Anti-replay protection remains effective for that claimed snapshot!
    localStorage.setItem(
      'breachroom_progress_v2:guest',
      JSON.stringify({ ...guestProg, readIntelIds: ['intel-1'] })
    );
    expect(getPendingGuestMigrationCandidate('uid-brand-new', false)).toBeNull();

    // 6) When another user (otherUidB) owns claimedByUid, deleting deletedUid leaves otherUidB's claim and guest progress completely unchanged
    const otherOwnedLedger = {
      snapshotId: 'gs_other_user_snap_02',
      claimedByUid: otherUidB,
      claimedAt: '2026-12-22T08:30:00.000Z',
      dismissedByUids: [otherUidB, otherUidC],
    };
    localStorage.setItem(GUEST_MIGRATION_CLAIMS_KEY, JSON.stringify(otherOwnedLedger));
    const untouchedGuestProgress = localStorage.getItem('breachroom_progress_v2:guest');

    const noOpResult = scrubDeletedUidFromGuestMigrationLedger(deletedUid);
    expect(noOpResult).toEqual({ ok: true, modified: false });
    expect(JSON.parse(localStorage.getItem(GUEST_MIGRATION_CLAIMS_KEY)!)).toEqual(otherOwnedLedger);
    expect(localStorage.getItem('breachroom_progress_v2:guest')).toBe(untouchedGuestProgress);
  });

  it('handles malformed JSON and restricted browser storage in guest migration ledger cleanup without crashing and reports failedKeys', () => {
    const uid = 'uid-storage-failure-test';

    // 1) Malformed JSON does not crash and marks cleanup ok: false
    localStorage.setItem(GUEST_MIGRATION_CLAIMS_KEY, '{corrupt_json');
    const corruptCleanup = beginSignOutCleanup(uid, {
      reason: 'account_deleted',
      broadcast: false,
    });
    expect(corruptCleanup.ok).toBe(false);
    expect(corruptCleanup.failedKeys).toContain(GUEST_MIGRATION_CLAIMS_KEY);

    // 2) Non-object JSON array does not crash and marks ok: false
    localStorage.setItem(GUEST_MIGRATION_CLAIMS_KEY, '["unexpected"]');
    expect(scrubDeletedUidFromGuestMigrationLedger(uid)).toEqual({ ok: false, modified: false });

    // 3) Storage write failure (QuotaExceededError / SecurityError) when scrubbing UID
    localStorage.setItem(
      GUEST_MIGRATION_CLAIMS_KEY,
      JSON.stringify({
        snapshotId: 'gs_quota_1',
        claimedByUid: uid,
        claimedAt: '2026-12-22T00:00:00.000Z',
        dismissedByUids: [uid],
      })
    );
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    const quotaCleanup = beginSignOutCleanup(uid, {
      reason: 'account_deleted',
      broadcast: false,
    });
    expect(quotaCleanup.ok).toBe(false);
    expect(quotaCleanup.failedKeys).toContain(GUEST_MIGRATION_CLAIMS_KEY);
    setItemSpy.mockRestore();

    // 4) Storage getItem throwing SecurityError
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    expect(scrubDeletedUidFromGuestMigrationLedger(uid)).toEqual({ ok: false, modified: false });
    getItemSpy.mockRestore();
  });

  it('prevents POST /api/account/delete entirely when acquired or reauthenticated tokens have a mismatched or invalid subject UID', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    // Validate JWT subject helper edge cases
    const validJwt = buildMockFirebaseJwt('uid-valid-subject');
    expect(extractFirebaseIdTokenSubjectUid(validJwt)).toBe('uid-valid-subject');
    expect(doesFirebaseTokenMatchUid(validJwt, 'uid-valid-subject')).toBe(true);
    expect(doesFirebaseTokenMatchUid(validJwt, 'uid-other')).toBe(false);
    expect(doesFirebaseTokenMatchUid('not-a-jwt', 'uid-valid-subject')).toBe(false);
    expect(
      extractFirebaseIdTokenSubjectUid(
        buildMockFirebaseJwt('uid-a', { subOverride: 'uid-a', userIdOverride: 'uid-b' })
      )
    ).toBeNull();

    // 1) Initial getIdToken returns a JWT belonging to a different account -> zero fetch calls, account-changed message shown
    const mismatchedUser = createMockUser({
      uid: 'uid-confirmed-a',
      token: buildMockFirebaseJwt('uid-intruder-b'),
    });
    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);

    const firstView = render(
      <DeleteAccountDialog
        open={true}
        user={mismatchedUser}
        onAccountDeleted={onAccountDeleted}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    await waitFor(() => {
      expect(
        screen.getByTestId('delete-account-status-non_retryable_failure').textContent
      ).toContain(ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAccountDeleted).not.toHaveBeenCalled();
    firstView.unmount();

    // 2) Stale login -> Google reauth returns a JWT for a different account -> zero fetch calls, account-changed message shown
    const staleGoogleUser = createMockUser({
      uid: 'uid-confirmed-google-a',
      providerIds: ['google.com'],
      authTimeSec: Math.floor(Date.now() / 1000) - 600,
    });
    const mismatchedGoogleReauth = vi
      .fn<() => Promise<string>>()
      .mockResolvedValue(buildMockFirebaseJwt('uid-different-google-b'));

    render(
      <DeleteAccountDialog
        open={true}
        user={staleGoogleUser}
        reauthenticateWithGoogle={mismatchedGoogleReauth}
        onAccountDeleted={onAccountDeleted}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('delete-reauth-google-btn')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('delete-reauth-google-btn'));

    await waitFor(() => {
      expect(
        screen.getByTestId('delete-account-status-non_retryable_failure').textContent
      ).toContain(ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAccountDeleted).not.toHaveBeenCalled();
  });

  it('aborts without calling POST /api/account/delete and displays account-changed message when switching from Account A to Account B during token acquisition or password reauthentication', async () => {
    const fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const onAccountDeleted = vi.fn().mockResolvedValue(undefined);

    // Scenario A: Account switches from A to B while Account A's user.getIdToken(false) is pending
    let sessionEpoch = 10;
    beginAuthenticatedSession('uid-switch-a');

    let resolveTokenA!: (token: string) => void;
    const userA = createMockUser({ uid: 'uid-switch-a', email: 'a@breachroom.test' });
    const userB = createMockUser({ uid: 'uid-switch-b', email: 'b@breachroom.test' });
    (userA.getIdToken as ReturnType<typeof vi.fn>).mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolveTokenA = resolve;
        })
    );

    const viewA = render(
      <DeleteAccountDialog
        open={true}
        user={userA}
        getAuthSessionEpoch={() => sessionEpoch}
        onAccountDeleted={onAccountDeleted}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    await waitFor(() => {
      expect(userA.getIdToken).toHaveBeenCalledTimes(1);
    });

    // Switch active session to Account B BEFORE Account A's getIdToken resolves
    sessionEpoch = 11;
    beginAuthenticatedSession('uid-switch-b');
    resolveTokenA(buildMockFirebaseJwt('uid-switch-a'));

    await waitFor(() => {
      expect(
        screen.getByTestId('delete-account-status-non_retryable_failure').textContent
      ).toContain(ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(userB.getIdToken).not.toHaveBeenCalled();
    expect(onAccountDeleted).not.toHaveBeenCalled();
    viewA.unmount();

    // Scenario B: Account switches from A to B while password reauthentication is awaiting completion
    sessionEpoch = 20;
    beginAuthenticatedSession('uid-reauth-switch-a');
    const staleUserA = createMockUser({
      uid: 'uid-reauth-switch-a',
      providerIds: ['password'],
      authTimeSec: Math.floor(Date.now() / 1000) - 600,
    });

    let resolvePasswordReauth!: (token: string) => void;
    const reauthPassword = vi.fn().mockImplementation(
      () =>
        new Promise<string>((resolve) => {
          resolvePasswordReauth = resolve;
        })
    );

    render(
      <DeleteAccountDialog
        open={true}
        user={staleUserA}
        getAuthSessionEpoch={() => sessionEpoch}
        reauthenticateWithPassword={reauthPassword}
        onAccountDeleted={onAccountDeleted}
        onClose={vi.fn()}
      />
    );

    fireEvent.change(screen.getByTestId('delete-account-confirm-input'), {
      target: { value: 'DELETE' },
    });
    fireEvent.click(screen.getByTestId('confirm-delete-account-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('delete-reauth-password-input')).toBeTruthy();
    });

    fireEvent.change(screen.getByTestId('delete-reauth-password-input'), {
      target: { value: 'ValidPassword!1' },
    });
    fireEvent.click(screen.getByTestId('delete-reauth-password-btn'));

    await waitFor(() => {
      expect(reauthPassword).toHaveBeenCalledWith('ValidPassword!1', {
        expectedUid: 'uid-reauth-switch-a',
        expectedEpoch: 20,
        targetUser: staleUserA,
      });
    });

    // Switch active account to Account B while password reauthentication is in flight
    sessionEpoch = 21;
    beginAuthenticatedSession('uid-switch-b');
    resolvePasswordReauth(buildMockFirebaseJwt('uid-reauth-switch-a'));

    await waitFor(() => {
      expect(
        screen.getByTestId('delete-account-status-non_retryable_failure').textContent
      ).toContain(ACCOUNT_DELETION_ACCOUNT_CHANGED_MESSAGE);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(onAccountDeleted).not.toHaveBeenCalled();
  });
});
