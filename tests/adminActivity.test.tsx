// @vitest-environment jsdom
import fs from 'fs';
import path from 'path';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAdminUser } from '../src/utils/admin';
import {
  buildAdminActivitySnapshot,
  type AdminActivitySnapshot,
} from '../src/utils/adminActivity';

const mockUseAuth = vi.fn();
const mockFetchSnapshot = vi.fn();
const mockFetchDetail = vi.fn();
const mockFetchMessages = vi.fn();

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
    fetchAdminTutorMessages: (uid: string, threadId: string) => mockFetchMessages(uid, threadId),
  };
});

import { AdminActivityView } from '../src/components/AdminActivityView';

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  mockUseAuth.mockReset();
  mockFetchSnapshot.mockReset();
  mockFetchDetail.mockReset();
  mockFetchMessages.mockReset();
});

describe('isAdminUser', () => {
  it('accepts only the verified administrator emails', () => {
    expect(isAdminUser({ email: '1991luzhang@gmail.com', emailVerified: true })).toBe(true);
    expect(isAdminUser({ email: '1991LUZHANG@GMAIL.COM', emailVerified: true })).toBe(true);
    expect(isAdminUser({ email: 'breachroom2026@gmail.com', emailVerified: true })).toBe(true);
    expect(isAdminUser({ email: 'BREACHROOM2026@GMAIL.COM', emailVerified: true })).toBe(true);
    expect(isAdminUser({ email: '1991luzhang@gmail.com', emailVerified: false })).toBe(false);
    expect(isAdminUser({ email: 'breachroom2026@gmail.com', emailVerified: false })).toBe(false);
    expect(isAdminUser({ email: 'other@example.com', emailVerified: true })).toBe(false);
    expect(isAdminUser(null)).toBe(false);
  });
});

describe('buildAdminActivitySnapshot', () => {
  it('aggregates Campaign, Academy, Dynamic, and AI Tutor records accurately', () => {
    const now = Date.UTC(2026, 11, 18, 12, 0, 0);
    const snapshot = buildAdminActivitySnapshot({
      nowMs: now,
      sourceMode: 'collection_group',
      rawUsers: [
        {
          uid: 'user-1',
          callsign: 'BlueTeam01',
          displayName: 'Alex Rivera',
          email: 'alex@example.com',
          createdAtMs: now - 5 * 86_400_000,
          updatedAtMs: now - 3600_000,
        },
      ],
      leaderboardByUid: new Map([['user-1', { rank: 1, score: 1500, roomsCleared: 2 }]]),
      rawRooms: [
        {
          uid: 'user-1',
          roomId: 1,
          bestScore: 800,
          bestTimeSeconds: 240,
          hintsUsed: 0,
          attempts: 1,
          outcome: 'solved',
          forfeited: false,
          completedAtMs: now - 2000,
        },
      ],
      rawAcademy: [
        {
          uid: 'user-1',
          challengeId: 'aaa-01',
          topicSlug: 'aaa-tacacs-radius',
          status: 'completed',
          completed: true,
          solutionViewed: false,
          attemptsCount: 2,
          bestScorePercent: 95,
          lastPlayedAtMs: now - 1000,
        },
      ],
      rawDynamic: [
        {
          uid: 'user-1',
          challengeId: 'dyn-1',
          title: 'BGP Hijack Triage',
          domain: 'Network Security',
          difficulty: 'Hard',
          status: 'completed',
          solved: true,
          gaveUp: false,
          bestScore: 900,
          bestScorePercent: 90,
          attemptsCount: 1,
          replayCount: 0,
          lastPlayedAtMs: now - 500,
        },
      ],
      rawTutor: [
        {
          uid: 'user-1',
          threadId: 'thread-1',
          challengeType: 'dynamic',
          challengeTitle: 'BGP Hijack Triage',
          domain: 'Network Security',
          messageCount: 4,
          lastMode: 'active_learning',
          updatedAtMs: now - 100,
        },
      ],
      warnings: [],
    });

    expect(snapshot.metrics.totalUsers).toBe(1);
    expect(snapshot.metrics.activeLast7Days).toBe(1);
    expect(snapshot.metrics.campaignCompletions).toBe(1);
    expect(snapshot.metrics.academyCompletions).toBe(1);
    expect(snapshot.metrics.academyAttempts).toBe(2);
    expect(snapshot.metrics.dynamicChallenges).toBe(1);
    expect(snapshot.metrics.dynamicCompletions).toBe(1);
    expect(snapshot.metrics.tutorThreads).toBe(1);
    expect(snapshot.metrics.tutorMessages).toBe(4);
    expect(snapshot.events).toHaveLength(4);
    expect(snapshot.events[0].mode).toBe('tutor');
    expect(snapshot.users[0].campaignRank).toBe(1);
    expect(snapshot.users[0].campaignScore).toBe(1500);
  });
});

describe('AdminActivityView', () => {
  it('blocks non-admin accounts without querying Firestore', () => {
    mockUseAuth.mockReturnValue({
      authReady: true,
      user: { uid: 'u-regular', email: 'player@example.com', emailVerified: true },
    });

    render(<AdminActivityView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);

    expect(screen.getByText('Admin access required')).toBeInTheDocument();
    expect(mockFetchSnapshot).not.toHaveBeenCalled();
  });

  it('loads activity, filters by mode, switches to Users tab, and opens user detail drawer', async () => {
    const now = Date.now();
    const snapshot: AdminActivitySnapshot = buildAdminActivitySnapshot({
      nowMs: now,
      sourceMode: 'collection_group',
      rawUsers: [
        {
          uid: 'u-1',
          callsign: 'Sentinel',
          displayName: 'Jordan Lee',
          email: 'jordan@example.com',
          createdAtMs: now - 86_400_000,
          updatedAtMs: now - 60_000,
        },
      ],
      leaderboardByUid: new Map([['u-1', { rank: 1, score: 1200, roomsCleared: 1 }]]),
      rawRooms: [
        {
          uid: 'u-1',
          roomId: 2,
          bestScore: 1200,
          bestTimeSeconds: 180,
          hintsUsed: 1,
          attempts: 1,
          outcome: 'solved',
          forfeited: false,
          completedAtMs: now - 120_000,
        },
      ],
      rawAcademy: [],
      rawDynamic: [
        {
          uid: 'u-1',
          challengeId: 'dyn-42',
          title: 'DNS Cache Poisoning',
          domain: 'DNS & PKI',
          difficulty: 'Medium',
          status: 'unfinished',
          solved: false,
          gaveUp: false,
          bestScore: 0,
          bestScorePercent: null,
          attemptsCount: 1,
          replayCount: 0,
          lastPlayedAtMs: now - 30_000,
        },
      ],
      rawTutor: [],
      warnings: [],
    });

    mockUseAuth.mockReturnValue({
      authReady: true,
      user: { uid: 'u-admin', email: '1991luzhang@gmail.com', emailVerified: true },
    });
    mockFetchSnapshot.mockResolvedValue(snapshot);
    mockFetchDetail.mockResolvedValue({
      uid: 'u-1',
      callsign: 'Sentinel',
      email: 'jordan@example.com',
      displayName: 'Jordan Lee',
      readIntelCount: 2,
      achievements: ['first_solve'],
      rooms: [
        {
          roomId: 2,
          bestScore: 1200,
          bestTimeSeconds: 180,
          hintsUsed: 1,
          attempts: 1,
          outcome: 'solved',
          forfeited: false,
          completedAtMs: now - 120_000,
        },
      ],
      academy: [],
      dynamic: [],
      tutorThreads: [],
    });

    render(<AdminActivityView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText('DNS Cache Poisoning')).toBeInTheDocument();
    });
    expect(screen.getByText('Campaign Room 2')).toBeInTheDocument();

    // Filter to Campaign only
    fireEvent.click(screen.getByRole('button', { name: 'Campaign' }));
    expect(screen.getByText('Campaign Room 2')).toBeInTheDocument();
    expect(screen.queryByText('DNS Cache Poisoning')).not.toBeInTheDocument();

    // Switch to Users tab and open detail drawer
    fireEvent.click(screen.getByRole('tab', { name: 'Users (1)' }));
    fireEvent.click(screen.getByText('Jordan Lee'));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'User activity details' })).toBeInTheDocument();
    });
    expect(mockFetchDetail).toHaveBeenCalledWith('u-1');
    expect(await screen.findByText('Room 2')).toBeInTheDocument();
  });

  it('defines strict read-only isAdmin() rules in firestore.rules', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rules).toContain("function isAdmin()");
    expect(rules).toContain("'1991luzhang@gmail.com'");
    expect(rules).toContain("'breachroom2026@gmail.com'");
    expect(rules).toContain("request.auth.token.email.lower() in [");
    expect(rules).toMatch(/match \/\{path=\*\*\}\/rooms\/\{roomId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).toMatch(/match \/\{path=\*\*\}\/academyProgress\/\{challengeId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).toMatch(/match \/\{path=\*\*\}\/savedChallenges\/\{challengeId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).toMatch(/match \/\{path=\*\*\}\/tutorThreads\/\{threadId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
  });
});
