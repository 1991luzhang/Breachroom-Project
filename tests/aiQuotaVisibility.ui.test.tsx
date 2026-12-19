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
    const exhaustedFree: AccountEntitlement = {
      authenticated: true,
      tier: 'free',
      status: 'active',
      unlimitedQuota: false,
      dailyUsed: 5,
      dailyLimit: 5,
      monthlyUsed: 12,
      monthlyLimit: 30,
      dailyResetAt: '2026-12-16T00:00:00.000Z',
      monthlyResetAt: '2027-01-01T00:00:00.000Z',
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      currentPeriodEnd: null,
    };

    const { rerender } = render(
      <DynamicChallengeSetup
        authenticated={true}
        difficulty="Easy"
        selectedDomain="Any Domain"
        selectedCategoryId="all"
        visibleDomainCategories={DYNAMIC_DOMAIN_CATEGORIES}
        entitlement={exhaustedFree}
        isDifficultyAllowed={true}
        showQuotaWarning={true}
        monthlyQuotaDepleted={false}
        dailyQuotaDepleted={true}
        monthlyRemaining={18}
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
    expect(indicator).toHaveTextContent(/FREE Quota:\s*0 \/ 5 available today/i);
    expect(indicator).toHaveTextContent(/18 \/ 30 this month/i);

    const generateButton = screen.getByRole('button', { name: /Generate New Challenge/i });
    expect(generateButton).toBeDisabled();

    const resetIndicator = screen.getByTestId('dynamic-quota-reset-indicator');
    expect(resetIndicator).toHaveTextContent(/Daily limit reached — next reset/i);

    // Guests see muted "Sign up to unlock" button with no guest quota line
    rerender(
      <DynamicChallengeSetup
        authenticated={false}
        difficulty="Easy"
        selectedDomain="Any Domain"
        selectedCategoryId="all"
        visibleDomainCategories={DYNAMIC_DOMAIN_CATEGORIES}
        entitlement={null}
        isDifficultyAllowed={true}
        showQuotaWarning={false}
        monthlyQuotaDepleted={false}
        dailyQuotaDepleted={false}
        monthlyRemaining={null}
        dailyRemaining={null}
        isUnlimitedQuota={false}
        generating={false}
        onSelectDifficulty={vi.fn()}
        onSelectCategory={vi.fn()}
        onSelectDomain={vi.fn()}
        onGenerate={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    expect(screen.getByTestId('dynamic-generate-locked-btn')).toHaveTextContent('Sign up to unlock');
    expect(screen.queryByTestId('dynamic-daily-quota-indicator')).not.toBeInTheDocument();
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
      screen.getByText(/Shared AI Assistant allowance across Breachroom/i)
    ).toBeInTheDocument();

    // Exhausted banner explains reset time & continued gameplay
    const banner = screen.getByTestId('tutor-quota-exhausted-banner');
    expect(banner).toHaveTextContent(/Daily AI Assistant limit reached \(3\/3 used today\)/i);
    expect(banner).toHaveTextContent(/conversation history remains readable/i);

    // Composer & submit button are disabled
    expect(screen.getByLabelText('Message AI Assistant')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Send message to AI Assistant' })).toBeDisabled();

    // Existing conversation history remains fully visible & readable
    expect(screen.getByText(/How does first-match firewall evaluation work\?/i)).toBeInTheDocument();
    expect(
      screen.getByText(/Firewalls evaluate rules sequentially from top to bottom/i)
    ).toBeInTheDocument();
  });
});
