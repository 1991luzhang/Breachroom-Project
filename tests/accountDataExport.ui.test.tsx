// @vitest-environment jsdom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountProfileModal } from '../src/components/AccountProfileModal';

function makeFakeUser(overrides?: Partial<User>): User {
  return {
    uid: 'ui-export-user-01',
    email: 'operator@breachroom.test',
    emailVerified: true,
    displayName: 'OperatorOne',
    getIdToken: vi.fn(async () => 'mock-firebase-id-token'),
    ...overrides,
  } as unknown as User;
}

function makeValidExportPayload(uid = 'ui-export-user-01') {
  return {
    exportMetadata: {
      schemaVersion: '1.0',
      exportedAt: '2026-12-22T15:00:00.000Z',
      format: 'json',
    },
    dataCoverage: {
      persistenceMode: 'local-atomic',
      backendComplete: false,
      includesBrowserOnlyStorage: false,
      unavailableBackendSections: ['trainingAcademy', 'aiAssistantConversations'],
      notes: [],
    },
    account: {
      uid,
      email: 'operator@breachroom.test',
      emailVerified: true,
      authDisplayName: 'OperatorOne',
      profile: {
        firestoreProfileAvailable: false,
        customDisplayName: null,
        displayNameSource: null,
        campaignCallsign: 'OpCallsign',
        migratedLocalAt: null,
        createdAt: null,
        updatedAt: null,
      },
    },
    legalAcceptance: { record: null, currentPolicyStatus: { isCurrent: true } },
    campaign: { availableFromBackend: true, completedRooms: [] },
    trainingAcademy: { availableFromBackend: false, records: null },
    dynamicChallenges: { availableFromBackend: true, savedChallenges: [], attempts: [] },
    aiAssistantConversations: { availableFromBackend: false, threads: null },
    leaderboard: { availableFromBackend: true, entry: null },
    usageAndEntitlements: { availableFromBackend: true },
  };
}

describe('Phase 1.8 & 1.9 — AccountProfileModal Personal Data Export UI', () => {
  let createObjectUrlSpy: ReturnType<typeof vi.fn>;
  let revokeObjectUrlSpy: ReturnType<typeof vi.fn>;
  let anchorClickSpy: ReturnType<typeof vi.spyOn>;
  let lastAnchorDownload: string | null;
  let lastAnchorHref: string | null;

  beforeEach(() => {
    lastAnchorDownload = null;
    lastAnchorHref = null;
    createObjectUrlSpy = vi.fn(() => 'blob:http://localhost:3000/export-blob-123');
    revokeObjectUrlSpy = vi.fn();
    vi.stubGlobal('URL', {
      ...URL,
      createObjectURL: createObjectUrlSpy,
      revokeObjectURL: revokeObjectUrlSpy,
    });
    anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        lastAnchorDownload = this.download;
        lastAnchorHref = this.href;
      });
  });

  afterEach(() => {
    cleanup();
    anchorClickSpy.mockRestore();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('does not render for unauthenticated/guest users', () => {
    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={null}
        resolvedDisplayName="Guest"
        displayNameSource="provider"
        providerDisplayName={null}
        campaignCallsign=""
        onSignOut={vi.fn(async () => {})}
      />
    );
    expect(screen.queryByText('Download My Data')).toBeNull();
  });

  it('renders exact description and Download My Data button, shows Preparing download..., prevents duplicate clicks, and downloads JSON file', async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );
    vi.stubGlobal('fetch', fetchMock);

    const getIdToken = vi.fn(async () => 'fresh-verified-token-abc');
    const user = makeFakeUser();

    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="OperatorOne"
        displayNameSource="provider"
        providerDisplayName="OperatorOne"
        campaignCallsign="OpCallsign"
        getIdToken={getIdToken}
        onSignOut={vi.fn(async () => {})}
      />
    );

    expect(
      screen.getByText(
        'Download a copy of your account information, saved progress, challenges, and AI Assistant conversations.'
      )
    ).toBeTruthy();

    const downloadBtn = screen.getByTestId('download-my-data-btn');
    expect(downloadBtn.textContent).toContain('Download My Data');

    // Rapid double-click in same tick must initiate only ONE request
    fireEvent.click(downloadBtn);
    fireEvent.click(downloadBtn);

    await waitFor(() => {
      expect(screen.getByText('Preparing download...')).toBeTruthy();
    });
    expect((downloadBtn as HTMLButtonElement).disabled).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [calledUrl, calledInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe('/api/account/export');
    expect(calledInit.method).toBe('GET');
    expect((calledInit.headers as Record<string, string>).Authorization).toBe(
      'Bearer fresh-verified-token-abc'
    );

    const payload = makeValidExportPayload(user.uid);
    resolveFetch(
      new Response(JSON.stringify(payload), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="breachroom-data-export-2026-12-22.json"',
          'Cache-Control': 'no-store',
        },
      })
    );

    await waitFor(() => {
      expect(screen.getByText('Download My Data')).toBeTruthy();
    });
    expect((downloadBtn as HTMLButtonElement).disabled).toBe(false);
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(lastAnchorDownload).toBe('breachroom-data-export-2026-12-22.json');
    expect(lastAnchorHref).toContain('blob:');
  });

  it('displays a clear error message and never downloads a file when the export fails or returns mismatched UID', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: 'Unable to prepare your personal data export right now. Please try again.',
            errorCode: 'account_export_unavailable',
          }),
          {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          }
        )
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(makeValidExportPayload('wrong-other-user-uid')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    vi.stubGlobal('fetch', fetchMock);

    const user = makeFakeUser();
    render(
      <AccountProfileModal
        open={true}
        onClose={vi.fn()}
        user={user}
        resolvedDisplayName="OperatorOne"
        displayNameSource="provider"
        providerDisplayName="OperatorOne"
        campaignCallsign="OpCallsign"
        onSignOut={vi.fn(async () => {})}
      />
    );

    const downloadBtn = screen.getByTestId('download-my-data-btn');
    fireEvent.click(downloadBtn);

    const alertEl = await screen.findByTestId('account-data-export-error');
    expect(alertEl.textContent).toContain(
      'Unable to prepare your personal data export right now. Please try again.'
    );
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    expect(anchorClickSpy).not.toHaveBeenCalled();

    // Retry with mismatched UID response -> must also fail closed without downloading
    fireEvent.click(downloadBtn);
    await waitFor(() => {
      expect(screen.getByTestId('account-data-export-error').textContent).toContain(
        'Unable to verify the integrity of your personal data export.'
      );
    });
    expect(createObjectUrlSpy).not.toHaveBeenCalled();
    expect(anchorClickSpy).not.toHaveBeenCalled();
  });
});
