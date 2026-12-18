// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DynamicChallengeLibrary } from '../src/components/DynamicChallengeLibrary';
import type { SavedChallengeSummary } from '../src/types/game';

function makeSummary(
  challengeId: string,
  title: string,
  overrides: Partial<SavedChallengeSummary>
): SavedChallengeSummary {
  return {
    challengeId,
    incidentId: `INC-${challengeId}`,
    title,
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
    ...overrides,
  };
}

describe('DynamicChallengeLibrary — single primary action button per challenge status', () => {
  it('renders only one primary button (Resume or Review) for all 7 required statuses', () => {
    const items: SavedChallengeSummary[] = [
      makeSummary('c-never', 'Never Attempted Scenario', {
        status: 'unfinished',
        attemptsCount: 0,
        hasDraft: false,
      }),
      makeSummary('c-in-progress', 'In Progress Scenario', {
        status: 'unfinished',
        attemptsCount: 1,
        hintsRevealed: 1,
        hasDraft: false,
      }),
      makeSummary('c-saved-draft', 'Saved Unfinished Answers Scenario', {
        status: 'unfinished',
        attemptsCount: 0,
        hasDraft: true,
      }),
      makeSummary('c-solved', 'Successfully Completed Scenario', {
        status: 'completed',
        solved: true,
        bestScore: 950,
        bestScorePercent: 95,
        solutionUnlocked: true,
        completedAt: '2026-12-18T11:00:00.000Z',
      }),
      makeSummary('c-view-sol', 'Completed via View Solution Scenario', {
        status: 'completed',
        solved: false,
        gaveUp: true,
        solutionUnlocked: true,
        completedAt: '2026-12-18T11:00:00.000Z',
      }),
      makeSummary('c-replay-wip', 'Saved Unfinished Replay Scenario', {
        status: 'completed',
        solved: true,
        bestScore: 900,
        bestScorePercent: 90,
        solutionUnlocked: true,
        hasDraft: true,
        hasInProgressReplayDraft: true,
        replayCount: 1,
        completedAt: '2026-12-18T11:00:00.000Z',
      }),
      makeSummary('c-replay-done', 'Completed Replay Scenario', {
        status: 'completed',
        solved: true,
        bestScore: 900,
        bestScorePercent: 90,
        solutionUnlocked: true,
        hasDraft: true,
        hasInProgressReplayDraft: false,
        replayCount: 2,
        completedAt: '2026-12-18T11:00:00.000Z',
      }),
    ];

    const onResume = vi.fn();
    const onReview = vi.fn();
    const onResumeReplay = vi.fn();

    render(
      <DynamicChallengeLibrary
        authenticated={true}
        libraryData={{
          items,
          totalFiltered: items.length,
          page: 1,
          pageSize: 12,
          totalPages: 1,
          summary: {
            total: items.length,
            unfinished: 3,
            completed: 4,
            favorites: 0,
            limit: 50,
          },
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
        onResume={onResume}
        onReplay={vi.fn()}
        onResumeReplay={onResumeReplay}
        replayDraftIds={new Set(['c-replay-wip'])}
        onReview={onReview}
        onToggleFavorite={vi.fn()}
        onDelete={vi.fn()}
        onGoToGenerator={vi.fn()}
        onRequestSignIn={vi.fn()}
        busyChallengeId={null}
        busyAction={null}
      />
    );

    const expectations: Array<{
      id: string;
      title: string;
      label: 'Resume' | 'Review';
      expectedHandler: 'onResume' | 'onReview' | 'onResumeReplay';
    }> = [
      { id: 'c-never', title: 'Never Attempted Scenario', label: 'Resume', expectedHandler: 'onResume' },
      { id: 'c-in-progress', title: 'In Progress Scenario', label: 'Resume', expectedHandler: 'onResume' },
      { id: 'c-saved-draft', title: 'Saved Unfinished Answers Scenario', label: 'Resume', expectedHandler: 'onResume' },
      { id: 'c-solved', title: 'Successfully Completed Scenario', label: 'Review', expectedHandler: 'onReview' },
      { id: 'c-view-sol', title: 'Completed via View Solution Scenario', label: 'Review', expectedHandler: 'onReview' },
      { id: 'c-replay-wip', title: 'Saved Unfinished Replay Scenario', label: 'Resume', expectedHandler: 'onResumeReplay' },
      { id: 'c-replay-done', title: 'Completed Replay Scenario', label: 'Review', expectedHandler: 'onReview' },
    ];

    for (const exp of expectations) {
      const heading = screen.getByText(exp.title);
      const article = heading.closest('article')!;
      const primaryButtons = within(article)
        .getAllByRole('button')
        .filter((btn) => !btn.getAttribute('aria-haspopup'));
      expect(primaryButtons).toHaveLength(1);
      expect(primaryButtons[0]).toHaveTextContent(new RegExp(`^${exp.label}$`, 'i'));
      expect(within(article).queryByRole('button', { name: /Resume Replay/i })).not.toBeInTheDocument();

      fireEvent.click(primaryButtons[0]);
      if (exp.expectedHandler === 'onResume') {
        expect(onResume).toHaveBeenCalledWith(exp.id);
      } else if (exp.expectedHandler === 'onReview') {
        expect(onReview).toHaveBeenCalledWith(exp.id);
      } else {
        expect(onResumeReplay).toHaveBeenCalledWith(exp.id);
      }
    }
  });
});
