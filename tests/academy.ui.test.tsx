// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  AcademyCatalogResponse,
  AcademyChallengeProgress,
  AcademyChallengePublic,
  AcademyChallengeSummary,
  AcademySolutionBreakdown,
} from '../shared/academy';
import App from '../src/App';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { AcademyHubView } from '../src/components/AcademyHubView';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';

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

const syncSpies = vi.hoisted(() => ({
  loadAllAcademyProgressFromFirestore: vi.fn(async () => ({})),
  saveAcademyProgressToFirestore: vi.fn(async () => {}),
}));

vi.mock('../src/utils/academySync', () => ({
  loadAllAcademyProgressFromFirestore: syncSpies.loadAllAcademyProgressFromFirestore,
  saveAcademyProgressToFirestore: syncSpies.saveAcademyProgressToFirestore,
}));

const FULL_CATALOG: AcademyCatalogResponse = buildAcademyCatalogResponse();
const SAMPLE_DEF = getAcademyChallengeById('aaa-01')!;
const SAMPLE_SUMMARY: AcademyChallengeSummary = FULL_CATALOG.challenges.find(
  (c) => c.challengeId === 'aaa-01'
)!;

const SAMPLE_PUBLIC: AcademyChallengePublic = {
  challengeId: SAMPLE_DEF.challengeId,
  incidentId: SAMPLE_DEF.incidentId,
  topicSlug: SAMPLE_DEF.topicSlug,
  topicTitle: SAMPLE_SUMMARY.topicTitle,
  topicOrder: SAMPLE_SUMMARY.topicOrder,
  orderInTopic: SAMPLE_DEF.orderInTopic,
  title: SAMPLE_DEF.title,
  difficulty: SAMPLE_DEF.difficulty,
  severity: SAMPLE_DEF.severity,
  environment: SAMPLE_DEF.environment,
  estimatedMinutes: SAMPLE_DEF.estimatedMinutes,
  tags: [...SAMPLE_DEF.tags],
  learningObjectives: [...SAMPLE_DEF.learningObjectives],
  briefing: SAMPLE_DEF.briefing,
  objective: SAMPLE_DEF.objective,
  evidence: SAMPLE_DEF.evidence,
  topology: SAMPLE_DEF.topology,
  investigationFields: SAMPLE_DEF.investigationFields,
  hintsTotal: SAMPLE_DEF.hints.length,
  references: SAMPLE_DEF.solution.references,
  mitreTechniques: SAMPLE_DEF.solution.mitreTechniques,
};

const SAMPLE_SOLUTION: AcademySolutionBreakdown = SAMPLE_DEF.solution;


vi.mock('../src/utils/eligibility', async () => {
  const actual = await vi.importActual<typeof import('../src/utils/eligibility')>('../src/utils/eligibility');
  return {
    ...actual,
    fetchEligibilityStatusFromServer: vi.fn(async () => ({
      eligible: true,
      confirmedAt: '2026-12-20T00:00:00.000Z',
      policyVersion: '2026-12-20-v1',
      requiredPolicyVersion: '2026-12-20-v1',
      scope: 'guest' as const,
    })),
  };
});

describe('Training Academy & Three-Mode UI Flows', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    authMockState.user = null;
    authMockState.token = null;
    syncSpies.loadAllAcademyProgressFromFirestore.mockResolvedValue({});
    syncSpies.saveAcademyProgressToFirestore.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders all 3 distinct gameplay modes on the Home screen and enters Training Academy cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/academy/catalog')) {
          return { ok: true, json: async () => FULL_CATALOG };
        }
        return {
          ok: true,
          json: async () => ({
            authenticated: false,
            tier: 'guest',
            status: 'none',
            dailyUsed: 0,
            dailyLimit: 2,
            monthlyUsed: 0,
            monthlyLimit: 2,
            allowedDifficulties: ['Easy', 'Medium'],
            currentPeriodEnd: null,
            entries: [],
          }),
        };
      })
    );

    render(<App />);

    expect(await screen.findByText('Training Academy')).toBeInTheDocument();
    expect(screen.getByText('Dynamic Challenge Mode')).toBeInTheDocument();
    expect(screen.getByText('Campaign Mode')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore Academy' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Explore Dynamic Mode' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enter Campaign' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Explore Academy' }));
    expect(await screen.findByText('Training Academy · Learn & Master')).toBeInTheDocument();
    expect(await screen.findByText('Curriculum Topics (10)')).toBeInTheDocument();
  });

  it('renders 0 / 100 mastery overview, 10 topics, and topic/difficulty/search filtering in AcademyHubView', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/api/academy/catalog')) {
          return { ok: true, json: async () => FULL_CATALOG };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AcademyHubView
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToDynamic={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    expect(await screen.findByText('Curriculum Topics (10)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Home/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Try Live AI Dynamic Challenges/i })
    ).not.toBeInTheDocument();
    expect(screen.getByText('Showing 100 of 100 challenges')).toBeInTheDocument();
    expect(screen.getByText('/ 100')).toBeInTheDocument();
    expect(screen.getByText('(0%)')).toBeInTheDocument();
    expect(screen.getByText('Completed: 0')).toBeInTheDocument();
    expect(screen.getByText('In Progress: 0')).toBeInTheDocument();
    expect(screen.getByText('Not Started: 100')).toBeInTheDocument();
    expect(screen.queryByText(/Independent:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Assisted:/i)).not.toBeInTheDocument();

    // Filter by topic via topic card button -> 10 challenges
    fireEvent.click(screen.getByRole('button', { name: /Module 01/i }));
    expect(screen.getByText('Showing 10 of 100 challenges')).toBeInTheDocument();

    // Filter by Expert inside Module 01 -> 1 challenge
    fireEvent.change(screen.getByLabelText('Filter by difficulty'), {
      target: { value: 'Expert' },
    });
    expect(screen.getByText('Showing 1 of 100 challenges')).toBeInTheDocument();

    // Search filter with no matches -> empty state, then Reset Filters
    fireEvent.change(screen.getByLabelText('Search Training Academy challenges'), {
      target: { value: 'nonexistent-query-xyz' },
    });
    expect(screen.getByText('No challenges match your active filters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    expect(screen.getByText('Showing 100 of 100 challenges')).toBeInTheDocument();
  });

  it('supports EvidenceExplorer, penalty-free hints, graded feedback, Practice Again preserving firstAttempt, and Cloud Sync retry', async () => {
    const onRetryCloudSync = vi.fn();
    let latestProgress = undefined as ReturnType<typeof Object> | undefined;
    let submitCalls = 0;

    authMockState.user = {
      uid: 'uid-academy-tester',
      email: 'tester@breachroom.test',
      emailVerified: true,
      displayName: 'AcademyTester',
    };
    authMockState.token = 'mock-token';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}/hints`)) {
          return {
            ok: true,
            json: async () => ({
              challengeId: SAMPLE_DEF.challengeId,
              hintIndex: 0,
              hintText: SAMPLE_DEF.hints[0],
              hintsTotal: 3,
            }),
          };
        }
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}/submit`)) {
          submitCalls += 1;
          if (submitCalls === 1) {
            return {
              ok: true,
              json: async () => ({
                challengeId: SAMPLE_DEF.challengeId,
                correct: false,
                scorePercent: 50,
                passingScorePercent: 80,
                feedbackSummary: 'Partial investigation (50%). Review missed findings.',
                fieldResults: SAMPLE_PUBLIC.investigationFields.map((f, idx) => ({
                  fieldId: f.id,
                  label: f.label,
                  earnedWeight: idx === 0 ? f.weight : 0,
                  maxWeight: f.weight,
                  scorePercent: idx === 0 ? 100 : 0,
                  status: idx === 0 ? 'correct' : 'incorrect',
                  feedback: idx === 0 ? 'Matched artifact' : 'Re-check device logs',
                })),
                whatYouGotRight: ['First indicator verified'],
                whatYouMissed: ['Check authorization log'],
                recommendedNextSteps: ['Inspect TACACS+ config'],
                solutionBreakdown: null,
                evaluatedAt: '2026-12-13T09:00:00.000Z',
              }),
            };
          }
          return {
            ok: true,
            json: async () => ({
              challengeId: SAMPLE_DEF.challengeId,
              correct: true,
              scorePercent: 100,
              passingScorePercent: 80,
              feedbackSummary: 'Complete investigation validated.',
              fieldResults: SAMPLE_PUBLIC.investigationFields.map((f) => ({
                fieldId: f.id,
                label: f.label,
                earnedWeight: f.weight,
                maxWeight: f.weight,
                scorePercent: 100,
                status: 'correct',
                feedback: 'Verified',
              })),
              whatYouGotRight: ['All findings verified'],
              whatYouMissed: [],
              recommendedNextSteps: [],
              solutionBreakdown: SAMPLE_SOLUTION,
              evaluatedAt: '2026-12-13T09:02:00.000Z',
            }),
          };
        }
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}`)) {
          return { ok: true, json: async () => SAMPLE_PUBLIC };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    let syncStatus: 'error' | 'synced' = 'error';
    const buildWorkspace = (prog: AcademyChallengeProgress | undefined) => (
      <AcademyChallengeWorkspace
        challengeSummary={SAMPLE_SUMMARY}
        progress={prog}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus={syncStatus}
        cloudSyncError={syncStatus === 'error' ? 'Firestore unavailable' : null}
        onRetryCloudSync={onRetryCloudSync}
        onUpdateProgress={(next) => {
          latestProgress = next;
          syncStatus = 'synced';
          rerender(buildWorkspace(next));
        }}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const { rerender } = render(buildWorkspace(undefined));

    // Wait for challenge artifacts & Sync Failed retry button
    expect(await screen.findByText(SAMPLE_DEF.title)).toBeInTheDocument();
    expect(screen.getByText('Sync Failed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetryCloudSync).toHaveBeenCalledTimes(1);

    // Reveal Hint 1 (free, no penalty) via shared Hint Panel without extra penalty on open
    fireEvent.click(screen.getByRole('button', { name: /Hint.*\(0\/3\)/i }));
    expect(screen.getByText(/Free learning guidance — revealing hints carries no score penalty\./i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hint.*\(0\/3\)/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Reveal Next Hint/i }));
    expect(await screen.findByText(SAMPLE_DEF.hints[0])).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Hint.*\(1\/3\)/i })).toBeInTheDocument();

    // Fill first field to enable Submit Answer -> partial result (50%)
    const firstField = SAMPLE_PUBLIC.investigationFields[0];
    if (firstField.type === 'single_select' && firstField.options) {
      fireEvent.click(screen.getByLabelText(firstField.options[0].label));
    } else if (firstField.type === 'multi_select' && firstField.options) {
      fireEvent.click(screen.getByLabelText(firstField.options[0].label));
    } else {
      fireEvent.change(document.getElementById(`academy-field-${firstField.id}`)!, {
        target: { value: 'partial input' },
      });
    }

    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    expect(await screen.findByText('Partial Investigation')).toBeInTheDocument();
    expect(screen.queryByText('Canonical Investigation Answers')).not.toBeInTheDocument();

    // Re-submit -> 100% solved -> unlocks Solution & Analysis and Practice Again button
    fireEvent.click(screen.getByRole('button', { name: 'Re-submit Answer' }));
    expect(await screen.findByText('Challenge Solved')).toBeInTheDocument();
    expect(screen.getByText('Completed')).toBeInTheDocument();
    expect(screen.queryByText('Independently Solved')).not.toBeInTheDocument();
    expect(screen.queryByText('Solution-Assisted')).not.toBeInTheDocument();
    expect(screen.getByText('Canonical Investigation Answers')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();

    // Verify no Attempts or First Attempt counters are shown and Replay Challenge preserves Best Score (100%)
    expect(screen.queryByText(/Attempts:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/First Attempt:/i)).not.toBeInTheDocument();
    const practiceBtn = screen.getByRole('button', { name: 'Replay Challenge' });
    fireEvent.click(practiceBtn);
    await waitFor(() => {
      expect(
        screen.getByText(/Original best score and completion status remain preserved/i)
      ).toBeInTheDocument();
    });
    expect(latestProgress).toBeDefined();
    expect(latestProgress?.attemptsCount).toBe(0);
  });

  it('migrates legacy Independent and Assisted records to Completed in AcademyHubView and filters cleanly across Not Started, In Progress, and Completed', async () => {
    authMockState.user = {
      uid: 'uid-academy-migration',
      email: 'academy-mig@example.com',
      emailVerified: true,
      displayName: 'AcademyTester',
    };
    authMockState.token = 'mock-academy-mig-token';
    window.localStorage.setItem(
      'breachroom_academy_progress_v1:uid-academy-migration',
      JSON.stringify({
        'aaa-01': {
          challengeId: 'aaa-01',
          topicSlug: 'aaa-tacacs-radius',
          status: 'completed',
          completed: true,
          completionType: 'independent',
          solutionViewed: false,
          favorite: false,
          attemptsCount: 1,
          bestScorePercent: 100,
          revealedHintIndexes: [],
          revealedHints: [],
          draft: { answers: {}, notes: '', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-12-13T01:00:00.000Z' },
          lastPlayedAt: '2026-12-13T01:00:00.000Z',
          firstCompletedAt: '2026-12-13T01:00:00.000Z',
          updatedAt: '2026-12-13T01:00:00.000Z',
        },
        'aaa-02': {
          challengeId: 'aaa-02',
          topicSlug: 'aaa-tacacs-radius',
          status: 'completed',
          completed: true,
          completionType: 'solution_assisted',
          solutionViewed: true,
          favorite: false,
          attemptsCount: 0,
          bestScorePercent: 0,
          revealedHintIndexes: [],
          revealedHints: [],
          draft: { answers: {}, notes: '', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-12-13T01:05:00.000Z' },
          lastPlayedAt: '2026-12-13T01:05:00.000Z',
          firstCompletedAt: '2026-12-13T01:05:00.000Z',
          updatedAt: '2026-12-13T01:05:00.000Z',
        },
        'aaa-03': {
          challengeId: 'aaa-03',
          topicSlug: 'aaa-tacacs-radius',
          status: 'in_progress',
          completed: false,
          completionType: 'none',
          solutionViewed: false,
          favorite: false,
          attemptsCount: 1,
          bestScorePercent: 60,
          revealedHintIndexes: [0],
          revealedHints: ['Hint 1'],
          draft: { answers: {}, notes: 'working', bookmarkedEvidenceIds: [], markedLines: {}, updatedAt: '2026-12-13T01:10:00.000Z' },
          lastPlayedAt: '2026-12-13T01:10:00.000Z',
          firstCompletedAt: null,
          updatedAt: '2026-12-13T01:10:00.000Z',
        },
      })
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes('/api/academy/catalog')) {
          return { ok: true, json: async () => FULL_CATALOG };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AcademyHubView
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToDynamic={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    expect(await screen.findByText('Curriculum Topics (10)')).toBeInTheDocument();
    expect(screen.getByText('(2%)')).toBeInTheDocument();
    expect(screen.getByText('Completed: 2')).toBeInTheDocument();
    expect(screen.getByText('In Progress: 1')).toBeInTheDocument();
    expect(screen.getByText('Not Started: 97')).toBeInTheDocument();
    expect(screen.queryByText(/Solution-Assisted/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Independent:/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Assisted:/i)).not.toBeInTheDocument();

    const statusSelect = screen.getByLabelText('Filter by completion status') as HTMLSelectElement;
    const optionLabels = Array.from(statusSelect.options).map((o) => o.textContent);
    expect(optionLabels).toEqual(['All Status', 'Not Started', 'In Progress', 'Completed']);

    fireEvent.change(statusSelect, { target: { value: 'completed' } });
    expect(screen.getByText('Showing 2 of 100 challenges')).toBeInTheDocument();
    expect(screen.getByText('Completed · Best 100%')).toBeInTheDocument();
    expect(screen.getByText('Completed', { selector: 'span' })).toBeInTheDocument();

    fireEvent.change(statusSelect, { target: { value: 'in_progress' } });
    expect(screen.getByText('Showing 1 of 100 challenges')).toBeInTheDocument();
    expect(screen.getByText('In Progress · Best 60%')).toBeInTheDocument();

    fireEvent.change(statusSelect, { target: { value: 'not_started' } });
    expect(screen.getByText('Showing 97 of 100 challenges')).toBeInTheDocument();
  });

  it('resets answers, removes Solution & Analysis, and restores Submit Answer and View Solution on Replay Challenge in Academy mode', async () => {
    const submitPayloads: Array<{ alreadyUnlockedSolution?: boolean }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}/reveal-solution`)) {
          return {
            ok: true,
            json: async () => ({
              challengeId: SAMPLE_DEF.challengeId,
              solutionBreakdown: SAMPLE_SOLUTION,
              revealedAt: '2026-12-13T10:00:00.000Z',
            }),
          };
        }
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}/submit`)) {
          const parsedBody = init?.body ? JSON.parse(String(init.body)) : {};
          submitPayloads.push(parsedBody);
          return {
            ok: true,
            json: async () => ({
              challengeId: SAMPLE_DEF.challengeId,
              correct: false,
              scorePercent: 50,
              passingScorePercent: 80,
              feedbackSummary: 'Partial replay attempt (50%).',
              fieldResults: SAMPLE_PUBLIC.investigationFields.map((f, idx) => ({
                fieldId: f.id,
                label: f.label,
                earnedWeight: idx === 0 ? f.weight : 0,
                maxWeight: f.weight,
                scorePercent: idx === 0 ? 100 : 0,
                status: idx === 0 ? 'correct' : 'incorrect',
                feedback: idx === 0 ? 'Matched artifact' : 'Re-check device logs',
              })),
              whatYouGotRight: ['First indicator verified'],
              whatYouMissed: ['Check remaining artifact'],
              recommendedNextSteps: ['Review evidence'],
              solutionBreakdown: parsedBody.alreadyUnlockedSolution ? SAMPLE_SOLUTION : null,
              evaluatedAt: '2026-12-13T10:05:00.000Z',
            }),
          };
        }
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}`)) {
          return { ok: true, json: async () => SAMPLE_PUBLIC };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    const buildWorkspace = (prog: AcademyChallengeProgress | undefined) => (
      <AcademyChallengeWorkspace
        challengeSummary={SAMPLE_SUMMARY}
        progress={prog}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={(next) => {
          rerender(buildWorkspace(next));
        }}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    const { rerender } = render(buildWorkspace(undefined));

    expect(await screen.findByText(SAMPLE_DEF.title)).toBeInTheDocument();

    // Fill first field and notebook notes before viewing solution
    const firstField = SAMPLE_PUBLIC.investigationFields[0];
    if (firstField.type === 'single_select' && firstField.options) {
      fireEvent.click(screen.getByLabelText(firstField.options[0].label));
    } else if (firstField.type === 'multi_select' && firstField.options) {
      fireEvent.click(screen.getByLabelText(firstField.options[0].label));
    } else {
      fireEvent.change(document.getElementById(`academy-field-${firstField.id}`)!, {
        target: { value: 'initial draft answer' },
      });
    }
    const notesInput = document.getElementById('academy-notebook-input') as HTMLTextAreaElement;
    fireEvent.change(notesInput, { target: { value: 'initial investigation notes' } });
    expect(notesInput.value).toBe('initial investigation notes');

    // View Solution -> unlocks Solution & Analysis, hides View Solution, shows Replay Challenge at bottom
    fireEvent.click(screen.getByRole('button', { name: 'View Solution' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    const solutionRegion = await screen.findByRole('region', { name: 'Solution & Analysis' });
    expect(solutionRegion).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View Solution' })).not.toBeInTheDocument();

    const replayBtn = screen.getByTestId('academy-replay-challenge-btn');
    const bottomActionsBar = screen.getByTestId('academy-post-solution-actions');
    expect(bottomActionsBar).toContainElement(replayBtn);
    expect(
      Boolean(solutionRegion.compareDocumentPosition(replayBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    // Click Replay Challenge -> resets answers/notes, removes Solution & Analysis, restores Submit Answer & View Solution
    fireEvent.click(replayBtn);

    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    });
    expect(screen.queryByText('Canonical Investigation Answers')).not.toBeInTheDocument();
    expect((document.getElementById('academy-notebook-input') as HTMLTextAreaElement).value).toBe('');

    const submitBtn = screen.getByRole('button', { name: 'Submit Answer' });
    expect(submitBtn).toBeDisabled();
    expect(screen.getByRole('button', { name: 'View Solution' })).toBeInTheDocument();

    // Enter a new answer during replay and submit an incomplete attempt -> should NOT leak solution
    if (firstField.type === 'single_select' && firstField.options) {
      fireEvent.click(screen.getByLabelText(firstField.options[0].label));
    } else if (firstField.type === 'multi_select' && firstField.options) {
      fireEvent.click(screen.getByLabelText(firstField.options[0].label));
    } else {
      fireEvent.change(document.getElementById(`academy-field-${firstField.id}`)!, {
        target: { value: 'replay attempt answer' },
      });
    }
    expect(screen.getByRole('button', { name: 'Submit Answer' })).not.toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));

    expect(await screen.findByText('Partial Investigation')).toBeInTheDocument();
    expect(submitPayloads).toHaveLength(1);
    expect(submitPayloads[0].alreadyUnlockedSolution).toBe(false);
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Re-submit Answer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'View Solution' })).toBeInTheDocument();
    expect(screen.queryByTestId('academy-replay-challenge-btn')).not.toBeInTheDocument();

    // Clicking View Solution again during replay reveals the solution and restores Replay Challenge at the bottom
    fireEvent.click(screen.getByRole('button', { name: 'View Solution' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    const secondSolutionRegion = await screen.findByRole('region', { name: 'Solution & Analysis' });
    expect(secondSolutionRegion).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View Solution' })).not.toBeInTheDocument();
    const secondReplayBtn = screen.getByRole('button', { name: 'Replay Challenge' });
    expect(screen.getByTestId('academy-post-solution-actions')).toContainElement(secondReplayBtn);
    expect(
      Boolean(
        secondSolutionRegion.compareDocumentPosition(secondReplayBtn) &
          Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
  });

  it('shows Replay Challenge on top when clicking back into an Academy question after View Solution (consistent with Dynamic Mode)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/academy/catalog')) {
          return { ok: true, json: async () => FULL_CATALOG };
        }
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}/reveal-solution`)) {
          return {
            ok: true,
            json: async () => ({
              challengeId: SAMPLE_DEF.challengeId,
              solutionBreakdown: SAMPLE_SOLUTION,
              revealedAt: '2026-12-13T10:00:00.000Z',
            }),
          };
        }
        if (url.includes(`/api/academy/challenges/${SAMPLE_DEF.challengeId}`)) {
          return { ok: true, json: async () => SAMPLE_PUBLIC };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AcademyHubView
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToDynamic={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    // 1. Enter the first question from Academy Hub
    expect(await screen.findByText('Curriculum Topics (10)')).toBeInTheDocument();
    const searchBox = screen.getByLabelText('Search Training Academy challenges');
    fireEvent.change(searchBox, { target: { value: SAMPLE_DEF.incidentId } });
    fireEvent.click(screen.getByRole('button', { name: /Investigate/i }));

    expect(await screen.findByText(SAMPLE_DEF.title)).toBeInTheDocument();
    expect(screen.queryByTestId('academy-top-replay-challenge-btn')).not.toBeInTheDocument();

    // 2. Click View Solution -> during active run, Replay Challenge is at the bottom below Solution & Analysis
    fireEvent.click(screen.getByRole('button', { name: 'View Solution' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    expect(await screen.findByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
    expect(screen.getByTestId('academy-replay-challenge-btn')).toBeInTheDocument();
    expect(screen.queryByTestId('academy-top-replay-challenge-btn')).not.toBeInTheDocument();

    // 3. Leave back to Training Academy Hub and click back into the same question ("Review")
    fireEvent.click(screen.getAllByRole('button', { name: /Back to Training Academy/i })[0]);
    expect(await screen.findByText('Curriculum Topics (10)')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Review$/i }));

    // 4. Next time clicking into the question: Replay Challenge is on TOP in the header status banner (and NOT duplicated at bottom)
    expect(await screen.findByText(SAMPLE_DEF.title)).toBeInTheDocument();
    const topReplayBtn = await screen.findByTestId('academy-top-replay-challenge-btn');
    expect(topReplayBtn).toHaveTextContent('Replay Challenge');
    expect(screen.getByText(/Completed Investigation Review/i)).toBeInTheDocument();
    expect(screen.queryByTestId('academy-replay-challenge-btn')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'View Solution' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Progress/i })).not.toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();

    // 5. Clicking top Replay Challenge resets the question and restores Save Progress, Submit Answer, and View Solution
    fireEvent.click(topReplayBtn);
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    });
    expect(screen.queryByTestId('academy-top-replay-challenge-btn')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Save Progress/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit Answer' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'View Solution' })).toBeInTheDocument();
  });

  it('sends Authorization Bearer token to /api/academy/catalog when signed in so user eligibility is verified server-side', async () => {
    authMockState.user = {
      uid: 'uid-verified-18plus',
      email: 'verified@example.com',
      emailVerified: true,
      displayName: 'Verified Operator',
    };
    authMockState.token = 'signed-in-firebase-id-token';

    const seenAuthHeaders: Array<string | undefined> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/academy/catalog')) {
          const headers = new Headers(init?.headers);
          const authHeader = headers.get('Authorization') ?? undefined;
          seenAuthHeaders.push(authHeader);
          if (authHeader !== 'Bearer signed-in-firebase-id-token') {
            return {
              ok: false,
              status: 403,
              json: async () => ({
                error:
                  'You must confirm that you are at least 18 years old before accessing Breachroom gameplay and AI services.',
              }),
            };
          }
          return { ok: true, status: 200, json: async () => FULL_CATALOG };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AcademyHubView
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onSwitchToDynamic={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    expect(await screen.findByText('Curriculum Topics (10)')).toBeInTheDocument();
    expect(seenAuthHeaders).toEqual(['Bearer signed-in-firebase-id-token']);
    expect(screen.queryByText(/Unable to load Academy catalog/i)).not.toBeInTheDocument();
  });
});
