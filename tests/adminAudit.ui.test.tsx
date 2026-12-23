// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAdminActivitySnapshot,
  type AdminActivitySnapshot,
} from '../src/utils/adminActivity';
import { reportAdminAuditEvent } from '../src/utils/adminAuditClient';

const mockUseAuth = vi.fn();
const mockFetchSnapshot = vi.fn();
const mockFetchDetail = vi.fn();

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    error: vi.fn(),
    achievement: vi.fn(),
  },
}));

vi.mock('../src/utils/adminActivity', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/adminActivity')>(
    '../src/utils/adminActivity'
  );
  return {
    ...actual,
    fetchAdminActivitySnapshot: () => mockFetchSnapshot(),
    fetchAdminUserDetail: (uid: string) => mockFetchDetail(uid),
  };
});

import { AdminActivityView } from '../src/components/AdminActivityView';

function makeSampleSnapshot(): AdminActivitySnapshot {
  const now = Date.now();
  return buildAdminActivitySnapshot({
    nowMs: now,
    sourceMode: 'collection_group',
    rawUsers: [
      {
        uid: 'uid-learner-42',
        callsign: 'BlueWatcher',
        displayName: 'Taylor Morgan',
        email: 'taylor.morgan@example.com',
        createdAtMs: now - 86_400_000,
        updatedAtMs: now - 30_000,
      },
    ],
    leaderboardByUid: new Map([['uid-learner-42', { rank: 1, score: 1100, roomsCleared: 1 }]]),
    rawRooms: [
      {
        uid: 'uid-learner-42',
        roomId: 1,
        bestScore: 1100,
        bestTimeSeconds: 150,
        hintsUsed: 0,
        attempts: 1,
        outcome: 'solved',
        forfeited: false,
        completedAtMs: now - 20_000,
      },
    ],
    rawAcademy: [],
    rawDynamic: [],
    rawTutor: [],
    warnings: [],
  });
}

beforeEach(() => {
  mockUseAuth.mockReset();
  mockFetchSnapshot.mockReset();
  mockFetchDetail.mockReset();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Phase 1.14.1 — Admin Dashboard Audit Reporting & Resilience (UI)', () => {
  it('sends allowlisted client-reported audit events on dashboard view, refresh, and user detail view without leaking PII', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ recorded: true }), { status: 202 })
    );

    const snapshot = makeSampleSnapshot();
    mockFetchSnapshot.mockResolvedValue(snapshot);
    mockFetchDetail.mockResolvedValue({
      uid: 'uid-learner-42',
      callsign: 'BlueWatcher',
      email: 'taylor.morgan@example.com',
      displayName: 'Taylor Morgan',
      readIntelCount: 1,
      achievements: [],
      rooms: [],
      academy: [],
      dynamic: [],
      tutorThreads: [],
    });

    mockUseAuth.mockReturnValue({
      authReady: true,
      user: { uid: 'uid-admin-1', email: '1991luzhang@gmail.com', emailVerified: true },
      getFreshToken: vi.fn().mockResolvedValue('mock-admin-id-token'),
    });

    render(<AdminActivityView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Campaign Room 1')).toBeInTheDocument();
    });

    // 1. Initial dashboard load audit event
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
    const [url1, init1] = fetchSpy.mock.calls[0];
    expect(url1).toBe('/api/admin/audit-events');
    expect((init1?.headers as Record<string, string>).Authorization).toBe(
      'Bearer mock-admin-id-token'
    );
    const body1 = JSON.parse(String(init1?.body));
    expect(body1).toMatchObject({
      eventType: 'admin_dashboard_viewed',
      status: 'success',
      sourceMode: 'collection_group',
    });
    expect(String(init1?.body)).not.toContain('1991luzhang@gmail.com');
    expect(String(init1?.body)).not.toContain('taylor.morgan@example.com');
    expect(String(init1?.body)).not.toContain('Taylor Morgan');

    // 2. Manual Refresh triggers admin_dashboard_refreshed
    fireEvent.click(screen.getByRole('button', { name: /Refresh/i }));
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });
    const body2 = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(body2).toMatchObject({
      eventType: 'admin_dashboard_refreshed',
      status: 'success',
      sourceMode: 'collection_group',
    });

    // 3. Opening user detail drawer triggers admin_user_detail_viewed with targetUid only
    fireEvent.click(screen.getByText('Taylor Morgan'));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'User activity details' })).toBeInTheDocument();
    });
    await waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledTimes(3);
    });
    const body3 = JSON.parse(String(fetchSpy.mock.calls[2][1]?.body));
    expect(body3).toMatchObject({
      eventType: 'admin_user_detail_viewed',
      status: 'success',
      targetUid: 'uid-learner-42',
    });
    expect(Object.keys(body3).every((k) => ['eventType', 'status', 'targetUid', 'durationMs'].includes(k))).toBe(true);
    expect(String(fetchSpy.mock.calls[2][1]?.body)).not.toContain('taylor.morgan@example.com');
    expect(String(fetchSpy.mock.calls[2][1]?.body)).not.toContain('Taylor Morgan');
  });

  it('never submits admin audit events for regular users or guests', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ recorded: true }), { status: 202 })
    );

    mockUseAuth.mockReturnValue({
      authReady: true,
      user: { uid: 'uid-regular', email: 'player@example.com', emailVerified: true },
      getFreshToken: vi.fn().mockResolvedValue('regular-token'),
    });

    render(<AdminActivityView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);

    expect(screen.getByText('Admin access required')).toBeInTheDocument();
    expect(mockFetchSnapshot).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('keeps AdminActivityView completely functional when audit endpoint fails or network throws', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network down'));

    const snapshot = makeSampleSnapshot();
    mockFetchSnapshot.mockResolvedValue(snapshot);
    mockFetchDetail.mockResolvedValue({
      uid: 'uid-learner-42',
      callsign: 'BlueWatcher',
      email: 'taylor.morgan@example.com',
      displayName: 'Taylor Morgan',
      readIntelCount: 2,
      achievements: ['first_solve'],
      rooms: [],
      academy: [],
      dynamic: [],
      tutorThreads: [],
    });

    mockUseAuth.mockReturnValue({
      authReady: true,
      user: { uid: 'uid-admin-1', email: '1991luzhang@gmail.com', emailVerified: true },
      getFreshToken: vi.fn().mockResolvedValue('mock-admin-id-token'),
    });

    render(<AdminActivityView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('Campaign Room 1')).toBeInTheDocument();
    });
    // No error banner shown due to audit logging failure
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // User detail drawer still opens cleanly
    fireEvent.click(screen.getByText('Taylor Morgan'));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'User activity details' })).toBeInTheDocument();
    });
    expect(screen.getByText(/2 intel/i)).toBeInTheDocument();

    // Direct helper call also resolves safely when token resolver throws
    await expect(
      reportAdminAuditEvent(
        { eventType: 'admin_dashboard_viewed', status: 'success' },
        async () => {
          throw new Error('Token refresh failed');
        }
      )
    ).resolves.toBeUndefined();
  });
});
