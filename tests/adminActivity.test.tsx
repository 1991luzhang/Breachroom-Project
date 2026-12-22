// @vitest-environment jsdom
import fs from 'fs';
import path from 'path';
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isAdminUser } from '../src/utils/admin';
import {
  ADMIN_PRIVACY_NOTICE,
  buildAdminActivitySnapshot,
  type AdminActivitySnapshot,
} from '../src/utils/adminActivity';
import {
  ACADEMY_ACTIVITY_ALLOWED_KEYS,
  buildAcademyActivityMetadataFields,
} from '../src/utils/academySync';
import {
  DYNAMIC_ACTIVITY_ALLOWED_KEYS,
  buildDynamicActivityMetadataFields,
} from '../src/utils/firestoreSync';
import { createEmptyAcademyProgress } from '../shared/academy';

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

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  mockUseAuth.mockReset();
  mockFetchSnapshot.mockReset();
  mockFetchDetail.mockReset();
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
  it('aggregates Campaign, Academy metadata, Dynamic metadata, and AI Tutor metadata accurately and tracks unindexed users', () => {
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
        {
          uid: 'user-legacy',
          callsign: 'LegacyAnalyst',
          displayName: 'Sam Patel',
          email: 'sam@example.com',
          createdAtMs: now - 30 * 86_400_000,
          updatedAtMs: now - 10 * 86_400_000,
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

    expect(snapshot.metrics.totalUsers).toBe(2);
    expect(snapshot.metrics.activeLast7Days).toBe(1);
    expect(snapshot.metrics.campaignCompletions).toBe(1);
    expect(snapshot.metrics.academyCompletions).toBe(1);
    expect(snapshot.metrics.academyAttempts).toBe(2);
    expect(snapshot.metrics.dynamicChallenges).toBe(1);
    expect(snapshot.metrics.dynamicCompletions).toBe(1);
    expect(snapshot.metrics.tutorThreads).toBe(1);
    expect(snapshot.metrics.tutorMessages).toBe(4);
    expect(snapshot.metrics.usersWithoutAcademyMetadata).toBe(1);
    expect(snapshot.metrics.usersWithoutDynamicMetadata).toBe(1);
    expect(snapshot.events).toHaveLength(4);
    expect(snapshot.events[0].mode).toBe('tutor');

    const user1 = snapshot.users.find((u) => u.uid === 'user-1')!;
    const legacy = snapshot.users.find((u) => u.uid === 'user-legacy')!;
    expect(user1.campaignRank).toBe(1);
    expect(user1.campaignScore).toBe(1500);
    expect(user1.hasAcademyMetadata).toBe(true);
    expect(user1.hasDynamicMetadata).toBe(true);
    expect(legacy.hasAcademyMetadata).toBe(false);
    expect(legacy.hasDynamicMetadata).toBe(false);
  });
});

describe('Phase 1.13 sanitized activity metadata builders', () => {
  it('buildAcademyActivityMetadataFields emits only allowlisted metadata keys and strips drafts, answers, notes, and attempts', () => {
    const base = createEmptyAcademyProgress('aaa-01', 'aaa-tacacs-radius');
    const progress = {
      ...base,
      status: 'completed' as const,
      completed: true,
      solutionViewed: false,
      attemptsCount: 2,
      bestScorePercent: 95,
      firstCompletedAt: '2026-12-18T10:00:00.000Z',
      lastPlayedAt: '2026-12-18T11:00:00.000Z',
      draft: {
        ...base.draft,
        answers: { q1: 'CONFIDENTIAL_DRAFT_ANSWER' },
        notes: 'PRIVATE_INVESTIGATION_NOTES',
        updatedAt: '2026-12-18T10:30:00.000Z',
      },
      firstAttempt: {
        attemptNumber: 1,
        scorePercent: 75,
        totalPoints: 75,
        maxPoints: 100,
        passed: false,
        practiceMode: false,
        submittedAt: '2026-12-18T09:50:00.000Z',
        answers: { q1: 'FIRST_SECRET_ANSWER' },
        questionResults: [],
      },
      bestAttempt: {
        attemptNumber: 2,
        scorePercent: 95,
        totalPoints: 95,
        maxPoints: 100,
        passed: true,
        practiceMode: false,
        submittedAt: '2026-12-18T10:00:00.000Z',
        answers: { q1: 'BEST_SECRET_ANSWER' },
        questionResults: [],
      },
      latestAttempt: {
        attemptNumber: 2,
        scorePercent: 95,
        totalPoints: 95,
        maxPoints: 100,
        passed: true,
        practiceMode: false,
        submittedAt: '2026-12-18T10:00:00.000Z',
        answers: { q1: 'LATEST_SECRET_ANSWER' },
        questionResults: [],
      },
    };

    const meta = buildAcademyActivityMetadataFields('uid-user-1', progress);
    expect(meta).not.toBeNull();
    const serialized = JSON.stringify(meta);

    expect(
      Object.keys(meta!).every((k) => (ACADEMY_ACTIVITY_ALLOWED_KEYS as readonly string[]).includes(k))
    ).toBe(true);
    expect(serialized).not.toContain('CONFIDENTIAL_DRAFT_ANSWER');
    expect(serialized).not.toContain('PRIVATE_INVESTIGATION_NOTES');
    expect(serialized).not.toContain('FIRST_SECRET_ANSWER');
    expect(serialized).not.toContain('BEST_SECRET_ANSWER');
    expect(serialized).not.toContain('LATEST_SECRET_ANSWER');
    const rawMeta = meta as unknown as Record<string, unknown>;
    expect(rawMeta.draft).toBeUndefined();
    expect(rawMeta.attemptHistory).toBeUndefined();
    expect(rawMeta.firstAttempt).toBeUndefined();
    expect(rawMeta.bestAttempt).toBeUndefined();
    expect(rawMeta.latestAttempt).toBeUndefined();
  });

  it('buildDynamicActivityMetadataFields emits only allowlisted metadata keys and strips notes, drafts, answers, solutions, and sealedScenario', () => {
    const rawWithPrivateFields = {
      uid: 'uid-user-1',
      challengeId: 'dyn-secret-1',
      title: 'DNS Cache Poisoning',
      domain: 'Network Security',
      difficulty: 'Hard',
      status: 'completed' as const,
      solved: true,
      gaveUp: false,
      bestScore: 920,
      bestScorePercent: 92,
      attemptsCount: 2,
      replayCount: 1,
      lastPlayedAt: '2026-12-18T11:00:00.000Z',
      // Extra private fields that must never survive allowlist projection
      lastSubmittedAnswer: 'PRIVATE_SUBMITTED_ANSWER',
      solutionBreakdown: 'SECRET_SOLUTION_BREAKDOWN',
      sealedScenario: 'SEALED_SCENARIO_PAYLOAD',
      completionProof: 'COMPLETION_PROOF_PAYLOAD',
      draftState: {
        answerText: 'PRIVATE_REPLAY_DRAFT',
        notes: 'PRIVATE_DYNAMIC_NOTES',
        revision: 3,
      },
      scenario: {
        briefing: 'SCENARIO_BRIEFING_TEXT',
        evidence: [{ id: 'ev-1', title: 'PCAP', content: 'RAW_EVIDENCE_CONTENT' }],
      },
    };

    const meta = buildDynamicActivityMetadataFields(rawWithPrivateFields);
    expect(meta).not.toBeNull();
    const serialized = JSON.stringify(meta);

    expect(
      Object.keys(meta!).every((k) => (DYNAMIC_ACTIVITY_ALLOWED_KEYS as readonly string[]).includes(k))
    ).toBe(true);
    expect(serialized).not.toContain('PRIVATE_SUBMITTED_ANSWER');
    expect(serialized).not.toContain('SECRET_SOLUTION_BREAKDOWN');
    expect(serialized).not.toContain('SEALED_SCENARIO_PAYLOAD');
    expect(serialized).not.toContain('COMPLETION_PROOF_PAYLOAD');
    expect(serialized).not.toContain('PRIVATE_REPLAY_DRAFT');
    expect(serialized).not.toContain('PRIVATE_DYNAMIC_NOTES');
    expect(serialized).not.toContain('RAW_EVIDENCE_CONTENT');
    expect((meta as unknown as Record<string, unknown>).draftState).toBeUndefined();
    expect((meta as unknown as Record<string, unknown>).lastSubmittedAnswer).toBeUndefined();
    expect((meta as unknown as Record<string, unknown>).solutionBreakdown).toBeUndefined();
    expect((meta as unknown as Record<string, unknown>).sealedScenario).toBeUndefined();
    expect((meta as unknown as Record<string, unknown>).completionProof).toBeUndefined();
    expect((meta as unknown as Record<string, unknown>).scenario).toBeUndefined();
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

  it('shows privacy notice, filters by mode, distinguishes missing historical metadata, and displays AI Tutor metadata without transcripts', async () => {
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
      rawTutor: [
        {
          uid: 'u-1',
          threadId: 'thread-dyn-42',
          challengeType: 'dynamic',
          challengeTitle: 'DNS Cache Poisoning',
          domain: 'DNS & PKI',
          messageCount: 6,
          lastMode: 'active_learning',
          updatedAtMs: now - 15_000,
        },
      ],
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
      tutorThreads: [
        {
          threadId: 'thread-dyn-42',
          challengeType: 'dynamic',
          challengeTitle: 'DNS Cache Poisoning',
          domain: 'DNS & PKI',
          messageCount: 6,
          lastMode: 'active_learning',
          updatedAtMs: now - 15_000,
        },
      ],
    });

    render(<AdminActivityView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getAllByText('DNS Cache Poisoning').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('admin-privacy-notice')).toHaveTextContent(ADMIN_PRIVACY_NOTICE);
    expect(screen.getByText('Campaign Room 2')).toBeInTheDocument();

    // Filter to Campaign only
    fireEvent.click(screen.getByRole('button', { name: 'Campaign' }));
    expect(screen.getByText('Campaign Room 2')).toBeInTheDocument();
    expect(screen.queryByText('DNS Cache Poisoning')).not.toBeInTheDocument();

    // Switch to Users tab: Academy has no metadata yet, so it displays 'No metadata' rather than '0 done'
    fireEvent.click(screen.getByRole('tab', { name: 'Users (1)' }));
    expect(screen.getByText('No metadata')).toBeInTheDocument();

    // Open user detail drawer
    fireEvent.click(screen.getByText('Jordan Lee'));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'User activity details' })).toBeInTheDocument();
    });
    expect(mockFetchDetail).toHaveBeenCalledWith('u-1');
    expect(await screen.findByText('Room 2')).toBeInTheDocument();
    expect(screen.getByTestId('admin-drawer-privacy-notice')).toHaveTextContent(ADMIN_PRIVACY_NOTICE);

    // Academy drawer tab distinguishes missing historical metadata from zero activity
    fireEvent.click(screen.getByRole('button', { name: 'Academy (0)' }));
    expect(
      screen.getByText(/No metadata-indexed Academy activity recorded for this user/i)
    ).toBeInTheDocument();

    // AI Tutor drawer tab shows metadata counts only with NO transcript expansion control
    fireEvent.click(screen.getByRole('button', { name: 'AI Tutor (1)' }));
    expect(screen.getByText(/6 messages/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /DNS Cache Poisoning/i })).not.toBeInTheDocument();
  });

  it('never queries private content collections in src/utils/adminActivity.ts', () => {
    const adminActivitySource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/utils/adminActivity.ts'),
      'utf-8'
    );
    expect(adminActivitySource).not.toMatch(/collectionGroup\([^)]*['"`](?:academyProgress|savedChallenges|messages)['"`]/);
    expect(adminActivitySource).not.toMatch(/collection\([^)]*['"`](?:academyProgress|savedChallenges|messages)['"`]/);
    expect(adminActivitySource).not.toContain('fetchAdminTutorMessages');
    expect(adminActivitySource).toContain("collectionGroup(db, 'academyActivity')");
    expect(adminActivitySource).toContain("collectionGroup(db, 'dynamicActivity')");
  });

  it('defines strict read-only metadata isAdmin() rules in firestore.rules and blocks admin reads of private content', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf-8');
    expect(rules).toContain("function isAdmin()");
    expect(rules).toContain("'1991luzhang@gmail.com'");
    expect(rules).toContain("'breachroom2026@gmail.com'");
    expect(rules).toContain("request.auth.token.email.lower() in [");
    expect(rules).toMatch(/match \/\{path=\*\*\}\/rooms\/\{roomId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).toMatch(/match \/\{path=\*\*\}\/academyActivity\/\{challengeId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).toMatch(/match \/\{path=\*\*\}\/dynamicActivity\/\{challengeId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).toMatch(/match \/\{path=\*\*\}\/tutorThreads\/\{threadId\}\s*\{\s*allow list: if isAdmin\(\);\s*\}/);
    expect(rules).not.toMatch(/match \/\{path=\*\*\}\/academyProgress\/\{challengeId\}/);
    expect(rules).not.toMatch(/match \/\{path=\*\*\}\/savedChallenges\/\{challengeId\}/);
    expect(rules).not.toMatch(/match \/\{path=\*\*\}\/messages\/\{messageId\}/);
  });
});
