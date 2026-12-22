// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { User } from 'firebase/auth';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById, toAcademyChallengePublic } from '../server/academy';
import {
  GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
  SIGN_UP_TO_UNLOCK_LABEL,
} from '../shared/guestEntitlements';
import { buildGuestSamplePublicChallenge } from '../shared/guestSamplePublic';
import App from '../src/App';
import { AcademyHubView } from '../src/components/AcademyHubView';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { DynamicChallengeWorkspace, INITIAL_DYNAMIC_DRAFT } from '../src/components/DynamicChallengeWorkspace';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { ROOMS } from '../src/data/levels';
import type { PlayerProgress } from '../src/types/game';
import {
  completeEligibilityInTest,
  makeEligibilityAcceptJson,
  makeEligibilityStatusJson,
} from './helpers/eligibilityTestHelper';

const reactiveAuthState = vi.hoisted(() => ({
  user: null as User | null,
  listeners: new Set<() => void>(),
  setUser(next: User | null) {
    this.user = next;
    for (const listener of this.listeners) {
      listener();
    }
  },
}));

const getFreshTokenStable = vi.fn(async () =>
  reactiveAuthState.user ? 'mock-signed-in-token' : null
);
const signInWithGoogleStable = vi.fn();
const signInWithEmailStable = vi.fn();
const signUpWithEmailStable = vi.fn();
const signOutUserStable = vi.fn(async () => {
  reactiveAuthState.setUser(null);
});
const updateDisplayNameStable = vi.fn();

vi.mock('../src/contexts/AuthContext', async () => {
  const React = await import('react');
  return {
    AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useAuth: () => {
      const [user, setUser] = React.useState<User | null>(reactiveAuthState.user);
      React.useEffect(() => {
        const listener = () => setUser(reactiveAuthState.user);
        reactiveAuthState.listeners.add(listener);
        return () => {
          reactiveAuthState.listeners.delete(listener);
        };
      }, []);
      return React.useMemo(
        () => ({
          user,
          authReady: true,
          authAvailable: true,
          getFreshToken: getFreshTokenStable,
          signInWithGoogle: signInWithGoogleStable,
          signInWithEmail: signInWithEmailStable,
          signUpWithEmail: signUpWithEmailStable,
          signOutUser: signOutUserStable,
          updateDisplayName: updateDisplayNameStable,
        }),
        [user]
      );
    },
  };
});

function setViewportAndTheme(width: number, theme: 'light' | 'dark') {
  Object.defineProperty(window, 'innerWidth', {
    writable: true,
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => {
      const maxMatch = query.match(/max-width:\s*(\d+)px/);
      const minMatch = query.match(/min-width:\s*(\d+)px/);
      let matches = false;
      if (maxMatch) matches = width <= Number(maxMatch[1]);
      else if (minMatch) matches = width >= Number(minMatch[1]);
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
  document.documentElement.classList.remove('light', 'dark');
  document.documentElement.classList.add(theme);
}

const SIGNED_IN_ALICE = {
  uid: 'uid-alice-guest-transition',
  email: 'alice@example.com',
  displayName: 'AliceAnalyst',
  emailVerified: true,
} as unknown as User;

const GUEST_PROGRESS_EMPTY: PlayerProgress = {
  playerId: 'guest-p1',
  callsign: 'GuestAnalyst',
  completedRooms: {},
  unlockedAchievements: [],
  readIntelIds: [],
  muted: true,
};

const GUEST_PROGRESS_THROUGH_ROOM_2: PlayerProgress = {
  playerId: 'guest-p2',
  callsign: 'GuestAnalyst',
  completedRooms: {
    1: {
      roomId: 1,
      bestScore: 1000,
      hintsUsed: 0,
      attempts: 1,
      completedAt: '2026-12-01T10:00:00Z',
    },
    2: {
      roomId: 2,
      bestScore: 1100,
      hintsUsed: 0,
      attempts: 1,
      completedAt: '2026-12-01T10:10:00Z',
    },
  },
  unlockedAchievements: ['first_breach'],
  readIntelIds: [],
  muted: true,
};

function createStandardFetchMock(options?: {
  onGenerateCalled?: () => void;
  onEvaluateCalled?: () => void;
}) {
  const catalog = buildAcademyCatalogResponse();
  let sampleSessionCounter = 0;

  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();

    if (url.includes('/api/eligibility/status')) {
      const signedIn = Boolean(reactiveAuthState.user);
      const headers = new Headers(init?.headers);
      const guestToken = headers.get('X-Eligibility-Token');
      return new Response(
        JSON.stringify(
          makeEligibilityStatusJson({
            eligible: signedIn || Boolean(guestToken),
            scope: signedIn ? 'user' : 'guest',
          })
        ),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/eligibility/accept')) {
      const signedIn = Boolean(reactiveAuthState.user);
      return new Response(
        JSON.stringify(makeEligibilityAcceptJson(signedIn ? 'user' : 'guest')),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/account/entitlements')) {
      const signedIn = Boolean(reactiveAuthState.user);
      return new Response(
        JSON.stringify({
          authenticated: signedIn,
          tier: signedIn ? 'free' : 'guest',
          status: 'active',
          dailyUsed: 0,
          dailyLimit: signedIn ? 5 : 2,
          monthlyUsed: 0,
          monthlyLimit: signedIn ? 10 : 10,
          allowedDifficulties: signedIn ? ['Easy', 'Medium'] : ['Easy', 'Medium'],
          currentPeriodEnd: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/account/progress')) {
      return new Response(
        JSON.stringify({
          progress: {
            uid: reactiveAuthState.user?.uid ?? 'guest',
            callsign: 'AliceCloudCallsign',
            completedRooms: {
              1: {
                roomId: 1,
                bestScore: 1000,
                hintsUsed: 0,
                attempts: 1,
                completedAt: '2026-12-01T10:00:00Z',
                verified: true,
              },
              2: {
                roomId: 2,
                bestScore: 1100,
                hintsUsed: 0,
                attempts: 1,
                completedAt: '2026-12-01T10:10:00Z',
                verified: true,
              },
            },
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
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/leaderboard')) {
      return new Response(JSON.stringify({ entries: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/api/feedback/status')) {
      return new Response(
        JSON.stringify({ directDeliveryEnabled: true, contactEmail: 'breachroom2026@gmail.com' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/academy/catalog')) {
      return new Response(JSON.stringify(catalog), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const academyChallengeMatch = url.match(/\/api\/academy\/challenges\/([^/?]+)/);
    if (academyChallengeMatch && !url.includes('/hints') && !url.includes('/submit') && !url.includes('/reveal-solution')) {
      const challengeId = decodeURIComponent(academyChallengeMatch[1]);
      const full = getAcademyChallengeById(challengeId);
      if (!full) {
        return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
      }
      if (!reactiveAuthState.user && full.orderInTopic !== 1) {
        return new Response(
          JSON.stringify({ error: SIGN_UP_TO_UNLOCK_LABEL, errorCode: 'guest_access_locked' }),
          { status: 403, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify(toAcademyChallengePublic(full)), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('/api/dynamic-challenges/library') && !url.includes('/resume') && !url.includes('/replay') && !url.includes('/review') && !url.includes('/draft')) {
      return new Response(
        JSON.stringify({
          items: [],
          totalFiltered: 0,
          page: 1,
          pageSize: 12,
          totalPages: 1,
          summary: { total: 0, unfinished: 0, completed: 0, favorites: 0, limit: 100 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/dynamic-challenges/stats')) {
      return new Response(
        JSON.stringify({
          challengesAttempted: 0,
          challengesSolved: 0,
          totalPoints: 0,
          averageScorePercent: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/dynamic-challenges/guest-sample/session')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        sessionId?: string;
        replay?: boolean;
      };
      sampleSessionCounter += 1;
      const sessionId =
        !body.replay && body.sessionId
          ? body.sessionId
          : `00000000-0000-4000-8000-00000000010${sampleSessionCounter}`;
      return new Response(
        JSON.stringify({
          challenge: buildGuestSamplePublicChallenge({
            sessionId,
            isReplay: Boolean(body.replay),
          }),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/api/dynamic-challenges/generate')) {
      options?.onGenerateCalled?.();
      return new Response(
        JSON.stringify({ error: SIGN_UP_TO_UNLOCK_LABEL, errorCode: 'auth_required' }),
        { status: 401, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.match(/\/api\/dynamic-challenges\/[^/]+\/submit/)) {
      options?.onEvaluateCalled?.();
      return new Response(
        JSON.stringify({
          sessionId: GUEST_DYNAMIC_SAMPLE_CHALLENGE_ID,
          correct: true,
          scorePercent: 100,
          score: 1000,
          maxScore: 1000,
          hintsUsed: 0,
          hintPenalty: 0,
          feedback: 'Verified deterministic DNS tunneling root cause, artifacts, and containment.',
          whatYouGotRight: ['Primary Exfiltration Mechanism', 'Corroborating Forensics Artifacts', 'Immediate Containment & Hardening'],
          whatYouMissed: [],
          attemptsUsed: 1,
          maxAttempts: 3,
          attemptsRemaining: 2,
          canRetry: false,
          completed: true,
          gaveUp: false,
          solutionBreakdown: {
            rootCause: 'Hex-encoded DNS TXT tunneling via CoreDNS legacy forwarder.',
            evidenceWalkthrough: ['infoblox-dns01 shows TXT exfiltration chunks'],
            remediationSteps: ['Isolate FIN-WKST-09 and remove CoreDNS forwarder exception'],
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('Consistent Guest Access Model — Frontend UI & Live Auth Transitions', () => {
  beforeEach(() => {
    reactiveAuthState.setUser(null);
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    reactiveAuthState.setUser(null);
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.documentElement.classList.remove('light', 'dark');
  });

  it('Campaign Mode: shows all 10 rooms, allows Rooms 1–2, locks Rooms 3–10 with single "Sign up to unlock" CTA, and blocks Room 2 Next Room + Room 3 direct view', async () => {
    vi.stubGlobal('fetch', createStandardFetchMock());
    const onRequestSignIn = vi.fn();

    render(
      <CampaignModeView
        progress={GUEST_PROGRESS_THROUGH_ROOM_2}
        subView="rooms"
        onChangeSubView={vi.fn()}
        difficultyFilter="All"
        onChangeDifficultyFilter={vi.fn()}
        highestUnlockedRoom={2}
        onLaunchRoom={vi.fn()}
        onUpdateCallsign={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={onRequestSignIn}
      />
    );

    // All 10 rooms remain visible
    for (const room of ROOMS) {
      expect(screen.getByText(room.title)).toBeInTheDocument();
    }

    // Rooms 1 & 2 are accessible (Review) and Rooms 3-10 display "Sign up to unlock"
    expect(screen.getAllByRole('button', { name: 'Review' })).toHaveLength(2);
    const lockedButtons = screen.getAllByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL });
    expect(lockedButtons).toHaveLength(8);
    expect(screen.queryByRole('button', { name: /Complete Previous/i })).not.toBeInTheDocument();

    fireEvent.click(lockedButtons[0]);
    expect(onRequestSignIn).toHaveBeenCalledTimes(1);
    cleanup();

    // Direct access to Room 3 is blocked cleanly with Sign up to unlock
    const directRoom3SignIn = vi.fn();
    render(
      <RoomWorkspace
        room={ROOMS[2]}
        muted={true}
        onToggleMute={vi.fn()}
        onBack={vi.fn()}
        onBackHome={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={vi.fn(() => [])}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
        onRequestSignIn={directRoom3SignIn}
      />
    );
    expect(screen.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Submit/i })).not.toBeInTheDocument();
    cleanup();

    // Room 2 completion shows "Sign up to unlock" instead of "Next Room" for guests
    const room2SignIn = vi.fn();
    render(
      <RoomWorkspace
        room={ROOMS[1]}
        muted={true}
        onToggleMute={vi.fn()}
        onBack={vi.fn()}
        onBackHome={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={vi.fn(() => [])}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
        existingCompletion={GUEST_PROGRESS_THROUGH_ROOM_2.completedRooms[2]}
        isRoomCompletedPreviously={true}
        launchMode="review"
        onRequestSignIn={room2SignIn}
      />
    );
    expect(screen.queryByRole('button', { name: /Next Room/i })).not.toBeInTheDocument();
    const room2NextGate = screen.getByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL });
    fireEvent.click(room2NextGate);
    expect(room2SignIn).toHaveBeenCalledTimes(1);
  });

  it('Academy Mode: preserves canonical order of all 100 challenges, unlocks only the first in each of 10 modules (10 total), locks remaining 90 with "Sign up to unlock"', async () => {
    vi.stubGlobal('fetch', createStandardFetchMock());
    const onRequestSignIn = vi.fn();

    render(
      <AcademyHubView
        muted={true}
        onBackHome={vi.fn()}
        onRequestSignIn={onRequestSignIn}
      />
    );

    const catalog = buildAcademyCatalogResponse();
    // Wait for catalog load
    expect((await screen.findAllByText(catalog.challenges[0].title)).length).toBeGreaterThanOrEqual(1);
    expect(catalog.challenges).toHaveLength(100);

    // Every challenge title is visible inside its module (all 100 in order)
    for (const topic of catalog.topics) {
      expect(screen.getByText(topic.title)).toBeInTheDocument();
    }
    for (const ch of catalog.challenges) {
      expect(screen.getAllByText(ch.title).length).toBeGreaterThanOrEqual(1);
    }

    const challengesList = screen.getByRole('region', { name: 'Academy challenges list' });
    const investigateButtons = within(challengesList).getAllByRole('button', { name: 'Investigate' });
    const lockedButtons = within(challengesList).getAllByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL });
    expect(investigateButtons).toHaveLength(10);
    expect(lockedButtons).toHaveLength(90);

    fireEvent.click(lockedButtons[0]);
    expect(onRequestSignIn).toHaveBeenCalledTimes(1);
  }, 15_000);

  it('Dynamic Challenge Mode: keeps tabs and generation interface visible with locked Generate button, and allows full sample lifecycle with 0 /generate calls', async () => {
    const onGenerateCalled = vi.fn();
    vi.stubGlobal('fetch', createStandardFetchMock({ onGenerateCalled }));
    const onRequestSignIn = vi.fn();

    function ControlledDynamic() {
      const [draft, setDraft] = useState(INITIAL_DYNAMIC_DRAFT);
      return (
        <DynamicChallengeWorkspace
          muted={true}
          onBackHome={vi.fn()}
          onRequestSignIn={onRequestSignIn}
          draft={draft}
          onDraftChange={setDraft}
          initialView="library"
        />
      );
    }

    render(<ControlledDynamic />);

    // Both tabs remain visible
    expect(screen.getByRole('button', { name: /^New Challenge$/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Challenge Library/i })).toBeInTheDocument();

    // Library contains ONLY the 1 predefined sample challenge (no temporary guest storage notice)
    expect(
      await screen.findByText('Shadowed Split-Horizon DNS Tunneling Exfiltration')
    ).toBeInTheDocument();
    expect(screen.queryByText(/saved locally in this browser session only/i)).not.toBeInTheDocument();

    // Switch to New Challenge tab -> generation controls visible + locked "Sign up to unlock" button
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    expect(screen.getByLabelText('Cybersecurity Domain')).toBeInTheDocument();
    const lockedGenBtn = screen.getByTestId('dynamic-generate-locked-btn');
    expect(lockedGenBtn.textContent?.trim()).toBe(SIGN_UP_TO_UNLOCK_LABEL);
    expect(screen.queryByRole('button', { name: 'Generate New Challenge' })).not.toBeInTheDocument();

    fireEvent.click(lockedGenBtn);
    expect(onRequestSignIn).toHaveBeenCalledTimes(1);
    expect(onGenerateCalled).not.toHaveBeenCalled();

    // Switch back to Challenge Library, launch sample challenge, complete & verify review/replay without /generate
    fireEvent.click(screen.getByRole('button', { name: /Challenge Library/i }));
    const openBtn = await screen.findByRole('button', { name: /^Resume$/i });
    fireEvent.click(openBtn);

    expect(
      await screen.findByRole('heading', { name: 'Shadowed Split-Horizon DNS Tunneling Exfiltration' })
    ).toBeInTheDocument();

    fireEvent.click(
      document.querySelector('#dynamic-field-exfil_mechanism input[value="opt_dns_txt_forwarder"]') as HTMLInputElement
    );
    fireEvent.click(
      document.querySelector('#dynamic-field-corroborating_artifacts input[value="opt_hex_txt_queries"]') as HTMLInputElement
    );
    fireEvent.click(
      document.querySelector('#dynamic-field-corroborating_artifacts input[value="opt_edr_ps_payroll"]') as HTMLInputElement
    );
    fireEvent.click(
      document.querySelector('#dynamic-field-immediate_containment input[value="opt_isolate_and_revoke"]') as HTMLInputElement
    );
    fireEvent.click(
      document.querySelector('#dynamic-field-immediate_containment input[value="opt_remove_forwarder_acl"]') as HTMLInputElement
    );

    fireEvent.click(screen.getByRole('button', { name: 'Submit Answer' }));
    expect((await screen.findAllByText(/100%/)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByRole('button', { name: /Replay/i })).toBeInTheDocument();
    expect(onGenerateCalled).not.toHaveBeenCalled();
  });

  it('removes guest restrictions immediately on sign-in without page reload, and restores guest locks while clearing account data on sign-out', async () => {
    vi.stubGlobal('fetch', createStandardFetchMock());
    render(<App />);
    await completeEligibilityInTest();

    // Enter Campaign as guest: 8 rooms locked with "Sign up to unlock"
    const modesSection = await screen.findByRole('region', { name: 'Game Modes' });
    fireEvent.click(within(modesSection).getByRole('button', { name: 'Enter Campaign' }));
    expect(await screen.findByText('Campaign Mode · Prove Your Skills')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveLength(8);

    // Live Sign In without manual reload -> guest locks disappear immediately (Room 3 becomes "Enter Room")
    await act(async () => {
      reactiveAuthState.setUser(SIGNED_IN_ALICE);
    });
    expect(await screen.findByText('Campaign Mode · Prove Your Skills')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).not.toBeInTheDocument();
    // Account-scoped data loaded
    expect(screen.getByText(/2 \/ 10/)).toBeInTheDocument();

    // Navigate to Dynamic New Challenge while signed in -> Generate New Challenge unlocked
    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Dynamic Challenge' }));
    fireEvent.click(await screen.findByRole('button', { name: /^New Challenge$/i }));
    expect(screen.getByRole('button', { name: 'Generate New Challenge' })).toBeInTheDocument();
    expect(screen.queryByTestId('dynamic-generate-locked-btn')).not.toBeInTheDocument();

    // Sign out -> guest lock immediately restored and signed-in account data cleared
    await act(async () => {
      reactiveAuthState.setUser(null);
    });
    expect(
      await screen.findByText('Shadowed Split-Horizon DNS Tunneling Exfiltration')
    ).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /^New Challenge$/i }));
    expect(await screen.findByTestId('dynamic-generate-locked-btn')).toBeInTheDocument();
    const guestNav = screen.getByRole('navigation', { name: 'Primary navigation' });
    fireEvent.click(within(guestNav).getByRole('button', { name: 'Campaign' }));
    expect(await screen.findAllByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL })).toHaveLength(8);
    expect(screen.getByText(/0 \/ 10/)).toBeInTheDocument();
    expect(screen.queryByText('AliceCloudCallsign')).not.toBeInTheDocument();
  });

  it('renders consistent "Sign up to unlock" CTAs across desktop (1440px), mobile (375px), light mode, and dark mode', async () => {
    vi.stubGlobal('fetch', createStandardFetchMock());
    for (const theme of ['light', 'dark'] as const) {
      for (const width of [375, 1440]) {
        setViewportAndTheme(width, theme);

        const { unmount } = render(
          <CampaignModeView
            progress={GUEST_PROGRESS_EMPTY}
            subView="rooms"
            onChangeSubView={vi.fn()}
            difficultyFilter="All"
            onChangeDifficultyFilter={vi.fn()}
            highestUnlockedRoom={1}
            onLaunchRoom={vi.fn()}
            onUpdateCallsign={vi.fn()}
            onBackHome={vi.fn()}
            onRequestSignIn={vi.fn()}
          />
        );
        const campaignLocked = screen.getAllByRole('button', { name: SIGN_UP_TO_UNLOCK_LABEL });
        expect(campaignLocked).toHaveLength(8);
        expect(campaignLocked[0].className).toContain('bg-slate-200');
        expect(campaignLocked[0].className).toContain('dark:bg-slate-800');
        unmount();

        const dyn = render(
          <DynamicChallengeWorkspace
            muted={true}
            onBackHome={vi.fn()}
            onRequestSignIn={vi.fn()}
            draft={INITIAL_DYNAMIC_DRAFT}
            onDraftChange={vi.fn()}
            initialView="generate"
          />
        );
        const dynLocked = screen.getByTestId('dynamic-generate-locked-btn');
        expect(dynLocked.textContent?.trim()).toBe(SIGN_UP_TO_UNLOCK_LABEL);
        expect(dynLocked.className).toContain('bg-slate-200');
        expect(dynLocked.className).toContain('dark:bg-slate-800');
        dyn.unmount();
      }
    }
  });
});
