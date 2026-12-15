// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACADEMY_TOPICS, ACADEMY_TOTAL_CHALLENGES } from '../shared/academy';
import { ALL_DYNAMIC_DOMAINS } from '../shared/dynamicDomains';
import { LandingPage } from '../src/components/LandingPage';
import { DIFFICULTIES } from '../src/components/dynamic/dynamicWorkspaceHelpers';
import { ROOMS } from '../src/data/levels';

describe('LandingPage', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders Breachroom branding, hero messaging, and data-derived counts accurately', () => {
    render(
      <LandingPage
        onEnterCampaign={vi.fn()}
        onExploreAcademy={vi.fn()}
        onExploreDynamic={vi.fn()}
      />
    );

    expect(screen.getByText('Breachroom')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Think Like a Defender.' })
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Master cybersecurity through realistic, interactive investigations. Learn by doing, not just reading.'
      )
    ).toBeInTheDocument();

    // Verify all counts are derived from canonical data sources
    expect(
      screen.getByText(`${ROOMS.length} interactive cybersecurity escape rooms`)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `${ACADEMY_TOTAL_CHALLENGES} structured challenges across ${ACADEMY_TOPICS.length} security domains`
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `${ALL_DYNAMIC_DOMAINS.length} security domains and ${DIFFICULTIES.length} difficulty levels`
      )
    ).toBeInTheDocument();
  });

  it('renders Campaign, Academy, and Dynamic cards in order with exact taglines, copy, and working navigation callbacks', () => {
    const onEnterCampaign = vi.fn();
    const onExploreAcademy = vi.fn();
    const onExploreDynamic = vi.fn();

    render(
      <LandingPage
        onEnterCampaign={onEnterCampaign}
        onExploreAcademy={onExploreAcademy}
        onExploreDynamic={onExploreDynamic}
      />
    );

    const modesSection = screen.getByRole('region', { name: 'Game Modes' });
    const headings = within(modesSection).getAllByRole('heading', { level: 2 });
    expect(headings.map((h) => h.textContent)).toEqual([
      'Campaign Mode',
      'Training Academy',
      'Dynamic Challenge Mode',
    ]);

    expect(screen.getByText('Play. Investigate. Escape.')).toBeInTheDocument();
    expect(screen.getByText('Build Your Skills.')).toBeInTheDocument();
    expect(screen.getByText('Advance Your Skills.')).toBeInTheDocument();
    expect(screen.queryByText(/Train Your Skills/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    expect(onEnterCampaign).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Explore Academy' }));
    expect(onExploreAcademy).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Explore Dynamic Mode' }));
    expect(onExploreDynamic).toHaveBeenCalledTimes(1);
  });
});
