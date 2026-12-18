// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { createEmptyAcademyProgress } from '../shared/academy';
import { buildAcademyCatalogResponse } from '../server/academy';
import { AcademyHubView } from '../src/components/AcademyHubView';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { DynamicChallengeLibrary } from '../src/components/DynamicChallengeLibrary';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { ROOMS } from '../src/data/levels';
import type { PlayerProgress, SavedChallengeSummary } from '../src/types/game';
import { saveLocalAcademyProgressMap } from '../src/utils/academyStorage';

const getFreshTokenStable = async () => null;
const authFns = {
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  signInWithGoogle: vi.fn(),
  sendVerificationEmail: vi.fn(),
  reloadUser: vi.fn(),
  signOutUser: vi.fn(),
  sendPasswordReset: vi.fn(),
};

vi.mock('../src/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    authReady: true,
    firebaseConfigured: true,
    user: null,
    loading: false,
    isAuthenticated: false,
    isEmailVerified: false,
    getIdToken: getFreshTokenStable,
    getFreshToken: getFreshTokenStable,
    ...authFns,
  }),
}));

const PRIMARY_SKY_TOKENS = ['bg-sky-500', 'hover:bg-sky-400', 'text-slate-950'];
const REVIEW_SLATE_TOKENS = [
  'bg-slate-100',
  'dark:bg-slate-800',
  'border-slate-300',
  'dark:border-slate-700',
  'text-slate-800',
  'dark:text-slate-100',
];

function expectTokens(el: HTMLElement, tokens: string[]) {
  const classes = el.className.split(/\s+/);
  for (const token of tokens) {
    expect(classes).toContain(token);
  }
}

describe('Three-mode button color consistency (Campaign, Academy, Dynamic)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('uses identical button color tokens for Investigate / Enter Room / Resume, Review, and Replay across all 3 modes', async () => {
    // 1. Campaign Mode: Room 01 solved (Review) + Room 02 never attempted (Enter Room)
    const campaignProgress: PlayerProgress = {
      playerId: 'guest-color-check',
      callsign: 'Agent',
      completedRooms: {
        1: {
          roomId: 1,
          bestScore: 1000,
          bestTimeSeconds: 30,
          hintsUsed: 0,
          evaluatedAttempts: 1,
          attempts: 1,
          completedAt: '2026-12-18T10:00:00.000Z',
          outcome: 'solved',
          forfeited: false,
          verified: false,
        },
      },
      readIntelIds: [],
      unlockedAchievements: [],
      muted: true,
    };

    const campaignView = render(
      <CampaignModeView
        progress={campaignProgress}
        subView="rooms"
        onChangeSubView={vi.fn()}
        difficultyFilter="All"
        onChangeDifficultyFilter={vi.fn()}
        highestUnlockedRoom={2}
        onLaunchRoom={vi.fn()}
        onUpdateCallsign={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );
    const campaignEnterBtn = screen.getByRole('button', { name: /^Enter Room$/i });
    const campaignReviewBtn = screen.getByRole('button', { name: /^Review$/i });
    expectTokens(campaignEnterBtn, PRIMARY_SKY_TOKENS);
    expectTokens(campaignReviewBtn, REVIEW_SLATE_TOKENS);
    campaignView.unmount();

    // 2. Academy Mode: first challenge completed (Review), remaining not started (Investigate)
    const fullCatalog = buildAcademyCatalogResponse();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/api/academy/catalog')) {
          return { ok: true, json: async () => fullCatalog };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );
    const completedAcademyItem = {
      ...createEmptyAcademyProgress('aaa-01', 'aaa-tacacs-radius'),
      uid: 'guest',
      status: 'completed' as const,
      completed: true,
      attemptsCount: 1,
      bestScorePercent: 100,
    };
    saveLocalAcademyProgressMap({ 'aaa-01': completedAcademyItem }, null);

    const academyView = render(
      <AcademyHubView
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToDynamic={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );
    const academyReviewBtn = await screen.findByRole('button', { name: /^Review$/i });
    const academyInvestigateBtn = screen.getAllByRole('button', { name: /^Investigate$/i })[0];
    expectTokens(academyInvestigateBtn, PRIMARY_SKY_TOKENS);
    expectTokens(academyReviewBtn, REVIEW_SLATE_TOKENS);
    academyView.unmount();

    // 3. Dynamic Library: one completed (Review), one unfinished (Resume)
    const dynamicItems: SavedChallengeSummary[] = [
      {
        challengeId: 'dyn-done',
        incidentId: 'INC-1',
        title: 'Completed Dynamic',
        domain: 'Cloud Security',
        difficulty: 'Medium',
        severity: 'High',
        environment: 'AWS',
        maxScore: 1000,
        source: 'live_generated',
        version: 1,
        generatedAt: '2026-12-18T10:00:00.000Z',
        status: 'completed',
        solved: true,
        gaveUp: false,
        solutionUnlocked: true,
        bestScore: 950,
        bestScorePercent: 95,
        attemptsCount: 1,
        maxAttempts: 3,
        replayCount: 0,
        hintsRevealed: 0,
        favorite: false,
        lastPlayedAt: '2026-12-18T10:00:00.000Z',
        completedAt: '2026-12-18T10:05:00.000Z',
        hasDraft: true,
        hasInProgressReplayDraft: false,
      },
      {
        challengeId: 'dyn-wip',
        incidentId: 'INC-2',
        title: 'Unfinished Dynamic',
        domain: 'Cloud Security',
        difficulty: 'Medium',
        severity: 'High',
        environment: 'AWS',
        maxScore: 1000,
        source: 'live_generated',
        version: 1,
        generatedAt: '2026-12-18T10:00:00.000Z',
        status: 'unfinished',
        solved: false,
        gaveUp: false,
        solutionUnlocked: false,
        bestScore: 0,
        bestScorePercent: 0,
        attemptsCount: 0,
        maxAttempts: 3,
        replayCount: 0,
        hintsRevealed: 0,
        favorite: false,
        lastPlayedAt: '2026-12-18T10:00:00.000Z',
        completedAt: null,
        hasDraft: false,
        hasInProgressReplayDraft: false,
      },
    ];

    const dynamicView = render(
      <DynamicChallengeLibrary
        authenticated={false}
        libraryData={{
          items: dynamicItems,
          totalFiltered: 2,
          page: 1,
          pageSize: 12,
          totalPages: 1,
          summary: { total: 2, unfinished: 1, completed: 1, favorites: 0, limit: 50 },
        }}
        loading={false}
        error={null}
        query={{
          status: 'all',
          domain: 'all',
          difficulty: 'all',
          sortBy: 'lastPlayedAt',
          sortOrder: 'desc',
          page: 1,
        }}
        onQueryChange={vi.fn()}
        onResetFilters={vi.fn()}
        onRefresh={vi.fn()}
        onResume={vi.fn()}
        onReplay={vi.fn()}
        onResumeReplay={vi.fn()}
        onReview={vi.fn()}
        onToggleFavorite={vi.fn()}
        onDelete={vi.fn()}
        onGoToGenerator={vi.fn()}
        onRequestSignIn={vi.fn()}
        busyChallengeId={null}
        busyAction={null}
      />
    );
    const dynamicReviewBtn = screen.getByRole('button', { name: /^Review$/i });
    const dynamicResumeBtn = screen.getByRole('button', { name: /^Resume$/i });
    expectTokens(dynamicResumeBtn, PRIMARY_SKY_TOKENS);
    expectTokens(dynamicReviewBtn, REVIEW_SLATE_TOKENS);
    dynamicView.unmount();

    // 4. Campaign Review top banner Replay button uses the same primary sky-500 tokens as Academy & Dynamic top Replay buttons
    render(
      <RoomWorkspace
        room={ROOMS[0]}
        existingCompletion={campaignProgress.completedRooms[1]}
        isRoomCompletedPreviously={true}
        launchMode="review"
        muted={true}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={vi.fn()}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );
    const topReplayBtn = within(screen.getByTestId('campaign-review-banner')).getByRole('button', {
      name: /^Replay Room$/i,
    });
    expectTokens(topReplayBtn, PRIMARY_SKY_TOKENS);
  });
});
