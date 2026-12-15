// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AskGeminiPanel } from '../src/components/AskGeminiPanel';
import { DynamicChallengeSetup } from '../src/components/dynamic/DynamicChallengeSetup';
import { DYNAMIC_DOMAIN_CATEGORIES } from '../src/data/dynamicDomains';
import type { AccountEntitlement } from '../src/types/game';
import { saveLocalTutorThread } from '../src/utils/tutorStorage';

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: null,
    getFreshToken: vi.fn().mockResolvedValue(null),
  }),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  },
}));

describe('Dynamic Mode & Ask Gemini Quota Visibility UX', () => {
  afterEach(() => {
    cleanup();
    localStorage.clear();
  });

  it('shows both daily and monthly generation allowances, disables Generate New Challenge when exhausted, and displays next reset time', () => {
    const exhaustedGuest: AccountEntitlement = {
      authenticated: false,
      tier: 'guest',
      status: 'active',
      unlimitedQuota: false,
      dailyUsed: 1,
      dailyLimit: 1,
      monthlyUsed: 2,
      monthlyLimit: 5,
      dailyResetAt: '2026-12-16T00:00:00.000Z',
      monthlyResetAt: '2027-01-01T00:00:00.000Z',
      allowedDifficulties: ['Easy', 'Medium'],
      currentPeriodEnd: null,
    };

    render(
      <DynamicChallengeSetup
        authenticated={false}
        difficulty="Easy"
        selectedDomain="Any Domain"
        selectedCategoryId="all"
        visibleDomainCategories={DYNAMIC_DOMAIN_CATEGORIES}
        entitlement={exhaustedGuest}
        isDifficultyAllowed={true}
        showQuotaWarning={true}
        monthlyQuotaDepleted={false}
        dailyQuotaDepleted={true}
        monthlyRemaining={3}
        dailyRemaining={0}
        isUnlimitedQuota={false}
        generating={false}
        onSelectDifficulty={vi.fn()}
        onSelectCategory={vi.fn()}
        onSelectDomain={vi.fn()}
        onGenerate={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const indicator = screen.getByTestId('dynamic-daily-quota-indicator');
    expect(indicator).toHaveTextContent(/GUEST Quota:\s*0 \/ 1 available today/i);
    expect(indicator).toHaveTextContent(/3 \/ 5 this month/i);

    const generateButton = screen.getByRole('button', { name: /Generate New Challenge/i });
    expect(generateButton).toBeDisabled();

    const resetIndicator = screen.getByTestId('dynamic-quota-reset-indicator');
    expect(resetIndicator).toHaveTextContent(/Daily limit reached — next reset/i);
  });

  it('shows both daily and monthly Ask Gemini allowances, notes shared Academy/Dynamic quota, disables new asks when exhausted, and preserves readable conversation history', () => {
    const threadKey = 'academy:fw-01';
    saveLocalTutorThread(
      threadKey,
      [
        {
          id: 'u-1',
          role: 'user',
          text: 'How does first-match firewall evaluation work?',
          createdAt: '2026-12-15T10:00:00.000Z',
          mode: 'active_learning',
        },
        {
          id: 'a-1',
          role: 'assistant',
          text: 'Firewalls evaluate rules sequentially from top to bottom and stop at the first matching entry.',
          createdAt: '2026-12-15T10:00:02.000Z',
          mode: 'active_learning',
        },
      ],
      null
    );

    render(
      <AskGeminiPanel
        challengeType="academy"
        threadKey={threadKey}
        challengeTitle="Shadowed Permit Rule"
        domain="Firewall and ACL Security"
        difficulty="Easy"
        challengeId="fw-01"
        isCompleted={false}
        quota={{
          unlimited: false,
          dailyUsed: 3,
          dailyLimit: 3,
          monthlyUsed: 7,
          monthlyLimit: 15,
          dailyResetAt: '2026-12-16T00:00:00.000Z',
          monthlyResetAt: '2027-01-01T00:00:00.000Z',
        }}
        onRequestSignIn={vi.fn()}
      />
    );

    // Displays both daily and monthly tutor allowances + shared Academy/Dynamic caption
    const quotaIndicator = screen.getByTestId('tutor-quota-indicator');
    expect(quotaIndicator).toHaveTextContent(/0\/3 left today/i);
    expect(quotaIndicator).toHaveTextContent(/8\/15 this month/i);
    expect(
      screen.getByText(/Shared Ask Gemini allowance across Academy & Dynamic Mode/i)
    ).toBeInTheDocument();

    // Exhausted banner explains reset time & continued gameplay
    const banner = screen.getByTestId('tutor-quota-exhausted-banner');
    expect(banner).toHaveTextContent(/Daily Ask Gemini limit reached \(3\/3 used today\)/i);
    expect(banner).toHaveTextContent(/conversation history remains readable/i);

    // Composer & submit button are disabled
    expect(screen.getByLabelText('Ask Gemini about this challenge')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send question to Ask Gemini' })).toBeDisabled();

    // Existing conversation history remains fully visible & readable
    expect(screen.getByText(/How does first-match firewall evaluation work\?/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Firewalls evaluate rules sequentially from top to bottom/i)
    ).toBeInTheDocument();
  });
});
