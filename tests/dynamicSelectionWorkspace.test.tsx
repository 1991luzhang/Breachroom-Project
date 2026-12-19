/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DynamicChallengeWorkspace, INITIAL_DYNAMIC_DRAFT } from '../src/components/DynamicChallengeWorkspace';
import type {
  DynamicChallengeEvaluation,
  DynamicChallengePublic,
  DynamicSessionDraft,
} from '../src/types/game';

const submitMock = vi.fn();
const giveUpMock = vi.fn();

const mockUser = {
  uid: 'uid-phase2-sel',
  email: 'sel@breachroom.local',
  displayName: 'SelTester',
  emailVerified: true,
};
const stableGetFreshToken = vi.fn().mockResolvedValue('mock-token');

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    user: mockUser,
    getFreshToken: stableGetFreshToken,
  }),
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

vi.mock('../src/utils/dynamicChallenges', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/dynamicChallenges')>(
    '../src/utils/dynamicChallenges'
  );
  return {
    ...actual,
    fetchAccountEntitlements: vi.fn().mockResolvedValue({
      authenticated: true,
      tier: 'free',
      dailyUsed: 0,
      dailyLimit: 5,
      monthlyUsed: 0,
      monthlyLimit: 50,
      allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
      unlimitedQuota: false,
    }),
    fetchDynamicStats: vi.fn().mockResolvedValue(actual.EMPTY_DYNAMIC_STATS),
    fetchSavedChallengeLibrary: vi.fn().mockResolvedValue({
      items: [],
      totalFiltered: 0,
      page: 1,
      pageSize: 12,
      totalPages: 1,
      summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
    }),
    submitDynamicChallengeAnswer: (...args: unknown[]) => submitMock(...args),
    giveUpDynamicChallenge: (...args: unknown[]) => giveUpMock(...args),
  };
});

function makeSelectionChallenge(overrides?: Partial<DynamicChallengePublic>): DynamicChallengePublic {
  return {
    sessionId: '11111111-1111-4111-8111-111111111111',
    challengeId: 'ch-phase2-ui-1',
    incidentId: 'INC-UI2001',
    title: 'EDGE-R1 AAA Fallback Bypass',
    domain: 'AAA, TACACS+ and RADIUS',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'Enterprise Edge Network',
    briefing: 'Engineers observed unauthenticated VTY logins during a TACACS+ maintenance window.',
    objective: 'Identify the root cause and choose the two effective remediation controls.',
    evidence: [
      {
        id: 'ev-1',
        label: 'EDGE-R1 Running Config',
        category: 'Config',
        content: 'aaa authentication login default group tacacs+ none\nline vty 0 4\n transport input ssh',
      },
    ],
    topology: null,
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    maxScore: 1000,
    maxAttempts: 3,
    attemptsUsed: 0,
    attemptsRemaining: 0,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    savedToLibrary: true,
    passingScorePercent: 80,
    investigationFields: [
      {
        id: 'root_cause',
        label: 'Primary Root Cause',
        prompt: 'What configuration defect allowed unauthenticated login?',
        type: 'single_select',
        weight: 40,
        required: true,
        expectedSelectionCount: 1,
        options: [
          { id: 'opt_a', label: 'AAA login method list falls back to none when TACACS+ fails' },
          { id: 'opt_b', label: 'SSH host keys expired on interface Loopback0' },
          { id: 'opt_c', label: 'NTP authentication key mismatch broke local clock sync' },
          { id: 'opt_d', label: 'SNMPv3 trap destination IP pointed to a decommissioned collector' },
        ],
      },
      {
        id: 'remediation',
        label: 'Remediation Controls',
        prompt: 'Select the two changes that close this vulnerability.',
        type: 'multi_select',
        weight: 60,
        required: true,
        expectedSelectionCount: 2,
        options: [
          { id: 'opt_a', label: 'Replace fallback none with local credential authentication' },
          { id: 'opt_b', label: 'Bind an inbound VTY access-class ACL allowing only the management subnet' },
          { id: 'opt_c', label: 'Enable Telnet on line vty 0 4 for out-of-band login' },
          { id: 'opt_d', label: 'Disable AAA accounting records during maintenance windows' },
        ],
      },
    ],
    ...overrides,
  };
}

function StatefulWorkspaceHarness({ initialDraft }: { initialDraft: DynamicSessionDraft }) {
  const [draft, setDraft] = useState<DynamicSessionDraft>(initialDraft);
  return (
    <DynamicChallengeWorkspace
      draft={draft}
      onDraftChange={setDraft}
      onBackHome={vi.fn()}
      onRequestSignIn={vi.fn()}
    />
  );
}

describe('Phase 2: DynamicChallengeWorkspace Selection-Based UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    submitMock.mockReset();
    giveUpMock.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders single-select radios, multi-select checkboxes, exact selection guidance, live counters, preserves randomized option order across retries/remount, and reveals option-by-option explanations only after unlock', async () => {
    const challenge = makeSelectionChallenge();
    const initialDraft: DynamicSessionDraft = {
      ...INITIAL_DYNAMIC_DRAFT,
      challenge,
      answerFormat: 'selection',
      selectedAnswers: {},
      optionOrderByField: {},
    };

    const { container, unmount } = render(
      <StatefulWorkspaceHarness initialDraft={initialDraft} />
    );

    // Selection hints & live counter
    expect(screen.getByText('Select 1 option')).toBeInTheDocument();
    expect(screen.getByText('Select 2 options')).toBeInTheDocument();
    expect(screen.getByText('0 of 2 selected')).toBeInTheDocument();

    // Capture initial randomized option order
    const getFieldOrder = (fieldId: string) =>
      Array.from(
        container.querySelectorAll(`#dynamic-field-${fieldId} [data-option-id]`)
      ).map((el) => el.getAttribute('data-option-id'));

    const initialRootOrder = getFieldOrder('root_cause');
    const initialRemOrder = getFieldOrder('remediation');
    expect(initialRootOrder).toHaveLength(4);
    expect(initialRemOrder).toHaveLength(4);

    // Select 1 radio + 1 checkbox (partial attempt)
    const rootOptA = container.querySelector(
      '#dynamic-field-root_cause input[value="opt_a"]'
    ) as HTMLInputElement;
    const remOptA = container.querySelector(
      '#dynamic-field-remediation input[value="opt_a"]'
    ) as HTMLInputElement;
    fireEvent.click(rootOptA);
    fireEvent.click(remOptA);

    expect(screen.getByText('1 of 2 selected')).toBeInTheDocument();

    // Partial evaluation response (no solutionBreakdown unlocked yet)
    const partialEval: DynamicChallengeEvaluation = {
      sessionId: challenge.sessionId,
      resultStatus: 'partially_correct',
      correct: false,
      scorePercent: 70,
      score: 700,
      pointsAwarded: 700,
      maxScore: 1000,
      hintsUsed: 0,
      hintPenalty: 0,
      feedback: 'Good progress: 1 of 2 investigation tasks fully correct.',
      keyPointsCovered: ['Primary Root Cause'],
      keyPointsMissed: ['Remediation Controls'],
      attemptsUsed: 0,
      maxAttempts: 3,
      attemptsRemaining: 0,
      canRetry: true,
      completed: false,
      gaveUp: false,
      solutionBreakdown: null,
      alreadySubmitted: false,
      fieldResults: [
        {
          fieldId: 'root_cause',
          label: 'Primary Root Cause',
          maxWeight: 40,
          earnedWeight: 40,
          scorePercent: 100,
          status: 'correct',
          feedback: 'Correct.',
          critical: true,
        },
        {
          fieldId: 'remediation',
          label: 'Remediation Controls',
          maxWeight: 60,
          earnedWeight: 30,
          scorePercent: 50,
          status: 'partial',
          feedback: 'Partially correct. Review the evidence to ensure all required items are selected.',
          critical: true,
        },
      ],
    };
    submitMock.mockResolvedValueOnce(partialEval);

    fireEvent.click(screen.getByRole('button', { name: /Submit Answer/i }));

    await waitFor(() => {
      expect(submitMock).toHaveBeenCalledTimes(1);
    });

    // Verify deterministic answers payload was sent
    expect(submitMock.mock.calls[0]?.[1]).toMatchObject({
      answers: {
        root_cause: 'opt_a',
        remediation: ['opt_a'],
      },
    });

    // Per-task statuses appear and prior selections remain checked with identical randomized order
    expect(await screen.findAllByText(/Partially Correct/i)).not.toHaveLength(0);
    expect(screen.getByText(/^Correct:$/)).toBeInTheDocument();
    expect(rootOptA.checked).toBe(true);
    expect(remOptA.checked).toBe(true);
    expect(getFieldOrder('root_cause')).toEqual(initialRootOrder);
    expect(getFieldOrder('remediation')).toEqual(initialRemOrder);

    // Canonical answers & Option-by-Option Analysis MUST stay hidden before unlock
    expect(screen.queryByTestId('academy-option-explanations')).not.toBeInTheDocument();

    // Unmount and remount with fresh empty draft -> selections & option order restore from local draft!
    unmount();

    const remounted = render(
      <StatefulWorkspaceHarness
        initialDraft={{
          ...INITIAL_DYNAMIC_DRAFT,
          challenge,
          answerFormat: 'selection',
          selectedAnswers: {},
          optionOrderByField: {},
        }}
      />
    );

    await waitFor(() => {
      const restoredRoot = remounted.container.querySelector(
        '#dynamic-field-root_cause input[value="opt_a"]'
      ) as HTMLInputElement;
      const restoredRem = remounted.container.querySelector(
        '#dynamic-field-remediation input[value="opt_a"]'
      ) as HTMLInputElement;
      expect(restoredRoot.checked).toBe(true);
      expect(restoredRem.checked).toBe(true);
    });

    const remountRootOrder = Array.from(
      remounted.container.querySelectorAll('#dynamic-field-root_cause [data-option-id]')
    ).map((el) => el.getAttribute('data-option-id'));
    expect(remountRootOrder).toEqual(initialRootOrder);

    // Now select the second required remediation option and submit to solve!
    const remOptB = remounted.container.querySelector(
      '#dynamic-field-remediation input[value="opt_b"]'
    ) as HTMLInputElement;
    fireEvent.click(remOptB);
    expect(screen.getByText('2 of 2 selected')).toBeInTheDocument();

    const solvedEval: DynamicChallengeEvaluation = {
      ...partialEval,
      resultStatus: 'correct',
      correct: true,
      scorePercent: 100,
      score: 1000,
      pointsAwarded: 300,
      canRetry: false,
      completed: true,
      feedback: 'All investigation tasks accurately solved.',
      fieldResults: [
        partialEval.fieldResults![0],
        {
          ...partialEval.fieldResults![1],
          earnedWeight: 60,
          scorePercent: 100,
          status: 'correct',
          feedback: 'All required options selected.',
        },
      ],
      solutionBreakdown: {
        correctSolution: 'Replace fallback none with local and bind an inbound VTY access-class ACL.',
        stepByStepExplanation: ['Inspect EDGE-R1 Running Config line aaa authentication login default.'],
        keyEvidence: ['ev-1 confirms group tacacs+ none fallback.'],
        cybersecurityConcepts: ['AAA Fallback Hardening'],
        defensiveRecommendations: ['Enforce local fallback and VTY ACL.'],
        canonicalAnswersByField: {
          root_cause: 'opt_a',
          remediation: ['opt_a', 'opt_b'],
        },
        optionExplanationsByField: {
          root_cause: [
            {
              optionId: 'opt_a',
              label: 'AAA login method list falls back to none when TACACS+ fails',
              correct: true,
              explanation: 'ev-1 explicitly defines group tacacs+ none on EDGE-R1.',
            },
            {
              optionId: 'opt_b',
              label: 'SSH host keys expired on interface Loopback0',
              correct: false,
              explanation: 'No expired SSH host keys appear in EDGE-R1 Running Config.',
            },
            {
              optionId: 'opt_c',
              label: 'NTP authentication key mismatch broke local clock sync',
              correct: false,
              explanation: 'NTP sync issues do not grant unauthenticated VTY logins.',
            },
            {
              optionId: 'opt_d',
              label: 'SNMPv3 trap destination IP pointed to a decommissioned collector',
              correct: false,
              explanation: 'SNMP trap settings are unrelated to interactive VTY login authentication.',
            },
          ],
          remediation: [
            {
              optionId: 'opt_a',
              label: 'Replace fallback none with local credential authentication',
              correct: true,
              explanation: 'Prevents passwordless logins during TACACS+ outages.',
            },
            {
              optionId: 'opt_b',
              label: 'Bind an inbound VTY access-class ACL allowing only the management subnet',
              correct: true,
              explanation: 'Restricts management plane exposure to authorized hosts.',
            },
            {
              optionId: 'opt_c',
              label: 'Enable Telnet on line vty 0 4 for out-of-band login',
              correct: false,
              explanation: 'Telnet transmits credentials in cleartext and increases risk.',
            },
            {
              optionId: 'opt_d',
              label: 'Disable AAA accounting records during maintenance windows',
              correct: false,
              explanation: 'Disabling accounting destroys audit trails without fixing authentication.',
            },
          ],
        },
      },
    };
    submitMock.mockResolvedValueOnce(solvedEval);

    fireEvent.click(screen.getByRole('button', { name: /Submit Answer/i }));

    // Option-by-Option Answer Analysis is now visible, with raw ev-1 resolved to EDGE-R1 Running Config!
    const explanationBox = await screen.findByTestId('academy-option-explanations');
    expect(explanationBox).toBeInTheDocument();
    expect(explanationBox.textContent).toContain('Option-by-Option Answer Analysis');
    expect(explanationBox.textContent).toContain('EDGE-R1 Running Config explicitly defines group tacacs+ none');
    expect(explanationBox.textContent).not.toContain('ev-1 explicitly');
  });

  it('renders selection-unavailable fallback without legacy free-text archive notice or submit capability', () => {
    const missingSelectionChallenge = makeSelectionChallenge({
      challengeId: 'ch-missing-selection-1',
      investigationFields: undefined,
    });

    render(
      <StatefulWorkspaceHarness
        initialDraft={{
          ...INITIAL_DYNAMIC_DRAFT,
          challenge: missingSelectionChallenge,
          answerFormat: 'selection',
          answer: '',
        }}
      />
    );

    expect(screen.queryByTestId('legacy-dynamic-readonly-notice')).not.toBeInTheDocument();
    expect(screen.getByText(/Selection Tasks Unavailable/i)).toBeInTheDocument();

    const submitBtn = screen.getByRole('button', { name: /Submit Answer/i });
    expect(submitBtn).toBeDisabled();
    expect(submitMock).not.toHaveBeenCalled();
  });
});
