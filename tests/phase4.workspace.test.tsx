// @vitest-environment jsdom
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { LeaderboardView } from '../src/components/LeaderboardView';
import { AuthProvider } from '../src/contexts/AuthContext';
import type { PlayerProgress } from '../src/types/game';
import { SAMPLE_DYNAMIC_SELECTION_FIELDS } from './helpers/dynamicSelectionFixture';

const authOverride = vi.hoisted(() => ({
  enabled: false,
  user: {
    uid: 'uid-phase4-op',
    email: 'phase4@example.com',
    displayName: 'Phase4Op',
    emailVerified: true,
  },
}));

vi.mock('../src/contexts/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('../src/contexts/AuthContext')>(
    '../src/contexts/AuthContext'
  );
  return {
    ...actual,
    useAuth: () => {
      const real = actual.useAuth();
      if (!authOverride.enabled) return real;
      return {
        ...real,
        authReady: true,
        user: authOverride.user,
        getFreshToken: async () => 'mock-phase4-token',
      };
    },
  };
});

const SAMPLE_MEDIUM_CHALLENGE = {
  sessionId: '33333333-3333-4333-8333-333333333333',
  incidentId: 'INC-2026-4402',
  environment: 'Enterprise Core & Campus AAA',
  severity: 'High',
  title: 'TACACS+ Authorization Fallback & Privilege Escalation',
  domain: 'AAA, TACACS+ and RADIUS',
  difficulty: 'Medium',
  briefing: 'NetOps detected unauthorized configuration changes on core-sw-01.',
  objective: 'Correlate AAA telemetry, identify root cause, and specify safe remediation.',
  evidence: [
    {
      id: 'ev-1',
      label: 'TACACS+ Accounting CSV',
      category: 'AAA Log',
      content:
        'Timestamp,User,Device,Command\n2026-11-04T09:10:00Z,ops_read,core-sw-01,show running-config\n2026-11-04T09:14:22Z,ops_read,core-sw-01,configure terminal\n2026-11-04T09:15:01Z,ops_read,core-sw-01,username backdoor priv 15',
    },
    {
      id: 'ev-2',
      label: 'Core Switch AAA Config',
      category: 'Switch Config',
      content:
        'aaa new-model\naaa authentication login VTY group tacacs+ local\naaa authorization exec default group tacacs+ if-authenticated',
    },
  ],
  topology: {
    summary: 'Campus management plane connecting NetOps jump host to core-sw-01 and TACACS+.',
    nodes: [
      {
        id: 'node-jump',
        label: 'NetOps Jump Host',
        type: 'endpoint',
        ipOrCidr: '198.51.100.20/32',
        zone: 'Mgmt VLAN 99',
        role: 'Bastion SSH workstation',
        evidenceIds: ['ev-1'],
      },
      {
        id: 'node-sw',
        label: 'core-sw-01',
        type: 'switch',
        ipOrCidr: '10.99.0.10/24',
        zone: 'Core Infra',
        role: 'Distribution Layer 3 switch',
        evidenceIds: ['ev-2'],
      },
    ],
    links: [
      {
        from: 'node-jump',
        to: 'node-sw',
        protocol: 'SSH/22',
        label: 'OOB Mgmt',
      },
    ],
  },
  recommendedReportSections: [
    'rootCause',
    'supportingEvidence',
    'containment',
    'remediation',
    'verification',
  ],
  hintsTotal: 3,
  hintsRevealed: 0,
  revealedHints: [],
  hintPenaltyPerHint: 75,
  maxScore: 1500,
  attemptsUsed: 0,
  maxAttempts: 3,
  attemptsRemaining: 3,
  investigationFields: SAMPLE_DYNAMIC_SELECTION_FIELDS,
};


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

describe('Phase 4.6 & 4.7 — Investigation Workspace, Topology, Rubric UI & Unified Untimed Mode', () => {
  beforeEach(() => {
    authOverride.enabled = false;
    window.localStorage.clear();
  });

  it('supports categorized 26-domain selection, EvidenceExplorer interactions without spoilers, Topology jump-to-evidence, Structured Report, Notebook, and Rubric Breakdown', async () => {
    authOverride.enabled = true;
    let lastSubmittedAnswer = '';

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: true,
              tier: 'free',
              status: 'active',
              dailyUsed: 0,
              dailyLimit: 5,
              monthlyUsed: 0,
              monthlyLimit: 10,
              allowedDifficulties: ['Easy', 'Medium'],
              currentPeriodEnd: null,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library')) {
          return {
            ok: true,
            json: async () => ({
              items: [],
              totalFiltered: 0,
              page: 1,
              pageSize: 12,
              totalPages: 1,
              summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/stats')) {
          return {
            ok: true,
            json: async () => ({
              challengesAttempted: 0,
              challengesSolved: 0,
              totalPoints: 0,
              averageScorePercent: 0,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/generate')) {
          return {
            ok: true,
            json: async () => SAMPLE_MEDIUM_CHALLENGE,
          };
        }
        if (url.includes('/submit')) {
          const body = JSON.parse(String(init?.body ?? '{}')) as {
            answer?: string;
            answers?: Record<string, string | string[]>;
          };
          lastSubmittedAnswer = JSON.stringify(body);
          return {
            ok: true,
            json: async () => ({
              sessionId: SAMPLE_MEDIUM_CHALLENGE.sessionId,
              resultStatus: 'partially_correct',
              correct: false,
              scorePercent: 68,
              score: 1020,
              pointsAwarded: 1020,
              maxScore: 1500,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Solid root-cause analysis on TACACS+ authorization fallback.',
              whatYouGotRight: ['Identified if-authenticated fallback bypass'],
              whatYouMissed: ['Did not specify post-remediation verification command'],
              unsupportedAssumptions: ['Assumed TACACS+ shared secret was leaked without log evidence'],
              dangerousRecommendations: ['Removing local console fallback could risk admin lockout'],
              rubricBreakdown: [
                {
                  category: 'Root Cause Identification',
                  scorePercent: 90,
                  maxWeight: 35,
                  assessment: 'strong',
                  rationale: 'Pinpointed the TACACS+ exec authorization fallback accurately.',
                },
                {
                  category: 'Verification',
                  scorePercent: 25,
                  maxWeight: 20,
                  assessment: 'partial',
                  rationale: 'Add a non-privileged test session to confirm enforcement.',
                },
              ],
              recommendedNextSteps: ['Add explicit verification steps before resubmitting.'],
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              canRetry: true,
              completed: false,
              gaveUp: false,
              solutionBreakdown: null,
              alreadySubmitted: false,
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'Not found' }) };
      })
    );

    render(
      <AuthProvider>
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );

    // 1. Verify categorized domain selector + Random Domain button + Learning Mode default
    expect(screen.getByRole('button', { name: 'Routing & Core' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Identity & PKI' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Identity & PKI' }));
    const domainSelect = screen.getByLabelText('Cybersecurity Domain') as HTMLSelectElement;
    const optionValues = Array.from(domainSelect.options).map((o) => o.value);
    expect(optionValues).toContain('AAA, TACACS+ and RADIUS');
    expect(optionValues).not.toContain('Routing Security and BGP');
    fireEvent.change(domainSelect, { target: { value: 'AAA, TACACS+ and RADIUS' } });
    expect(domainSelect.value).toBe('AAA, TACACS+ and RADIUS');
    expect(screen.getByRole('button', { name: 'Random Domain' })).toBeInTheDocument();

    // Generate challenge
    fireEvent.click(await screen.findByRole('button', { name: 'Generate New Challenge' }));
    expect(
      await screen.findByText('TACACS+ Authorization Fallback & Privilege Escalation')
    ).toBeInTheDocument();

    // Secondary metadata (Incident ID) lives cleanly inside the Challenge details and actions overflow menu
    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));
    const challengeMenu = screen.getByRole('menu', { name: 'Challenge options' });
    expect(within(challengeMenu).getByText('INC-2026-4402')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));

    // Unified untimed mode has no Learning/Timed Mode selector or elapsed timer
    expect(screen.queryByRole('button', { name: 'Learning Mode' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Timed Mode' })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Elapsed challenge timer')).not.toBeInTheDocument();

    // 2. EvidenceExplorer: defaults to Formatted View (table) for CSV, zero lines auto-marked; user marks line 3 suspicious, bookmarks via overflow menu, switches Raw View & back
    const evidenceSection = screen.getByRole('region', { name: 'Evidence Explorer' });
    expect(within(evidenceSection).getByRole('table')).toBeInTheDocument();
    fireEvent.click(within(evidenceSection).getByRole('button', { name: 'Filters and display settings' }));
    expect(within(evidenceSection).getByRole('button', { name: 'Marked (0)' })).toBeInTheDocument();
    fireEvent.click(within(evidenceSection).getAllByRole('button', { name: 'Mark line 3 suspicious' })[0]);
    expect(within(evidenceSection).getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();

    fireEvent.click(within(evidenceSection).getByRole('button', { name: 'Artifact actions' }));
    fireEvent.click(within(evidenceSection).getByRole('menuitem', { name: 'Bookmark Artifact' }));
    expect(within(evidenceSection).getByRole('button', { name: 'Bookmarked (1)' })).toBeInTheDocument();

    fireEvent.click(within(evidenceSection).getByRole('button', { name: 'Raw View' }));
    expect(within(evidenceSection).queryByRole('table')).not.toBeInTheDocument();
    fireEvent.click(within(evidenceSection).getByRole('button', { name: 'Formatted View' }));
    expect(within(evidenceSection).getByRole('table')).toBeInTheDocument();

    // 3. NetworkTopologyViewer: neutral display & clicking Inspect switches active artifact in EvidenceExplorer
    fireEvent.click(screen.getByRole('tab', { name: /Topology/i }));
    const topologySection = await screen.findByRole('region', { name: 'Network Topology' });
    expect(topologySection).toBeInTheDocument();
    fireEvent.click(within(topologySection).getByRole('button', { name: 'core-sw-01' }));
    fireEvent.click(
      within(topologySection).getByRole('button', { name: 'Inspect: Core Switch AAA Config' })
    );
    expect(within(evidenceSection).getByText('aaa new-model')).toBeInTheDocument();

    // 4. Selection Investigation Tasks (Free-Form toggle removed) + Private Notebook (notebook must NOT be submitted)
    const notebookInput = screen.getAllByLabelText(/Investigation Notebook/i)[0] as HTMLTextAreaElement;
    fireEvent.change(notebookInput, {
      target: { value: 'PRIVATE_NOTE_DO_NOT_SUBMIT' },
    });

    expect(screen.queryByRole('button', { name: /Free-Form/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Structured Report/i })).not.toBeInTheDocument();
    fireEvent.click(
      document.querySelector('#dynamic-field-root_cause input[value="opt_a"]') as HTMLInputElement
    );
    fireEvent.click(
      document.querySelector('#dynamic-field-remediation input[value="opt_a"]') as HTMLInputElement
    );
    fireEvent.click(
      document.querySelector('#dynamic-field-remediation input[value="opt_b"]') as HTMLInputElement
    );

    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));

    // 5. Verify submitted payload sends deterministic selection answers, excludes private notebook, and rubric breakdown + callouts render
    expect(await screen.findByText('Rubric Breakdown')).toBeInTheDocument();
    const submittedPayload = JSON.parse(lastSubmittedAnswer);
    expect(submittedPayload.answers).toEqual({
      root_cause: 'opt_a',
      remediation: ['opt_a', 'opt_b'],
    });
    expect(lastSubmittedAnswer).not.toContain('PRIVATE_NOTE_DO_NOT_SUBMIT');
    expect(screen.getByText('Root Cause Identification')).toBeInTheDocument();
    expect(screen.getByText('Unsupported Assumptions')).toBeInTheDocument();
    expect(screen.getByText('Operational & Safety Warnings')).toBeInTheDocument();
  });

  it('runs Campaign Mode and Dynamic Challenge Mode in unified untimed mode without timers or play-mode toggles, and preserves Dynamic draft state when switching modes in App', async () => {
    authOverride.enabled = true;
    const savedDynamicItems: Array<Record<string, unknown>> = [];
    let savedDynamicDraft: Record<string, unknown> | null = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/account/progress')) {
          return {
            ok: true,
            json: async () => ({
              progress: {
                uid: 'uid-phase4-op',
                callsign: 'Phase4Op',
                completedRooms: {},
                readIntelIds: [],
                unlockedAchievements: [],
              },
              entitlement: {
                authenticated: true,
                tier: 'free',
                status: 'active',
                dailyUsed: 0,
                dailyLimit: 5,
                monthlyUsed: 0,
                monthlyLimit: 10,
                allowedDifficulties: ['Easy', 'Medium'],
                currentPeriodEnd: null,
              },
              leaderboardRank: null,
              totalRankedPlayers: 0,
            }),
          };
        }
        if (url.includes('/api/campaign/rooms/')) {
          if (url.includes('/session')) {
            return {
              ok: true,
              json: async () => ({
                sessionId: 'sess-p4-r1',
                hintsRevealed: 0,
                mistakes: 0,
                attemptsUsed: 0,
                attemptsRemaining: 3,
                maxAttempts: 3,
                isReplay: false,
              }),
            };
          }
          return { ok: true, json: async () => ({}) };
        }
        if (url.includes('/api/account/entitlements')) {
          return {
            ok: true,
            json: async () => ({
              authenticated: true,
              tier: 'free',
              status: 'active',
              dailyUsed: 0,
              dailyLimit: 5,
              monthlyUsed: 0,
              monthlyLimit: 10,
              allowedDifficulties: ['Easy', 'Medium'],
              currentPeriodEnd: null,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library/') && url.includes('/resume')) {
          return {
            ok: true,
            json: async () => ({
              challenge: {
                ...SAMPLE_MEDIUM_CHALLENGE,
                challengeId: SAMPLE_MEDIUM_CHALLENGE.sessionId,
              },
              entry: savedDynamicItems[0],
              draftState: savedDynamicDraft,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library/') && url.includes('/draft')) {
          if (typeof init?.body === 'string') {
            savedDynamicDraft = JSON.parse(init.body) as Record<string, unknown>;
          }
          return {
            ok: true,
            json: async () => ({ ok: true, draftRevision: 1 }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library/') && url.includes('/sync')) {
          return {
            ok: true,
            json: async () => ({ ok: true, entry: savedDynamicItems[0] }),
          };
        }
        if (url.includes('/api/dynamic-challenges/library')) {
          return {
            ok: true,
            json: async () => ({
              items: savedDynamicItems,
              totalFiltered: savedDynamicItems.length,
              page: 1,
              pageSize: 12,
              totalPages: 1,
              summary: {
                total: savedDynamicItems.length,
                unfinished: savedDynamicItems.length,
                completed: 0,
                favorites: 0,
                limit: 100,
              },
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/stats')) {
          return {
            ok: true,
            json: async () => ({
              challengesAttempted: 0,
              challengesSolved: 0,
              totalPoints: 0,
              averageScorePercent: 0,
            }),
          };
        }
        if (url.includes('/api/dynamic-challenges/generate')) {
          const generatedChallenge = {
            ...SAMPLE_MEDIUM_CHALLENGE,
            challengeId: SAMPLE_MEDIUM_CHALLENGE.sessionId,
          };
          if (savedDynamicItems.length === 0) {
            savedDynamicItems.push({
              challengeId: generatedChallenge.challengeId,
              incidentId: generatedChallenge.incidentId,
              title: generatedChallenge.title,
              domain: generatedChallenge.domain,
              difficulty: generatedChallenge.difficulty,
              severity: generatedChallenge.severity,
              environment: generatedChallenge.environment,
              maxScore: generatedChallenge.maxScore,
              source: 'live_generated',
              version: 2,
              generatedAt: '2026-11-04T09:15:00.000Z',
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
              lastPlayedAt: '2026-11-04T09:15:00.000Z',
              completedAt: null,
              hasDraft: false,
            });
          }
          return {
            ok: true,
            json: async () => generatedChallenge,
          };
        }
        return { ok: true, json: async () => ({ entries: [] }) };
      })
    );

    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    // Landing page presents the 3 primary modes (Training Academy, Dynamic Challenge Mode, Campaign Mode)
    const modesSection = await screen.findByRole('region', { name: 'Game Modes' });
    expect(within(modesSection).getAllByRole('button')).toHaveLength(3);

    // Campaign Mode runs in unified untimed mode -> no mode toggles and no visible room elapsed timer
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    expect(await screen.findByText('Campaign Mode · Prove Your Skills')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Learning Mode' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Timed Mode' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Enter Room' }));
    expect(await screen.findByRole('button', { name: 'Flag Phishing' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Room elapsed timer')).not.toBeInTheDocument();
    expect(screen.queryByText(/Learning Mode/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Timed Mode/i)).not.toBeInTheDocument();

    // Navigate Back to Home -> Dynamic Challenge Mode, generate a challenge, mark a line + type draft answer, go Home -> Campaign -> Home -> Dynamic -> state preserved!
    expect(screen.getByRole('button', { name: /Back to Home/i })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to Campaign' }));
    expect(
      screen.queryByRole('button', { name: /Train in Dynamic Challenge Mode/i })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Back to Home/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Explore Dynamic Mode' }));
    expect(await screen.findByRole('region', { name: 'Saved Challenges Library' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'New Challenge' }));
    expect(await screen.findByRole('button', { name: 'Generate New Challenge' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Back to Home/i })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Switch to Campaign Mode/i })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Generate New Challenge' }));
    expect(
      await screen.findByText('TACACS+ Authorization Fallback & Privilege Escalation')
    ).toBeInTheDocument();

    fireEvent.click(
      document.querySelector('#dynamic-field-root_cause input[value="opt_b"]') as HTMLInputElement
    );
    fireEvent.click(screen.getByRole('button', { name: 'Mark line 2 suspicious' }));

    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));
    expect(
      screen.queryByRole('menuitem', { name: 'Switch to Campaign Mode' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Back to Home' }));
    fireEvent.click(screen.getByRole('button', { name: 'Enter Campaign' }));
    expect(await screen.findByText('Campaign Mode · Prove Your Skills')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Back to Home/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Explore Dynamic Mode' }));
    const dynamicLibrary = await screen.findByRole('region', { name: 'Saved Challenges Library' });
    fireEvent.click(within(dynamicLibrary).getByRole('button', { name: /^Resume$/i }));
    await screen.findByText('TACACS+ Authorization Fallback & Privilege Escalation');
    expect(
      (document.querySelector('#dynamic-field-root_cause input[value="opt_b"]') as HTMLInputElement)
        .checked
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Filters and display settings' }));
    expect(screen.getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();
  });

  it('displays untimed Campaign Leaderboard totals without elapsed time columns while preserving sequential room progression', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ entries: [] }),
      }))
    );

    const mixedProgress: PlayerProgress = {
      playerId: 'p-test',
      callsign: 'Analyst_01',
      completedRooms: {
        1: {
          roomId: 1,
          bestScore: 1000,
          bestTimeSeconds: 60,
          hintsUsed: 0,
          attempts: 1,
          completedAt: '2026-12-10T10:00:00Z',
          verified: true,
        },
        2: {
          roomId: 2,
          bestScore: 1100,
          hintsUsed: 0,
          attempts: 1,
          completedAt: '2026-12-10T10:15:00Z',
          verified: false, // Local guest completion
        },
      },
      unlockedAchievements: ['first_breach'],
      readIntelIds: [],
      muted: true,
    };

    const { unmount } = render(
      <AuthProvider>
        <LeaderboardView
          progress={mixedProgress}
          onUpdateCallsign={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );

    // Ranked summary counts ONLY verified Room 1 (1 / 10, 1,000 pts), has no Elapsed Time metric, and excludes local Room 2
    expect(await screen.findByText('1 / 10')).toBeInTheDocument();
    expect(screen.getByText('1,000')).toBeInTheDocument();
    expect(screen.queryByText('Elapsed Time')).not.toBeInTheDocument();
    expect(screen.getByText(/1 local unverified completion is excluded/i)).toBeInTheDocument();
    unmount();

    // Sequential Campaign progression: authenticated user with verified Room 2 completion unlocks Room 3
    authOverride.enabled = true;
    const verifiedThroughRoom2: PlayerProgress = {
      ...mixedProgress,
      completedRooms: {
        ...mixedProgress.completedRooms,
        2: {
          ...mixedProgress.completedRooms[2],
          verified: true,
        },
      },
    };
    const onLaunchRoom = vi.fn();
    render(
      <AuthProvider>
        <CampaignModeView
          progress={verifiedThroughRoom2}
          subView="rooms"
          onChangeSubView={vi.fn()}
          difficultyFilter="All"
          onChangeDifficultyFilter={vi.fn()}
          highestUnlockedRoom={3}
          onLaunchRoom={onLaunchRoom}
          onUpdateCallsign={vi.fn()}
          onBackHome={vi.fn()}
          onSwitchToDynamic={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );

    const enterRoomButtons = screen.getAllByRole('button', { name: 'Enter Room' });
    expect(enterRoomButtons).toHaveLength(1);
    fireEvent.click(enterRoomButtons[0]);
    expect(onLaunchRoom).toHaveBeenCalledWith(3, 'play');
  });
});
