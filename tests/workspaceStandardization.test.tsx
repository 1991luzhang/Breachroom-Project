// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup, within } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import {
  createEmptyAcademyProgress,
  type AcademyChallengeProgress,
  type AcademyChallengePublic,
  type AcademyChallengeSummary,
} from '../shared/academy';
import type {
  DynamicChallengePublic,
  DynamicSessionDraft,
  NetworkTopologyData,
} from '../src/types/game';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';
import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';

// Stable hoisted mock references so useEffect / useCallback deps never churn in jsdom
const mockGetFreshToken = vi.fn(async () => null);
const mockAuthValue = {
  authReady: true,
  user: null,
  getFreshToken: mockGetFreshToken,
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => mockAuthValue,
}));

const SHARED_TOPOLOGY: NetworkTopologyData = {
  summary: 'Traffic path from edge firewall to internal authentication server.',
  nodes: [
    {
      id: 'fw-edge-01',
      label: 'fw-edge-01',
      type: 'firewall',
      ipOrCidr: '198.51.100.1',
      zone: 'Edge',
      role: 'Perimeter Firewall',
    },
    {
      id: 'auth-core-01',
      label: 'auth-core-01',
      type: 'server',
      ipOrCidr: '10.10.20.15',
      zone: 'Internal',
      role: 'TACACS+ Server',
    },
  ],
  links: [
    {
      from: 'fw-edge-01',
      to: 'auth-core-01',
      label: 'TCP/49 TACACS+',
      protocol: 'TACACS+',
    },
  ],
};

const ACADEMY_SUMMARY: AcademyChallengeSummary = {
  challengeId: 'std-acad-01',
  incidentId: 'ACAD-AAA-01',
  topicSlug: 'aaa-tacacs-radius',
  topicTitle: 'AAA, TACACS+ & RADIUS',
  topicOrder: 1,
  orderInTopic: 1,
  title: 'TACACS+ Fallback Bypass',
  difficulty: 'Medium',
  severity: 'High',
  estimatedMinutes: 15,
  environment: 'Enterprise Core Network',
  artifactCount: 2,
  tags: ['AAA', 'TACACS+'],
  learningObjectives: ['Audit AAA fallback lists'],
};

function makeAcademyPublic(topology: NetworkTopologyData | null): AcademyChallengePublic {
  return {
    ...ACADEMY_SUMMARY,
    briefing: 'Core switches accepted local privilege 15 logins during a brief TACACS+ reachability drop.',
    objective: 'Identify the misconfigured AAA method list and recommend the corrective IOS-XE configuration.',
    evidence: [
      {
        id: 'ev-cfg-1',
        label: 'sw-core-01 running-config',
        category: 'Config',
        formatHint: 'config',
        sourceDevice: 'sw-core-01',
        content: 'aaa authentication login default group tacacs+ local\nusername tempadmin privilege 15 secret 9 $9$abc',
      },
      {
        id: 'ev-log-1',
        label: 'AAA Syslog Excerpt',
        category: 'Syslog',
        formatHint: 'syslog',
        sourceDevice: 'syslog-01',
        content: '%SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: tempadmin] [Source: 10.10.20.99] [localport: 22]',
      },
    ],
    topology,
    investigationFields: [
      {
        id: 'root_cause',
        label: 'Primary Root Cause',
        prompt: 'What AAA misconfiguration permitted privilege 15 fallback?',
        type: 'single_select',
        weight: 100,
        required: true,
        expectedSelectionCount: 1,
        options: [
          { id: 'local_priv15_fallback', label: 'Local privilege 15 fallback account during TACACS+ outage' },
          { id: 'expired_radius_secret', label: 'Expired RADIUS shared secret on VTY lines' },
          { id: 'ssh_v1_downgrade', label: 'SSHv1 protocol downgrade on management interface' },
          { id: 'snmp_write_access', label: 'SNMPv2c read-write community exposure' },
        ],
      },
    ],
    hintsTotal: 3,
  };
}

function makeDynamicChallenge(topology: NetworkTopologyData | null): DynamicChallengePublic {
  return {
    sessionId: '33333333-3333-4333-8333-333333333333',
    challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    incidentId: 'INC-2026-4401',
    title: 'Edge Firewall ACL Shadowing',
    domain: 'Firewall & ACL Hardening',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Enterprise Perimeter',
    maxScore: 1000,
    briefing: 'An explicit deny rule failed to block lateral SSH probing from the DMZ segment.',
    objective: 'Determine which earlier ACE shadowed the deny statement and specify the corrected ACL ordering.',
    evidence: [
      {
        id: 'dyn-ev-1',
        label: 'fw-edge-01 ACL Dump',
        category: 'Config',
        formatHint: 'config',
        sourceDevice: 'fw-edge-01',
        content: '10 permit ip 10.20.0.0 0.0.255.255 any\n20 deny tcp 10.20.1.0 0.0.0.255 any eq 22 log',
      },
    ],
    topology,
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 0,
    expiresAt: '2026-04-10T11:05:00Z',
    recommendedReportSections: ['Root Cause', 'Supporting Evidence', 'Remediation'],
    generatedAt: '2026-04-10T10:05:00Z',
    maxAttempts: 3,
    attemptsUsed: 0,
    attemptsRemaining: 3,
    investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
  };
}

const SAMPLE_SOLUTION = {
  correctSolution: 'Reorder the explicit deny before sequence 10 permit on fw-edge-01.',
  incidentSummary: 'Shadowed permit rule allowed SSH traffic to bypass the explicit deny rule.',
  rootCause: 'Sequence 10 broad permit statement preceded sequence 20 deny rule.',
  supportingEvidence: [
    {
      evidenceId: 'dyn-ev-1',
      artifactLabel: 'fw-edge-01 ACL Dump',
      finding: 'Line 10 broad permit matches before line 20 deny tcp eq 22.',
    },
  ],
  stepByStepExplanation: ['Reorder explicit deny before broad permit statements.'],
  containmentSteps: ['Restrict DMZ SSH sessions immediately.'],
  remediationSteps: ['Replace overly broad permit with least-privilege host rules.'],
  verificationSteps: ['Run packet-tracer and confirm hit counters increment on deny rule.'],
  keyTakeaways: ['Always place specific deny rules before broader permit entries.'],
  keyEvidence: ['fw-edge-01 ACL Dump line 10'],
  cybersecurityConcepts: ['ACL rule ordering'],
  defensiveRecommendations: ['Apply least-privilege egress and lateral SSH ACLs.'],
};

function getSectionOrder(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('[data-workspace-section]')).map(
    (el) => el.getAttribute('data-workspace-section') || ''
  );
}

describe('Workspace Standardization (Training Academy & Dynamic Challenge Mode)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the exact 9-section order and standardized headings in Training Academy', async () => {
    const publicChallenge = makeAcademyPublic(SHARED_TOPOLOGY);
    let currentProgress: AcademyChallengeProgress = createEmptyAcademyProgress(
      ACADEMY_SUMMARY.challengeId,
      ACADEMY_SUMMARY.topicSlug
    );

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/api/academy/challenges/${ACADEMY_SUMMARY.challengeId}/submit`)) {
        return new Response(
          JSON.stringify({
            challengeId: ACADEMY_SUMMARY.challengeId,
            correct: true,
            scorePercent: 100,
            passingScorePercent: 80,
            feedbackSummary: 'Complete and accurate AAA remediation.',
            fieldResults: [
              {
                fieldId: 'root_cause',
                label: 'Primary Root Cause',
                earnedWeight: 100,
                maxWeight: 100,
                scorePercent: 100,
                status: 'correct',
                feedback: 'Correct.',
              },
            ],
            whatYouGotRight: ['Identified local privilege 15 fallback'],
            whatYouMissed: [],
            recommendedNextSteps: [],
            solutionBreakdown: {
              canonicalAnswersByField: {
                root_cause: 'Remove stale privilege 15 account and restrict local fallback.',
              },
              incidentSummary: SAMPLE_SOLUTION.incidentSummary,
              rootCause: SAMPLE_SOLUTION.rootCause,
              supportingEvidence: [
                {
                  artifactId: 'ev-cfg-1',
                  artifactLabel: 'sw-core-01 running-config',
                  finding: 'Line 1 configures local fallback with stale privilege 15 user tempadmin.',
                  supportsConclusion: 'Permits local account authentication during TACACS+ outage.',
                },
              ],
              stepByStepWalkthrough: SAMPLE_SOLUTION.stepByStepExplanation,
              containmentSteps: SAMPLE_SOLUTION.containmentSteps,
              remediationSteps: SAMPLE_SOLUTION.remediationSteps,
              verificationSteps: SAMPLE_SOLUTION.verificationSteps,
              keyTakeaways: SAMPLE_SOLUTION.keyTakeaways,
              mitreTechniques: ['T1078'],
              references: [],
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes(`/api/academy/challenges/${ACADEMY_SUMMARY.challengeId}`)) {
        return new Response(JSON.stringify(publicChallenge), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    const onUpdateProgress = vi.fn((updated: AcademyChallengeProgress) => {
      currentProgress = updated;
    });

    const { container, rerender } = render(
      <AcademyChallengeWorkspace
        challengeSummary={ACADEMY_SUMMARY}
        progress={currentProgress}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="synced"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={onUpdateProgress}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    expect(await screen.findByText(ACADEMY_SUMMARY.title)).toBeInTheDocument();

    // Before submission: exact first 7 sections in order
    expect(getSectionOrder(container)).toEqual([
      'header',
      'briefing',
      'objective',
      'evidence-topology',
      'investigation-tasks',
      'notes',
      'submission',
    ]);

    // Standardized header controls: Back to Training Academy, Favorite (Hint moved to floating dock)
    const headerEl = container.querySelector('[data-workspace-section="header"]') as HTMLElement;
    expect(screen.getByRole('button', { name: /Back to Training Academy/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Favorite$/i })).toBeInTheDocument();
    const floatingHintBtn = document.body.querySelector(
      'button[data-hint-floating="true"]'
    ) as HTMLButtonElement;
    expect(floatingHintBtn).toBeInTheDocument();
    expect(floatingHintBtn).toHaveTextContent('Hint (0/3)');
    expect(headerEl).not.toContainElement(floatingHintBtn);
    expect(screen.getByTestId('hint-usage-counter')).toHaveTextContent('(0/3)');

    // Side-by-side Evidence / Topology and Investigation Tasks grid on desktop
    const academySplit = container.querySelector('[data-workspace-split="evidence-tasks"]') as HTMLElement;
    expect(academySplit).toBeInTheDocument();
    expect(academySplit.className).toContain('lg:grid-cols-12');
    expect(academySplit).toContainElement(
      container.querySelector('[data-workspace-section="evidence-topology"]') as HTMLElement
    );
    expect(academySplit).toContainElement(
      container.querySelector('[data-workspace-section="investigation-tasks"]') as HTMLElement
    );

    // Standardized section headings
    expect(screen.getByRole('heading', { name: 'Incident Briefing' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Investigation Objective' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Investigation Tasks' })).toBeInTheDocument();
    const notesInput = screen.getByRole('textbox', { name: /Notes/i }) as HTMLTextAreaElement;
    expect(notesInput).toBeInTheDocument();

    // Notes persist when switching Evidence <-> Topology tabs
    fireEvent.change(notesInput, { target: { value: 'tempadmin logged in via fallback' } });
    fireEvent.click(screen.getByRole('tab', { name: /Topology/i }));
    expect(notesInput.value).toBe('tempadmin logged in via fallback');
    fireEvent.click(screen.getByRole('tab', { name: /Evidence/i }));
    expect(notesInput.value).toBe('tempadmin logged in via fallback');

    // Submit -> unlocks Evaluation Feedback (section 8) & Solution & Analysis (section 9)
    fireEvent.click(
      screen.getByLabelText('Local privilege 15 fallback account during TACACS+ outage')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Evaluation Feedback' })).toBeInTheDocument();
    });

    rerender(
      <AcademyChallengeWorkspace
        challengeSummary={ACADEMY_SUMMARY}
        progress={currentProgress}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="synced"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={onUpdateProgress}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );

    expect(await screen.findByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
    expect(getSectionOrder(container)).toEqual([
      'header',
      'briefing',
      'objective',
      'evidence-topology',
      'investigation-tasks',
      'notes',
      'submission',
      'evaluation-feedback',
      'solution-analysis',
    ]);
    expect(screen.getAllByRole('button', { name: /Back to Training Academy/i })).toHaveLength(2);
  });

  it('renders the exact 9-section order, standardized headings, Favorite/Hint controls, and Submit -> Re-submit flow in Dynamic Challenge Mode', async () => {
    const challenge = makeDynamicChallenge(SHARED_TOPOLOGY);
    const draft: DynamicSessionDraft = {
      difficulty: 'Medium',
      selectedDomain: 'Firewall & ACL Hardening',
      challenge,
      answer: '',
      answerFormat: 'selection',
      notes: '',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      evaluation: null,
    };

    let submitCall = 0;
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('/submit')) {
        submitCall += 1;
        if (submitCall === 1) {
          return new Response(
            JSON.stringify({
              sessionId: challenge.sessionId,
              resultStatus: 'partially_correct',
              correct: false,
              scorePercent: 50,
              score: 500,
              pointsAwarded: 500,
              maxScore: 1000,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Partial analysis — mention sequence 10 shadowing sequence 20.',
              whatYouGotRight: ['Identified ACL issue on fw-edge-01'],
              whatYouMissed: ['Did not specify rule reordering'],
              recommendedNextSteps: ['Explain how rule 10 shadows rule 20.'],
              rubricBreakdown: [
                {
                  category: 'Primary Root Cause',
                  assessment: 'partial',
                  scorePercent: 60,
                  maxWeight: 40,
                  rationale: 'Mention sequence 10 shadowing sequence 20 explicitly.',
                },
                {
                  category: 'Remediation Controls',
                  assessment: 'missing',
                  scorePercent: 0,
                  maxWeight: 60,
                  rationale: 'Specify reordering sequence 20 deny before sequence 10 permit.',
                },
              ],
              fieldResults: [
                {
                  fieldId: 'root_cause',
                  label: 'Primary Root Cause',
                  earnedWeight: 40,
                  maxWeight: 40,
                  scorePercent: 100,
                  status: 'correct',
                  feedback: 'Identified ACL shadowing.',
                },
                {
                  fieldId: 'remediation',
                  label: 'Remediation Controls',
                  earnedWeight: 0,
                  maxWeight: 60,
                  scorePercent: 0,
                  status: 'partial',
                  feedback: 'Mention sequence 10 shadowing sequence 20 explicitly.',
                },
              ],
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              canRetry: true,
              completed: false,
              gaveUp: false,
              solutionBreakdown: null,
              alreadySubmitted: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            sessionId: challenge.sessionId,
            resultStatus: 'correct',
            correct: true,
            scorePercent: 95,
            score: 950,
            pointsAwarded: 950,
            maxScore: 1000,
            hintsUsed: 0,
            hintPenalty: 0,
            feedback: 'Accurate root cause and remediation.',
            whatYouGotRight: ['Identified sequence 10 shadowing sequence 20'],
            whatYouMissed: [],
            recommendedNextSteps: [],
            attemptsUsed: 2,
            maxAttempts: 3,
            attemptsRemaining: 1,
            canRetry: false,
            completed: true,
            gaveUp: false,
            solutionBreakdown: SAMPLE_SOLUTION,
            alreadySubmitted: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          authenticated: false,
          tier: 'guest',
          status: 'active',
          allowedDifficulties: ['Easy', 'Medium', 'Hard'],
          allowedDomainCategories: ['All'],
          dailyDynamicLimit: 2,
          dailyDynamicUsed: 0,
          dailyDynamicRemaining: 2,
          monthlyDynamicLimit: 10,
          monthlyDynamicUsed: 0,
          monthlyDynamicRemaining: 10,
          canSaveChallenges: false,
          canAskGemini: true,
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });

    function StatefulDynamicHarness() {
      const [currentDraft, setCurrentDraft] = React.useState<DynamicSessionDraft>(draft);
      return (
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
          draft={currentDraft}
          onDraftChange={setCurrentDraft}
        />
      );
    }

    const { container } = render(<StatefulDynamicHarness />);

    expect(await screen.findByText(challenge.title)).toBeInTheDocument();

    // Initial 7-section order matches Academy identically
    expect(getSectionOrder(container)).toEqual([
      'header',
      'briefing',
      'objective',
      'evidence-topology',
      'investigation-tasks',
      'notes',
      'submission',
    ]);

    // Upper-right Favorite control + Floating Hint near Ask Gemini match standardized layout
    const dynamicHeaderEl = container.querySelector(
      '[data-workspace-section="header"]'
    ) as HTMLElement;
    const favBtn = screen.getByRole('button', { name: /^Favorite$/i });
    expect(favBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(favBtn);
    expect(screen.getByRole('button', { name: /^Favorited$/i })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    const dynamicFloatingHintBtn = document.body.querySelector(
      'button[data-hint-floating="true"]'
    ) as HTMLButtonElement;
    expect(dynamicFloatingHintBtn).toBeInTheDocument();
    expect(dynamicFloatingHintBtn).toHaveTextContent('Hint (0/3)');
    expect(dynamicHeaderEl).not.toContainElement(dynamicFloatingHintBtn);
    expect(screen.getByTestId('hint-usage-counter')).toHaveTextContent('(0/3)');

    // Side-by-side Evidence / Topology and Investigation Tasks grid on desktop
    const dynamicSplit = container.querySelector('[data-workspace-split="evidence-tasks"]') as HTMLElement;
    expect(dynamicSplit).toBeInTheDocument();
    expect(dynamicSplit.className).toContain('lg:grid-cols-12');
    expect(dynamicSplit).toContainElement(
      container.querySelector('[data-workspace-section="evidence-topology"]') as HTMLElement
    );
    expect(dynamicSplit).toContainElement(
      container.querySelector('[data-workspace-section="investigation-tasks"]') as HTMLElement
    );

    // Standardized headings
    expect(screen.getByRole('heading', { name: 'Incident Briefing' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Investigation Objective' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Investigation Tasks' })).toBeInTheDocument();
    const notesInput = screen.getByRole('textbox', { name: /Notes/i }) as HTMLTextAreaElement;
    expect(notesInput).toBeInTheDocument();

    // Notes persist when switching Evidence <-> Topology tabs
    fireEvent.change(notesInput, { target: { value: 'Line 10 permits 10.20.0.0/16' } });
    fireEvent.click(screen.getByRole('tab', { name: /Topology/i }));
    expect(notesInput.value).toBe('Line 10 permits 10.20.0.0/16');
    fireEvent.click(screen.getByRole('tab', { name: /Evidence/i }));
    expect(notesInput.value).toBe('Line 10 permits 10.20.0.0/16');

    // Free-form mode & format toggle are completely removed; selection-based Investigation Task fields render directly
    expect(screen.queryByRole('button', { name: /Free-Form/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Structured Report/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Your Investigation Answer/i)).not.toBeInTheDocument();
    expect(container.querySelectorAll('[data-investigation-task-field]').length).toBeGreaterThanOrEqual(2);

    // Submit Answer -> partial result -> button becomes "Re-submit Answer", inline per-field feedback renders, & selection is preserved
    const rootCauseOptA = document.querySelector(
      '#dynamic-field-root_cause input[value="opt_a"]'
    ) as HTMLInputElement;
    const remediationOptA = document.querySelector(
      '#dynamic-field-remediation input[value="opt_a"]'
    ) as HTMLInputElement;
    fireEvent.click(rootCauseOptA);
    fireEvent.click(remediationOptA);
    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));

    expect(await screen.findByRole('heading', { name: 'Evaluation Feedback' })).toBeInTheDocument();
    expect(
      (document.querySelector('#dynamic-field-root_cause input[value="opt_a"]') as HTMLInputElement)
        .checked
    ).toBe(true);
    const tasksSection = container.querySelector(
      '[data-workspace-section="investigation-tasks"]'
    ) as HTMLElement;
    expect(
      within(tasksSection).getByText(/Mention sequence 10 shadowing sequence 20 explicitly\./i)
    ).toBeInTheDocument();
    const resubmitBtn = screen.getByRole('button', { name: 'Re-submit Answer' });
    expect(resubmitBtn).toBeEnabled();

    // Editing a graded task field marks it as modified since last check (matching Academy behavior)
    const remediationOptB = document.querySelector(
      '#dynamic-field-remediation input[value="opt_b"]'
    ) as HTMLInputElement;
    fireEvent.click(remediationOptB);
    expect(
      screen.getByText(/Modified since last check — re-submit to verify your updated response\./i)
    ).toBeInTheDocument();

    // Re-submit Answer -> solved -> Solution & Analysis unlocks at section 9
    fireEvent.click(resubmitBtn);
    expect(await screen.findByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
    expect(getSectionOrder(container)).toEqual([
      'header',
      'briefing',
      'objective',
      'evidence-topology',
      'investigation-tasks',
      'notes',
      'submission',
      'evaluation-feedback',
      'solution-analysis',
    ]);
  });

  it('hides the Topology tab in both workspaces when no meaningful topology data is available', async () => {
    const academyWithoutTopology = makeAcademyPublic(null);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/api/academy/challenges/${ACADEMY_SUMMARY.challengeId}`)) {
        return new Response(JSON.stringify(academyWithoutTopology), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          authenticated: false,
          tier: 'guest',
          status: 'active',
          allowedDifficulties: ['Easy', 'Medium', 'Hard'],
          allowedDomainCategories: ['All'],
          dailyDynamicLimit: 2,
          dailyDynamicUsed: 0,
          dailyDynamicRemaining: 2,
          monthlyDynamicLimit: 10,
          monthlyDynamicUsed: 0,
          monthlyDynamicRemaining: 10,
          canSaveChallenges: false,
          canAskGemini: true,
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });

    const academyView = render(
      <AcademyChallengeWorkspace
        challengeSummary={ACADEMY_SUMMARY}
        progress={createEmptyAcademyProgress(ACADEMY_SUMMARY.challengeId, ACADEMY_SUMMARY.topicSlug)}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={vi.fn()}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );
    expect(await screen.findByText(ACADEMY_SUMMARY.title)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Topology/i })).not.toBeInTheDocument();
    academyView.unmount();

    const dynamicWithoutTopology = makeDynamicChallenge({
      summary: 'Only one node — not meaningful.',
      nodes: [SHARED_TOPOLOGY.nodes[0]],
      links: [],
    });
    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        draft={{
          difficulty: 'Medium',
          selectedDomain: 'Firewall & ACL Hardening',
          challenge: dynamicWithoutTopology,
          answer: '',
          answerFormat: 'selection',
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          evaluation: null,
        }}
        onDraftChange={vi.fn()}
      />
    );
    expect(await screen.findByText(dynamicWithoutTopology.title)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Topology/i })).not.toBeInTheDocument();
  });

  it('renders the persistent floating bottom-right Ask Gemini button in both Academy and Dynamic modes and opens/closes the drawer cleanly', async () => {
    const publicChallenge = makeAcademyPublic(SHARED_TOPOLOGY);
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/api/academy/challenges/${ACADEMY_SUMMARY.challengeId}`)) {
        return new Response(JSON.stringify(publicChallenge), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify({
          authenticated: false,
          tier: 'guest',
          status: 'active',
          allowedDifficulties: ['Easy', 'Medium', 'Hard'],
          allowedDomainCategories: ['All'],
          dailyDynamicLimit: 2,
          dailyDynamicUsed: 0,
          dailyDynamicRemaining: 2,
          monthlyDynamicLimit: 10,
          monthlyDynamicUsed: 0,
          monthlyDynamicRemaining: 10,
          canSaveChallenges: false,
          canAskGemini: true,
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      );
    });

    // 1. Academy floating dock with Hint (Campaign format) + Ask Gemini
    const academyView = render(
      <AcademyChallengeWorkspace
        challengeSummary={ACADEMY_SUMMARY}
        progress={createEmptyAcademyProgress(ACADEMY_SUMMARY.challengeId, ACADEMY_SUMMARY.topicSlug)}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="idle"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={vi.fn()}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );
    expect(await screen.findByText(ACADEMY_SUMMARY.title)).toBeInTheDocument();
    const academyFloatingDock = document.body.querySelector(
      '[data-floating-workspace-actions="true"]'
    ) as HTMLElement | null;
    const academyFloatingHintBtn = document.body.querySelector(
      'button[data-hint-floating="true"]'
    ) as HTMLButtonElement | null;
    const academyFloatingBtn = document.body.querySelector(
      'button[data-ask-gemini-trigger="primary"][data-ask-gemini-floating="true"]'
    ) as HTMLButtonElement | null;
    expect(academyFloatingDock).toBeTruthy();
    expect(academyFloatingDock?.className).toContain('fixed');
    expect(academyFloatingHintBtn).toBeTruthy();
    expect(academyFloatingHintBtn?.textContent?.trim()).toBe('Hint (0/3)');
    expect(academyFloatingDock).toContainElement(academyFloatingHintBtn);
    expect(academyFloatingBtn).toBeTruthy();
    expect(academyFloatingDock).toContainElement(academyFloatingBtn);
    expect(academyFloatingBtn?.textContent?.trim()).toBe('AI Assistant');

    fireEvent.click(academyFloatingBtn!);
    expect(await screen.findByLabelText('AI Assistant')).toBeInTheDocument();
    expect(academyFloatingDock?.getAttribute('data-ask-gemini-open')).toBe('true');
    expect(academyFloatingDock?.className).toContain('lg:right-[464px]');
    expect(academyFloatingBtn?.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.querySelector('button[data-hint-floating="true"]')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close AI Assistant' }));
    await waitFor(() => {
      expect(academyFloatingDock?.getAttribute('data-ask-gemini-open')).toBe('false');
    });
    academyView.unmount();

    // 2. Dynamic floating dock with Hint (Campaign format) + AI Assistant
    const dynamicChallenge = makeDynamicChallenge(SHARED_TOPOLOGY);
    const dynamicView = render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        draft={{
          difficulty: 'Medium',
          selectedDomain: 'Firewall & ACL Hardening',
          challenge: dynamicChallenge,
          answer: '',
          answerFormat: 'selection',
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          evaluation: null,
        }}
        onDraftChange={vi.fn()}
      />
    );
    expect(await screen.findByText(dynamicChallenge.title)).toBeInTheDocument();
    const dynamicFloatingDock = document.body.querySelector(
      '[data-floating-workspace-actions="true"]'
    ) as HTMLElement | null;
    const dynamicFloatingHintBtn = document.body.querySelector(
      'button[data-hint-floating="true"]'
    ) as HTMLButtonElement | null;
    const dynamicFloatingBtn = document.body.querySelector(
      'button[data-ask-gemini-trigger="primary"][data-ask-gemini-floating="true"]'
    ) as HTMLButtonElement | null;
    expect(dynamicFloatingDock).toBeTruthy();
    expect(dynamicFloatingDock?.className).toContain('fixed');
    expect(dynamicFloatingHintBtn).toBeTruthy();
    expect(dynamicFloatingHintBtn?.textContent?.trim()).toBe('Hint (0/3)');
    expect(dynamicFloatingDock).toContainElement(dynamicFloatingHintBtn);
    expect(dynamicFloatingBtn).toBeTruthy();
    expect(dynamicFloatingDock).toContainElement(dynamicFloatingBtn);
    expect(dynamicFloatingBtn?.textContent?.trim()).toBe('AI Assistant');

    fireEvent.click(dynamicFloatingBtn!);
    expect(await screen.findByLabelText('AI Assistant')).toBeInTheDocument();
    expect(dynamicFloatingDock?.getAttribute('data-ask-gemini-open')).toBe('true');
    expect(dynamicFloatingDock?.className).toContain('lg:right-[464px]');
    expect(dynamicFloatingBtn?.getAttribute('aria-expanded')).toBe('true');
    expect(document.body.querySelector('button[data-hint-floating="true"]')).toBeTruthy();
  });

  it('does not render legacy free-text archive UI and disables submission when selection fields are absent', async () => {
    const challengeWithoutFields: DynamicChallengePublic = {
      ...makeDynamicChallenge(SHARED_TOPOLOGY),
      investigationFields: undefined,
    };
    render(
      <DynamicChallengeWorkspace
        muted={true}
        onToggleMute={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
        draft={{
          difficulty: 'Medium',
          selectedDomain: 'Firewall & ACL Hardening',
          challenge: challengeWithoutFields,
          answer: '',
          answerFormat: 'selection',
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          evaluation: null,
        }}
        onDraftChange={vi.fn()}
      />
    );

    expect(await screen.findByText(challengeWithoutFields.title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Free-Form/i })).not.toBeInTheDocument();
    expect(screen.queryByTestId('legacy-dynamic-readonly-notice')).not.toBeInTheDocument();
    expect(screen.getByText('Selection Tasks Unavailable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Submit Answer/i })).toBeDisabled();
  });
});
