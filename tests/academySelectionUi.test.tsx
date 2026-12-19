// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildAcademyCatalogResponse,
  getAllAcademyChallenges,
  toAcademyChallengePublic,
} from '../server/academy';
import { gradeAcademySubmission } from '../server/academy/grader';
import type { AcademyChallengeProgress, AcademyChallengeSummary } from '../shared/academy';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import {
  loadLocalAcademyProgressMap,
  saveLocalAcademyProgressMap,
} from '../src/utils/academyStorage';

const authMockState = vi.hoisted(() => ({
  user: null as {
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
  } | null,
  token: null as string | null,
}));

const getFreshTokenStable = async () => (authMockState.user ? authMockState.token : null);

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    firebaseConfigured: true,
    user: authMockState.user,
    getFreshToken: getFreshTokenStable,
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    resendVerificationEmail: vi.fn(),
    reloadUser: vi.fn(),
    signOutUser: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

const FULL_CATALOG = buildAcademyCatalogResponse();
// Pick a real guest-accessible (#1) challenge that has both single_select and multi_select fields
const MULTI_CHALLENGE_DEF = getAllAcademyChallenges().find(
  (c) =>
    c.orderInTopic === 1 &&
    c.investigationFields.some((f) => f.type === 'single_select') &&
    c.investigationFields.some((f) => f.type === 'multi_select')
)!;
const MULTI_CHALLENGE_PUBLIC = toAcademyChallengePublic(MULTI_CHALLENGE_DEF);
const MULTI_CHALLENGE_SUMMARY: AcademyChallengeSummary = FULL_CATALOG.challenges.find(
  (c) => c.challengeId === MULTI_CHALLENGE_DEF.challengeId
)!;

function getRenderedOptionOrder(fieldId: string): string[] {
  const container = document.getElementById(`academy-field-${fieldId}`);
  if (!container) return [];
  return Array.from(container.querySelectorAll('[data-option-id]')).map(
    (el) => el.getAttribute('data-option-id') || ''
  );
}

describe('Training Academy Selection-Based Investigation Tasks UI', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    authMockState.user = null;
    authMockState.token = null;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith(`/api/academy/challenges/${MULTI_CHALLENGE_DEF.challengeId}`)) {
          return new Response(JSON.stringify(MULTI_CHALLENGE_PUBLIC), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.endsWith(`/api/academy/challenges/${MULTI_CHALLENGE_DEF.challengeId}/submit`)) {
          const body = init?.body ? JSON.parse(String(init.body)) : {};
          const graded = gradeAcademySubmission(MULTI_CHALLENGE_DEF, body.answers ?? {}, {
            revealSolution: Boolean(body.alreadyUnlockedSolution),
          });
          return new Response(JSON.stringify(graded), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (
          url.endsWith(
            `/api/academy/challenges/${MULTI_CHALLENGE_DEF.challengeId}/reveal-solution`
          )
        ) {
          return new Response(
            JSON.stringify({
              challengeId: MULTI_CHALLENGE_DEF.challengeId,
              solutionBreakdown: MULTI_CHALLENGE_DEF.solution,
              revealedAt: new Date().toISOString(),
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      })
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders strictly radio/checkbox tasks with selection counts, randomized order preserved across retries/remounts, and guest/user isolation', async () => {
    const singleField = MULTI_CHALLENGE_DEF.investigationFields.find(
      (f) => f.type === 'single_select'
    )!;
    const multiField = MULTI_CHALLENGE_DEF.investigationFields.find(
      (f) => f.type === 'multi_select'
    )!;
    const expectedMultiCount = multiField.expectedSelectionCount ?? 2;

    function StatefulHarness({ scopeUid }: { scopeUid: string | null }) {
      const [prog, setProg] = React.useState<AcademyChallengeProgress | undefined>(
        () => loadLocalAcademyProgressMap(scopeUid)[MULTI_CHALLENGE_DEF.challengeId]
      );
      return (
        <AcademyChallengeWorkspace
          challengeSummary={MULTI_CHALLENGE_SUMMARY}
          progress={prog}
          nextChallengeSummary={null}
          cloudSyncStatus="idle"
          cloudSyncError={null}
          onRetryCloudSync={vi.fn()}
          onUpdateProgress={(updated) => {
            const prev = loadLocalAcademyProgressMap(scopeUid);
            saveLocalAcademyProgressMap(
              { ...prev, [updated.challengeId]: updated },
              scopeUid
            );
            setProg(updated);
          }}
          onBackToHub={vi.fn()}
          onOpenChallenge={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      );
    }

    // 1. Guest session mount
    const guestMount1 = render(<StatefulHarness scopeUid={null} />);
    await screen.findByText(MULTI_CHALLENGE_DEF.title);

    // Zero free-text inputs inside Investigation Tasks section
    const tasksSection = document.querySelector(
      '[data-workspace-section="investigation-tasks"]'
    ) as HTMLElement;
    expect(tasksSection).toBeInTheDocument();
    expect(tasksSection.querySelectorAll('input[type="text"], textarea')).toHaveLength(0);
    expect(tasksSection.querySelectorAll('input[type="radio"]').length).toBeGreaterThanOrEqual(4);
    expect(tasksSection.querySelectorAll('input[type="checkbox"]').length).toBeGreaterThanOrEqual(4);

    // Clear selection count guidance & live multi-select counter
    expect(screen.getAllByText('Select 1 option').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(`Select ${expectedMultiCount} options`)).toBeInTheDocument();
    expect(screen.getByText(`0 of ${expectedMultiCount} selected`)).toBeInTheDocument();

    // Option order is randomized relative to authoring order
    const authoringSingleOrder = singleField.options.map((o) => o.id);
    const guestSingleOrder = getRenderedOptionOrder(singleField.id);
    const guestMultiOrder = getRenderedOptionOrder(multiField.id);
    expect(guestSingleOrder).not.toEqual(authoringSingleOrder);
    expect(new Set(guestSingleOrder)).toEqual(new Set(authoringSingleOrder));

    // Select one radio & one checkbox, verify live counter updates, and unmount without clicking Save (tests auto-save flush on unmount!)
    const pickedSingleOpt = singleField.options[0];
    const pickedMultiOpt = multiField.options[0];
    fireEvent.click(screen.getByLabelText(pickedSingleOpt.label));
    fireEvent.click(screen.getByLabelText(pickedMultiOpt.label));
    expect(screen.getByText(`1 of ${expectedMultiCount} selected`)).toBeInTheDocument();

    guestMount1.unmount();

    // 2. Remount guest session -> exact selections & exact randomized option order restored!
    const guestMount2 = render(<StatefulHarness scopeUid={null} />);
    await screen.findByText(MULTI_CHALLENGE_DEF.title);
    expect(getRenderedOptionOrder(singleField.id)).toEqual(guestSingleOrder);
    expect(getRenderedOptionOrder(multiField.id)).toEqual(guestMultiOrder);
    expect((screen.getByLabelText(pickedSingleOpt.label) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(pickedMultiOpt.label) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByText(`1 of ${expectedMultiCount} selected`)).toBeInTheDocument();
    guestMount2.unmount();

    // 3. Registered user session -> isolated from guest answers, deterministic per-user order survives logout/login
    authMockState.user = {
      uid: 'uid-selection-tester',
      email: 'selection@breachroom.test',
      emailVerified: true,
      displayName: 'SelectionTester',
    };
    authMockState.token = 'mock-jwt';

    const userMount1 = render(<StatefulHarness scopeUid="uid-selection-tester" />);
    await screen.findByText(MULTI_CHALLENGE_DEF.title);
    // Guest selections did NOT leak to registered user
    expect((screen.getByLabelText(pickedSingleOpt.label) as HTMLInputElement).checked).toBe(false);
    const userSingleOrder = getRenderedOptionOrder(singleField.id);
    const userPickedOpt = singleField.options[1];
    fireEvent.click(screen.getByLabelText(userPickedOpt.label));
    // Trigger pagehide to flush pending selections
    fireEvent(window, new Event('pagehide'));
    userMount1.unmount();

    // Simulate logout -> login back as same registered user
    authMockState.user = null;
    authMockState.user = {
      uid: 'uid-selection-tester',
      email: 'selection@breachroom.test',
      emailVerified: true,
      displayName: 'SelectionTester',
    };
    const userMount2 = render(<StatefulHarness scopeUid="uid-selection-tester" />);
    await screen.findByText(MULTI_CHALLENGE_DEF.title);
    expect(getRenderedOptionOrder(singleField.id)).toEqual(userSingleOrder);
    expect((screen.getByLabelText(userPickedOpt.label) as HTMLInputElement).checked).toBe(true);
    userMount2.unmount();
  });

  it('displays Correct, Partially Correct, and Incorrect labels after submission, preserves selections for revision, and unlocks Option-by-Option Answer Analysis only after solving', async () => {
    const singleField = MULTI_CHALLENGE_DEF.investigationFields.find(
      (f) => f.type === 'single_select'
    )!;
    const multiField = MULTI_CHALLENGE_DEF.investigationFields.find(
      (f) => f.type === 'multi_select'
    )!;
    const singleRule = MULTI_CHALLENGE_DEF.gradingRules.find((r) => r.fieldId === singleField.id)!;
    const multiRule = MULTI_CHALLENGE_DEF.gradingRules.find((r) => r.fieldId === multiField.id)!;
    const correctSingleId = String(singleRule.canonicalAnswer);
    const correctMultiIds = Array.isArray(multiRule.canonicalAnswer)
      ? multiRule.canonicalAnswer
      : [multiRule.canonicalAnswer];

    const correctSingleLabel = singleField.options.find((o) => o.id === correctSingleId)!.label;
    const partialMultiLabel = multiField.options.find((o) => o.id === correctMultiIds[0])!.label;

    let currentProg: AcademyChallengeProgress | undefined = undefined;
    const { rerender } = render(
      <AcademyChallengeWorkspace
        challengeSummary={MULTI_CHALLENGE_SUMMARY}
        progress={currentProg}
        nextChallengeSummary={null}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={(updated) => {
          currentProg = updated;
          rerender(
            <AcademyChallengeWorkspace
              challengeSummary={MULTI_CHALLENGE_SUMMARY}
              progress={currentProg}
              nextChallengeSummary={null}
              cloudSyncStatus="idle"
              cloudSyncError={null}
              onRetryCloudSync={vi.fn()}
              onUpdateProgress={vi.fn()}
              onBackToHub={vi.fn()}
              onOpenChallenge={vi.fn()}
              onRequestSignIn={vi.fn()}
            />
          );
        }}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    await screen.findByText(MULTI_CHALLENGE_DEF.title);

    // Pre-unlock: no official solution or option explanations shown
    expect(screen.queryByTestId('academy-option-explanations')).not.toBeInTheDocument();

    // Select 1 correct single_select, 1-of-N correct on multi_select (partial), leave remaining fields empty (incorrect)
    fireEvent.click(screen.getByLabelText(correctSingleLabel));
    fireEvent.click(screen.getByLabelText(partialMultiLabel));
    const orderBeforeSubmit = getRenderedOptionOrder(singleField.id);

    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));

    // Verify per-task Correct, Partially Correct, and Incorrect labels appear
    expect(await screen.findByText('Correct:')).toBeInTheDocument();
    expect(screen.getByText('Partially Correct:')).toBeInTheDocument();
    expect(screen.getAllByText('Incorrect:').length).toBeGreaterThanOrEqual(1);

    // Previous selections & randomized option order remain intact for revision/resubmission
    expect((screen.getByLabelText(correctSingleLabel) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText(partialMultiLabel) as HTMLInputElement).checked).toBe(true);
    expect(getRenderedOptionOrder(singleField.id)).toEqual(orderBeforeSubmit);

    // Still locked before passing
    expect(screen.queryByTestId('academy-option-explanations')).not.toBeInTheDocument();

    // Complete all canonical selections and resubmit -> solves challenge & unlocks Option-by-Option Answer Analysis
    for (const field of MULTI_CHALLENGE_DEF.investigationFields) {
      const container = document.getElementById(`academy-field-${field.id}`)!;
      const canonical = MULTI_CHALLENGE_DEF.solution.canonicalAnswersByField[field.id];
      if (field.type === 'single_select') {
        const input = container.querySelector(
          `input[value="${String(canonical)}"]`
        ) as HTMLInputElement;
        if (!input.checked) fireEvent.click(input);
      } else {
        const canonicalIds = Array.isArray(canonical) ? canonical : [canonical];
        for (const id of canonicalIds) {
          const input = container.querySelector(`input[value="${id}"]`) as HTMLInputElement;
          if (!input.checked) fireEvent.click(input);
        }
      }
    }

    fireEvent.click(screen.getByRole('button', { name: 'Re-submit Answer' }));
    expect(await screen.findByText('Challenge Solved')).toBeInTheDocument();

    const explanationsSection = await screen.findByTestId('academy-option-explanations');
    expect(explanationsSection).toBeInTheDocument();
    expect(explanationsSection).toHaveTextContent('Option-by-Option Answer Analysis');
    // Verifies both correct and incorrect option explanations are displayed
    expect(explanationsSection).toHaveTextContent('Correct');
    expect(explanationsSection).toHaveTextContent('Incorrect');
    const firstOpt = singleField.options[0];
    expect(explanationsSection).toHaveTextContent(firstOpt.label);
    expect(explanationsSection).toHaveTextContent(
      singleRule.optionExplanations[firstOpt.id].slice(0, 28)
    );
  });

  it('safely strips legacy free-text draft answers while preserving completed status, best score, notes, and hints', async () => {
    const legacyProgress: AcademyChallengeProgress = {
      challengeId: MULTI_CHALLENGE_DEF.challengeId,
      topicSlug: MULTI_CHALLENGE_DEF.topicSlug,
      status: 'in_progress',
      completed: false,
      solutionViewed: false,
      favorite: true,
      attemptsCount: 2,
      bestScorePercent: 65,
      firstAttempt: null,
      bestAttempt: null,
      latestAttempt: {
        attemptNumber: 2,
        scorePercent: 65,
        passed: false,
        submittedAt: '2026-12-10T10:00:00.000Z',
        answers: {
          [MULTI_CHALLENGE_DEF.investigationFields[0].id]: 'legacy free text command value',
        },
        practiceMode: false,
      },
      revealedHintIndexes: [0],
      revealedHints: [MULTI_CHALLENGE_DEF.hints[0]],
      draft: {
        answers: {
          [MULTI_CHALLENGE_DEF.investigationFields[0].id]: '10.0.0.1 legacy free text',
        },
        notes: 'Legacy analyst note preserved',
        bookmarkedEvidenceIds: ['ev-1'],
        markedLines: {},
        updatedAt: '2026-12-10T10:00:00.000Z',
      },
      lastPlayedAt: '2026-12-10T10:00:00.000Z',
      firstCompletedAt: null,
      updatedAt: '2026-12-10T10:00:00.000Z',
    };

    render(
      <AcademyChallengeWorkspace
        challengeSummary={MULTI_CHALLENGE_SUMMARY}
        progress={legacyProgress}
        nextChallengeSummary={null}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={vi.fn()}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    await screen.findByText(MULTI_CHALLENGE_DEF.title);

    // Best score, notes, and revealed hints are preserved intact
    expect(screen.getByText('65%')).toBeInTheDocument();
    const notesArea = document.getElementById('academy-notebook-input') as HTMLTextAreaElement;
    expect(notesArea.value).toBe('Legacy analyst note preserved');

    // Legacy free-text answers were stripped cleanly -> no radio/checkbox falsely checked & Submit disabled
    const tasksSection = document.querySelector(
      '[data-workspace-section="investigation-tasks"]'
    ) as HTMLElement;
    const checkedInputs = tasksSection.querySelectorAll('input:checked');
    expect(checkedInputs).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Re-submit Answer' })).toBeDisabled();
  });
});
