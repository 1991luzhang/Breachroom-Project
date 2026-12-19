/**
 * @vitest-environment jsdom
 */
import '@testing-library/jest-dom/vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { AuthProvider } from '../src/contexts/AuthContext';
import { ROOMS } from '../src/data/levels';
import {
  createEmptyAcademyProgress,
  type AcademyChallengePublic,
  type AcademyChallengeSummary,
} from '../shared/academy';
import type {
  DynamicChallengePublic,
  DynamicSessionDraft,
  NetworkTopologyData,
} from '../src/types/game';
import { GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID } from '../shared/guestEntitlements';
import { getCampaignRoomHints } from '../server/campaignSolutions';
import { createCampaignFetchHandler } from './helpers/campaignApiMock';

const auditAuthOverride = vi.hoisted(() => ({
  enabled: false,
  user: {
    uid: 'uid-three-mode-audit',
    email: 'audit@example.com',
    displayName: 'AuditOp',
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
      if (!auditAuthOverride.enabled) return real;
      return {
        ...real,
        authReady: true,
        user: auditAuthOverride.user,
        getFreshToken: async () => 'mock-audit-token',
      };
    },
  };
});

const VIEWPORTS = [375, 768, 1024, 1440, 1920] as const;
const THEMES = ['light', 'dark'] as const;

const SHARED_TOPOLOGY: NetworkTopologyData = {
  summary: 'Edge firewall in front of DMZ web tier and internal auth subnet.',
  nodes: [
    { id: 'client', label: 'Internet Client', type: 'endpoint', zone: 'untrusted' },
    { id: 'fw', label: 'fw-edge-01', type: 'firewall', zone: 'perimeter' },
    { id: 'web', label: 'web-dmz-01', type: 'server', zone: 'dmz' },
  ],
  links: [
    { from: 'client', to: 'fw', protocol: 'TCP/443', label: 'Inbound HTTPS' },
    { from: 'fw', to: 'web', protocol: 'TCP/443' },
  ],
};

const ACADEMY_SUMMARY: AcademyChallengeSummary = {
  challengeId: 'audit-academy-1',
  incidentId: 'INC-AUDIT-1',
  topicSlug: 'firewall-acl-security',
  topicTitle: 'Firewall and ACL Security',
  topicOrder: 3,
  orderInTopic: 1,
  title: 'Shadowed Edge ACL Entry',
  difficulty: 'Medium',
  severity: 'High',
  environment: 'Enterprise Perimeter',
  artifactCount: 1,
  estimatedMinutes: 10,
  tags: ['Firewall', 'ACL'],
  learningObjectives: ['Detect shadowed ACL rules'],
};

const ACADEMY_PUBLIC: AcademyChallengePublic = {
  challengeId: 'audit-academy-1',
  topicSlug: 'firewall-acl-security',
  topicTitle: 'Firewall and ACL Security',
  topicOrder: 3,
  orderInTopic: 1,
  title: 'Shadowed Edge ACL Entry',
  difficulty: 'Medium',
  estimatedMinutes: 10,
  incidentId: 'INC-AUDIT-1',
  environment: 'Enterprise Perimeter',
  severity: 'High',
  tags: ['Firewall', 'ACL'],
  briefing: 'Unexpected inbound TCP/445 traffic reached the DMZ segment.',
  objective: 'Identify the shadowed deny statement and propose the corrected rule order.',
  learningObjectives: ['Detect shadowed ACL rules'],
  evidence: [
    {
      id: 'ev-1',
      label: 'fw-edge-01.cfg',
      category: 'Firewall ACL',
      formatHint: 'config',
      content: '10 permit ip any 10.20.0.0 0.0.255.255\n20 deny tcp any any eq 445',
    },
  ],
  topology: SHARED_TOPOLOGY,
  investigationFields: [
    {
      id: 'root_cause',
      label: 'Root Cause',
      prompt: 'Identify the ACL ordering defect.',
      type: 'single_select',
      weight: 100,
      required: true,
      expectedSelectionCount: 1,
      options: [
        { id: 'seq10_shadows_seq20', label: 'Sequence 10 broad permit shadows sequence 20 TCP/445 deny' },
        { id: 'seq20_wrong_port', label: 'Sequence 20 blocks UDP/445 instead of TCP/445' },
        { id: 'missing_acl_binding', label: 'ACL is not applied to any interface' },
        { id: 'nat_bypass', label: 'Static NAT bypasses inbound filtering' },
      ],
    },
  ],
  hintsTotal: 3,
};

function makeDynamicChallenge(
  overrides: Partial<DynamicChallengePublic> = {}
): DynamicChallengePublic {
  return {
    sessionId: 'dyn-audit-sess-1',
    challengeId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
    title: 'Misordered Border ACL Filtering',
    domain: 'Firewall & ACL Hardening',
    difficulty: 'Medium',
    briefing: 'Unauthorized traffic bypassed the edge perimeter policy.',
    objective: 'Diagnose why rule 20 never matches and harden the ACL.',
    evidence: [
      {
        id: 'ev-1',
        label: 'border-acl.txt',
        category: 'ACL Config',
        formatHint: 'config',
        content: 'seq 10 permit ip any 10.20.0.0/16\nseq 20 deny tcp any any eq 445',
      },
    ],
    topology: SHARED_TOPOLOGY,
    hintsTotal: 3,
    hintsRevealed: 0,
    revealedHints: [],
    hintPenaltyPerHint: 75,
    expiresAt: new Date(Date.now() + 3600_000).toISOString(),
    maxScore: 1000,
    attemptsUsed: 0,
    maxAttempts: 3,
    attemptsRemaining: 3,
    savedToLibrary: false,
    ...overrides,
  };
}

function setViewportAndTheme(width: number, theme: 'light' | 'dark') {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => {
      const maxMatch = query.match(/max-width:\s*(\d+)px/);
      const minMatch = query.match(/min-width:\s*(\d+)px/);
      let matches = false;
      if (maxMatch) {
        matches = width <= Number(maxMatch[1]);
      } else if (minMatch) {
        matches = width >= Number(minMatch[1]);
      }
      return {
        matches,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }),
  });
  if (theme === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
}

describe('Comprehensive Three-Mode UI Consistency Audit (Viewports 375–1920 & Light/Dark Themes)', () => {
  afterEach(() => {
    auditAuthOverride.enabled = false;
    cleanup();
    vi.restoreAllMocks();
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
  });

  it('enforces standardized Hint, Ask Gemini, floating portal, and layout consistency across all 3 modes at 375, 768, 1024, 1440, 1920px in light and dark themes', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes(`/api/academy/challenges/${ACADEMY_SUMMARY.challengeId}`)) {
        return new Response(JSON.stringify(ACADEMY_PUBLIC), {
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
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    for (const theme of THEMES) {
      for (const width of VIEWPORTS) {
        setViewportAndTheme(width, theme);

        // 1. Campaign Mode: Hint + AI Assistant side-by-side in bottom-right portal, portaled outside overflow/transform ancestors
        const campaignView = render(
          <div style={{ overflow: 'hidden', transform: 'translateZ(0)' }}>
            <AuthProvider>
              <RoomWorkspace
                room={ROOMS[0]}
                muted={true}
                onToggleMute={vi.fn()}
                onBack={vi.fn()}
                onBackHome={vi.fn()}
                onReadIntel={vi.fn()}
                onCompleteRoom={vi.fn(() => [])}
                onGoNextRoom={vi.fn()}
                onOpenLeaderboard={vi.fn()}
              />
            </AuthProvider>
          </div>
        );

        const campaignHintBtns = document.body.querySelectorAll('button[data-hint-floating="true"]');
        const campaignAiBtns = document.body.querySelectorAll('button[data-ask-gemini-floating="true"]');
        expect(campaignHintBtns).toHaveLength(1);
        expect(campaignAiBtns).toHaveLength(1);
        expect(campaignHintBtns[0].textContent?.trim()).toBe('Hint (0/3)');
        expect(campaignAiBtns[0].textContent?.trim()).toBe('AI Assistant');
        expect(campaignHintBtns[0].className).toContain('min-h-[44px]');
        expect(campaignHintBtns[0].className).toContain('rounded-full');
        // Portaled into document.body (outside transformed/overflow container)
        expect(campaignView.container.querySelector('[data-floating-workspace-actions="true"]')).toBeNull();
        expect(document.body.querySelector('[data-floating-workspace-actions="true"]')?.className).toContain('fixed');
        // No mobile duplicate bottom bar
        expect(screen.queryByRole('region', { name: /Room actions/i })).not.toBeInTheDocument();
        campaignView.unmount();

        // 2. Training Academy: Hint + Ask Gemini side-by-side in bottom-right portal, survives tabs & scroll
        const academyView = render(
          <div style={{ overflow: 'hidden', transform: 'translateZ(0)' }}>
            <AuthProvider>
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
                onBackHome={vi.fn()}
                onOpenChallenge={vi.fn()}
                onRequestSignIn={vi.fn()}
              />
            </AuthProvider>
          </div>
        );
        expect(await screen.findByText(ACADEMY_SUMMARY.title)).toBeInTheDocument();

        const academyHintBtns = document.body.querySelectorAll('button[data-hint-floating="true"]');
        const academyGeminiBtns = document.body.querySelectorAll('button[data-ask-gemini-floating="true"]');
        expect(academyHintBtns).toHaveLength(1);
        expect(academyGeminiBtns).toHaveLength(1);
        expect(academyHintBtns[0].textContent?.trim()).toBe('Hint (0/3)');
        expect(academyGeminiBtns[0].textContent?.trim()).toBe('AI Assistant');
        // Identical button dimensions & pill typography
        for (const btn of [academyHintBtns[0], academyGeminiBtns[0]]) {
          expect(btn.className).toContain('min-h-[44px]');
          expect(btn.className).toContain('rounded-full');
          expect(btn.className).toContain('text-sm');
          expect(btn.className).toContain('font-semibold');
          expect(btn.className).toContain('shadow-lg');
          expect(btn.querySelector('svg')?.getAttribute('class')).toContain('w-4 h-4');
        }
        // Switch tabs + scroll -> controls remain present
        fireEvent.click(screen.getByRole('tab', { name: /Topology/i }));
        await act(async () => {
          window.dispatchEvent(new Event('scroll'));
        });
        expect(document.body.querySelectorAll('button[data-hint-floating="true"]')).toHaveLength(1);
        expect(document.body.querySelectorAll('button[data-ask-gemini-floating="true"]')).toHaveLength(1);
        academyView.unmount();

        // 3. Dynamic Mode: Hint + Ask Gemini, Hint stays visible & coordinated when Ask Gemini opens
        const dynamicChallenge = makeDynamicChallenge();
        const dynamicDraft: DynamicSessionDraft = {
          difficulty: 'Medium',
          selectedDomain: 'Firewall & ACL Hardening',
          challenge: dynamicChallenge,
          answer: '',
          answerFormat: 'selection',
          notes: '',
          bookmarkedEvidenceIds: [],
          markedLines: {},
          evaluation: null,
        };
        const dynamicView = render(
          <div style={{ overflow: 'hidden', transform: 'translateZ(0)' }}>
            <AuthProvider>
              <DynamicChallengeWorkspace
                muted={true}
                onToggleMute={vi.fn()}
                onBackHome={vi.fn()}
                onRequestSignIn={vi.fn()}
                draft={dynamicDraft}
                onDraftChange={vi.fn()}
              />
            </AuthProvider>
          </div>
        );
        expect(await screen.findByText(dynamicChallenge.title)).toBeInTheDocument();
        const dynDock = document.body.querySelector('[data-floating-workspace-actions="true"]') as HTMLElement;
        const dynHint = document.body.querySelector('button[data-hint-floating="true"]') as HTMLButtonElement;
        const dynGemini = document.body.querySelector('button[data-ask-gemini-floating="true"]') as HTMLButtonElement;
        expect(dynHint.textContent?.trim()).toBe('Hint (0/3)');
        expect(dynGemini.textContent?.trim()).toBe('AI Assistant');

        // Open AI Assistant -> Hint remains visible and dock shifts to avoid overlapping drawer/composer
        fireEvent.click(dynGemini);
        expect(await screen.findByLabelText('AI Assistant')).toBeInTheDocument();
        expect(dynDock.getAttribute('data-ask-gemini-open')).toBe('true');
        expect(dynDock.className).toContain('lg:right-[464px]');
        expect(dynDock.className).toContain('bottom-[calc(max(1rem,env(safe-area-inset-bottom))+5.25rem)]');
        expect(dynDock.className).toContain('lg:bottom-[max(6rem,calc(env(safe-area-inset-bottom)+4.5rem))]');
        expect(document.body.querySelector('button[data-hint-floating="true"]')).toBeVisible();
        dynamicView.unmount();
      }
    }
  }, 25000);

  it('keeps Hint (3/3) enabled for reviewing previously revealed hints with zero extra penalties across all 3 modes', async () => {
    const campaignMock = createCampaignFetchHandler();
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const campaignRes = await campaignMock.handle(input, init);
      if (campaignRes) return campaignRes;
      if (url.includes(`/api/academy/challenges/${ACADEMY_SUMMARY.challengeId}`)) {
        return new Response(JSON.stringify(ACADEMY_PUBLIC), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    });

    // Dynamic Mode with 3/3 hints revealed & completed (isCompleted = true)
    const completedDynamicChallenge = makeDynamicChallenge({
      hintsRevealed: 3,
      hintsTotal: 3,
      revealedHints: [
        'Inspect rule 10 CIDR mask scope.',
        'Note TCP/445 rule 20 comes after rule 10 permit.',
        'Move explicit deny rules before broader permits.',
      ],
      attemptsUsed: 1,
      attemptsRemaining: 2,
    });
    const dynamicView = render(
      <AuthProvider>
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
          draft={{
            difficulty: 'Medium',
            selectedDomain: 'Firewall & ACL Hardening',
            challenge: completedDynamicChallenge,
            answer: 'Rule ordering bug',
            answerFormat: 'selection',
            notes: '',
            bookmarkedEvidenceIds: [],
            markedLines: {},
            evaluation: {
              sessionId: completedDynamicChallenge.sessionId,
              resultStatus: 'correct',
              correct: true,
              scorePercent: 100,
              score: 775,
              pointsAwarded: 775,
              maxScore: 1000,
              hintsUsed: 3,
              hintPenalty: 225,
              feedback: 'Solved cleanly.',
              keyPointsCovered: ['ACL rule shadowing'],
              keyPointsMissed: [],
              alreadySubmitted: false,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              canRetry: false,
              completed: true,
              gaveUp: false,
            },
          }}
          onDraftChange={vi.fn()}
        />
      </AuthProvider>
    );
    expect(await screen.findByText(completedDynamicChallenge.title)).toBeInTheDocument();
    const dynHintBtn = screen.getByRole('button', { name: /Hint \(3\/3\)/i });
    expect(dynHintBtn).toBeEnabled();

    fireEvent.click(dynHintBtn);
    const panel = document.body.querySelector('[data-hint-panel="true"]') as HTMLElement;
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent('Inspect rule 10 CIDR mask scope.');
    expect(panel).toHaveTextContent('Move explicit deny rules before broader permits.');
    expect(panel).toHaveTextContent(/All 3 hints revealed — available here anytime for review/i);
    expect(screen.queryByRole('button', { name: /Reveal Next Hint/i })).not.toBeInTheDocument();
    const dynHintCalls = fetchSpy.mock.calls.filter(([input]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return url.includes('/hint');
    });
    expect(dynHintCalls).toHaveLength(0);
    dynamicView.unmount();

    // Training Academy with 3/3 hints revealed & completed
    const academyView = render(
      <AuthProvider>
        <AcademyChallengeWorkspace
          challengeSummary={ACADEMY_SUMMARY}
          progress={{
            ...createEmptyAcademyProgress(ACADEMY_SUMMARY.challengeId, ACADEMY_SUMMARY.topicSlug),
            status: 'completed',
            completed: true,
            revealedHintIndexes: [0, 1, 2],
            revealedHints: ['Hint A', 'Hint B', 'Hint C'],
            bestScorePercent: 100,
          }}
          nextChallengeSummary={null}
          muted={true}
          onToggleMute={vi.fn()}
          cloudSyncStatus="idle"
          cloudSyncError={null}
          onRetryCloudSync={vi.fn()}
          onUpdateProgress={vi.fn()}
          onBackToHub={vi.fn()}
          onBackHome={vi.fn()}
          onOpenChallenge={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );
    const acadHintBtn = await screen.findByRole('button', { name: /Hint \(3\/3\)/i });
    expect(acadHintBtn).toBeEnabled();
    fireEvent.click(acadHintBtn);
    const acadPanel = document.body.querySelector('[data-hint-panel="true"]') as HTMLElement;
    expect(acadPanel).toHaveTextContent('Hint A');
    expect(acadPanel).toHaveTextContent('Hint C');
    expect(screen.queryByRole('button', { name: /Reveal Next Hint/i })).not.toBeInTheDocument();
    const allHintCalls = fetchSpy.mock.calls.filter(([input]) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      return url.includes('/hint');
    });
    expect(allHintCalls).toHaveLength(0);
    academyView.unmount();

    // Campaign Mode: reveal all 3 hints, close & reopen Hint (3/3) -> stays enabled & displays all 3 hints without extra penalty
    vi.useFakeTimers();
    const campaignView = render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[0]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onBackHome={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={vi.fn(() => [])}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /Hint \(0\/3\)/i }));
    fireEvent.click(screen.getByRole('button', { name: /Reveal Next Hint/i }));
    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: /Reveal Next Hint/i }));
    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });
    fireEvent.click(screen.getByRole('button', { name: /Reveal Next Hint/i }));
    await act(async () => {
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(1000);
      await Promise.resolve();
    });
    vi.useRealTimers();
    const campHintBtn = screen.getByRole('button', { name: /Hint \(3\/3\)/i });
    expect(campHintBtn).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Reveal Next Hint/i })).not.toBeInTheDocument();
    // Close and reopen to verify review stays enabled with zero extra penalty
    fireEvent.click(campHintBtn);
    expect(document.body.querySelector('[data-hint-panel="true"]')).not.toBeInTheDocument();
    fireEvent.click(campHintBtn);
    const campPanel = document.body.querySelector('[data-hint-panel="true"]') as HTMLElement;
    expect(campPanel).toBeInTheDocument();
    const room1Hints = getCampaignRoomHints(1, 3);
    expect(campPanel).toHaveTextContent(room1Hints[0]);
    expect(campPanel).toHaveTextContent(room1Hints[2]);
    expect(campPanel).toHaveTextContent(/-225 pts/);
    campaignView.unmount();
  });

  it('standardizes all 10 Campaign puzzles so primary action button precedes View Solution with >=44px touch targets and zero overlapping controls', async () => {
    setViewportAndTheme(375, 'light');
    const campaignMock = createCampaignFetchHandler();
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const campaignRes = await campaignMock.handle(input, init);
      if (campaignRes) return campaignRes;
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    for (const room of ROOMS) {
      auditAuthOverride.enabled = room.id > 2;
      const view = render(
        <AuthProvider>
          <RoomWorkspace
            room={room}
            muted={true}
            onToggleMute={vi.fn()}
            onBack={vi.fn()}
            onBackHome={vi.fn()}
            onReadIntel={vi.fn()}
            onCompleteRoom={vi.fn(() => [])}
            onGoNextRoom={vi.fn()}
            onOpenLeaderboard={vi.fn()}
          />
        </AuthProvider>
      );

      // Exactly 1 floating Hint (0/3) button portaled into document.body; zero Ask Gemini and zero Room actions bar
      const campDock = document.body.querySelector('[data-floating-workspace-actions="true"]') as HTMLElement;
      expect(campDock).toBeInTheDocument();
      expect(campDock.parentElement).toBe(document.body);
      expect(campDock.className).toContain('fixed');
      expect(campDock.className).toContain('right-4');
      expect(campDock.className).toContain('sm:right-6');
      expect(campDock.className).toContain('bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.5rem)]');
      expect(campDock.className).toContain('sm:bottom-[max(6rem,calc(env(safe-area-inset-bottom)+4.5rem))]');
      expect(campDock.className).toContain('z-40');

      const campHintBtns = document.body.querySelectorAll('button[data-hint-floating="true"]');
      expect(campHintBtns).toHaveLength(1);
      expect(campHintBtns[0].textContent?.trim()).toBe('Hint (0/3)');
      expect(campHintBtns[0].className).toContain('min-h-[44px]');
      expect(campHintBtns[0].className).toContain('rounded-full');
      expect(campHintBtns[0].className).toContain('px-4');
      expect(campHintBtns[0].className).toContain('py-2.5');
      expect(campHintBtns[0].className).toContain('text-sm');
      expect(campHintBtns[0].className).toContain('font-semibold');
      expect(campHintBtns[0].className).toContain('shadow-lg');
      const campAiBtns = document.body.querySelectorAll('button[data-ask-gemini-trigger="primary"]');
      expect(campAiBtns).toHaveLength(1);
      expect(campAiBtns[0].textContent?.trim()).toBe('AI Assistant');
      expect(screen.queryByRole('region', { name: /Room actions bar/i })).not.toBeInTheDocument();

      // View Solution sits alongside primary button and appears AFTER the primary button in DOM order
      const viewSolutionBtn = screen.getByTestId('campaign-view-solution-btn') as HTMLButtonElement;
      expect(viewSolutionBtn).toHaveTextContent(/^View Solution$/i);
      expect(viewSolutionBtn.className).toContain('min-h-[44px]');
      const actionGroup = viewSolutionBtn.parentElement as HTMLElement;
      const groupButtons = Array.from(actionGroup.querySelectorAll('button'));
      expect(groupButtons.length).toBeGreaterThanOrEqual(2);
      const viewSolutionIndex = groupButtons.indexOf(viewSolutionBtn);
      expect(viewSolutionIndex).toBeGreaterThan(0);
      const primaryBtn = groupButtons[viewSolutionIndex - 1];
      expect(primaryBtn.className).toContain('min-h-[44px]');

      // Resize across all 5 breakpoints -> floating dock stays mounted & accessible
      for (const width of VIEWPORTS) {
        setViewportAndTheme(width, 'dark');
        await act(async () => {
          window.dispatchEvent(new Event('resize'));
        });
        expect(document.body.querySelectorAll('button[data-hint-floating="true"]')).toHaveLength(1);
      }

      view.unmount();
    }
  });
});
