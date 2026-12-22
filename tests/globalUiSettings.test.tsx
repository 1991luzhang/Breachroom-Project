// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';
import App from '../src/App';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import {
  DynamicChallengeWorkspace,
  INITIAL_DYNAMIC_DRAFT,
} from '../src/components/DynamicChallengeWorkspace';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { UiSettingsProvider } from '../src/contexts/UiSettingsContext';
import { ROOMS } from '../src/data/levels';
import { soundFX } from '../src/utils/sound';
import {
  DEFAULT_UI_SETTINGS,
  UI_SETTINGS_STORAGE_KEY,
  setGlobalMuted,
  setGlobalTheme,
  syncUiSettingsFromStorage,
} from '../src/utils/uiSettings';
import {
  completeEligibilityInTest,
  createMockEligibilityFetchState,
  tryHandleEligibilityMockFetch,
} from './helpers/eligibilityTestHelper';

// Hoisted stable auth mock to prevent effect loops in workspace components
const getFreshTokenStable = vi.fn(async () => null as string | null);
const stableAuthState = {
  user: null,
  authReady: true,
  authAvailable: true,
  getFreshToken: getFreshTokenStable,
  signInWithGoogle: vi.fn(),
  signInWithEmail: vi.fn(),
  signUpWithEmail: vi.fn(),
  signOutUser: vi.fn(),
  updateDisplayName: vi.fn(),
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => stableAuthState,
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function getNonGlobalMuteControls(): HTMLElement[] {
  const buttons = screen.queryAllByRole('button');
  const menuitems = screen.queryAllByRole('menuitem');
  const all = [...buttons, ...menuitems];
  return all.filter((el) => {
    if (el.getAttribute('data-testid') === 'global-sound-toggle') return false;
    const label = `${el.getAttribute('aria-label') ?? ''} ${el.textContent ?? ''}`.trim();
    return /\b(mute|unmute|sound effects)\b/i.test(label);
  });
}

function createMockFetch() {
  const eligibilityState = createMockEligibilityFetchState();
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const eligRes = tryHandleEligibilityMockFetch(input, init, eligibilityState);
    if (eligRes) return eligRes;
    const url = typeof input === 'string' ? input : input.toString();
    if (url.includes('/api/account/entitlements')) {
      return new Response(
        JSON.stringify({
          authenticated: false,
          tier: 'guest',
          status: 'none',
          dailyUsed: 0,
          dailyLimit: 2,
          monthlyUsed: 0,
          monthlyLimit: 2,
          allowedDifficulties: ['Easy', 'Medium'],
          currentPeriodEnd: null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/dynamic-challenges/library')) {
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
    if (url.includes('/api/leaderboard')) {
      return new Response(
        JSON.stringify({ entries: [] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.includes('/api/feedback/status')) {
      return new Response(
        JSON.stringify({ directDeliveryEnabled: true, contactEmail: 'breachroom2026@gmail.com' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
}

describe('Global UI Settings: Centralized Sound Control & Light/Dark Theme', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
    setGlobalTheme(DEFAULT_UI_SETTINGS.theme);
    setGlobalMuted(DEFAULT_UI_SETTINGS.muted);
    soundFX.setMuted(false);
    window.localStorage.clear();
    syncUiSettingsFromStorage();
    vi.stubGlobal('fetch', createMockFetch());
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.localStorage.clear();
    window.sessionStorage.clear();
    setGlobalTheme('dark');
    setGlobalMuted(false);
  });

  it('orders primary navigation tabs as Home, Campaign, Academy, Dynamic Challenge, Leaderboard to match homepage mode cards', async () => {
    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    const tabLabels = Array.from(nav.querySelectorAll('button')).map((btn) =>
      btn.textContent?.trim()
    );
    expect(tabLabels).toEqual([
      'Home',
      'Campaign',
      'Academy',
      'Dynamic Challenge',
      'Leaderboard',
    ]);
  });

  it('navigates directly to the Challenge Library page when clicking the Dynamic Challenge navigation tab', async () => {
    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    const nav = screen.getByRole('navigation', { name: 'Primary navigation' });
    const dynamicTab = Array.from(nav.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Dynamic Challenge'
    )!;

    // 1. Clicking Dynamic Challenge tab from Home opens Challenge Library directly
    fireEvent.click(dynamicTab);
    const libraryBtn = await screen.findByRole('button', { name: /Challenge Library/i });
    expect(libraryBtn).toHaveAttribute('aria-pressed', 'true');
    expect(
      await screen.findByText(/Shadowed Split-Horizon DNS Tunneling Exfiltration/i)
    ).toBeTruthy();

    // 2. Switching to New Challenge and clicking Dynamic Challenge tab again returns to Challenge Library
    fireEvent.click(screen.getByRole('button', { name: /^New Challenge$/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Challenge Library/i })).toHaveAttribute(
        'aria-pressed',
        'false'
      );
    });

    fireEvent.click(dynamicTab);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Challenge Library/i })).toHaveAttribute(
        'aria-pressed',
        'true'
      );
    });
    expect(
      await screen.findByText(/Shadowed Split-Horizon DNS Tunneling Exfiltration/i)
    ).toBeTruthy();
  });

  it('defaults to dark mode and unmuted audio, and toggles theme immediately without reload or network calls', async () => {
    const fetchMock = createMockFetch();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    // Default state: dark mode, unmuted
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(soundFX.isMuted()).toBe(false);

    const themeToggle = screen.getByTestId('global-theme-toggle');
    const soundToggle = screen.getByTestId('global-sound-toggle');

    expect(themeToggle).toHaveAttribute('aria-label', 'Switch to light mode');
    expect(themeToggle).toHaveAttribute('aria-pressed', 'false');
    expect(soundToggle).toHaveAttribute('aria-label', 'Mute audio');
    expect(soundToggle).toHaveAttribute('aria-pressed', 'false');

    const callsBeforeToggle = fetchMock.mock.calls.length;

    // Switch to light mode
    fireEvent.click(themeToggle);
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(themeToggle).toHaveAttribute('aria-label', 'Switch to dark mode');
    expect(themeToggle).toHaveAttribute('aria-pressed', 'true');

    // Persisted locally in localStorage
    const stored = JSON.parse(window.localStorage.getItem(UI_SETTINGS_STORAGE_KEY) || '{}');
    expect(stored).toEqual({ theme: 'light', muted: false });

    // Switch back to dark mode
    fireEvent.click(themeToggle);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');

    // Zero additional network/Firestore requests triggered by theme toggles
    expect(fetchMock.mock.calls.length).toBe(callsBeforeToggle);
  });

  it('persists light mode and global mute state across navigation, browser refresh (unmount/remount), and newly mounted components', async () => {
    const firstRender = render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    // Enable light mode and mute audio globally
    fireEvent.click(screen.getByTestId('global-theme-toggle'));
    fireEvent.click(screen.getByTestId('global-sound-toggle'));

    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(soundFX.isMuted()).toBe(true);
    expect(screen.getByTestId('global-sound-toggle')).toHaveAttribute('aria-label', 'Unmute audio');
    expect(screen.getByTestId('global-sound-toggle')).toHaveAttribute('aria-pressed', 'true');

    // Navigate to Campaign, Academy, Dynamic, and Leaderboard — settings stay intact
    fireEvent.click(screen.getAllByRole('button', { name: /Campaign/i })[0]);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(soundFX.isMuted()).toBe(true);
    expect(screen.getAllByTestId('global-sound-toggle')).toHaveLength(1);
    expect(getNonGlobalMuteControls()).toHaveLength(0);

    fireEvent.click(screen.getAllByRole('button', { name: /Academy/i })[0]);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(soundFX.isMuted()).toBe(true);
    expect(screen.getAllByTestId('global-sound-toggle')).toHaveLength(1);
    expect(getNonGlobalMuteControls()).toHaveLength(0);

    fireEvent.click(screen.getAllByRole('button', { name: /Dynamic/i })[0]);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(soundFX.isMuted()).toBe(true);
    expect(screen.getAllByTestId('global-sound-toggle')).toHaveLength(1);
    expect(getNonGlobalMuteControls()).toHaveLength(0);

    fireEvent.click(screen.getAllByRole('button', { name: /Leaderboard/i })[0]);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');
    expect(soundFX.isMuted()).toBe(true);
    expect(screen.getAllByTestId('global-sound-toggle')).toHaveLength(1);
    expect(getNonGlobalMuteControls()).toHaveLength(0);

    // Simulate browser refresh / reopening the application
    firstRender.unmount();
    syncUiSettingsFromStorage();

    render(
      <UiSettingsProvider>
        <App />
      </UiSettingsProvider>
    );
    await completeEligibilityInTest();

    await waitFor(() => {
      expect(document.documentElement.getAttribute('data-theme')).toBe('light');
      expect(document.documentElement.classList.contains('dark')).toBe(false);
      expect(soundFX.isMuted()).toBe(true);
    });

    expect(screen.getByTestId('global-theme-toggle')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('global-sound-toggle')).toHaveAttribute('aria-pressed', 'true');
  });

  it('migrates legacy mute preference from breachroom_save_v3 when no dedicated UI settings record exists', () => {
    window.localStorage.clear();
    window.localStorage.setItem('breachroom_save_v3', JSON.stringify({ muted: true }));
    const synced = syncUiSettingsFromStorage();
    expect(synced.muted).toBe(true);
    expect(synced.theme).toBe('dark');
  });

  it('immediately mutes and unmutes Web Audio engine and DOM media elements across the app', () => {
    const audioEl = document.createElement('audio');
    const videoEl = document.createElement('video');
    audioEl.muted = false;
    videoEl.muted = false;
    document.body.appendChild(audioEl);
    document.body.appendChild(videoEl);

    const suspendMock = vi.fn(async () => {});
    const resumeMock = vi.fn(async () => {});
    const setValueAtTimeMock = vi.fn();
    const cancelScheduledValuesMock = vi.fn();
    const createOscillatorMock = vi.fn(() => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }));
    const createGainMock = vi.fn(() => ({
      gain: {
        setValueAtTime: setValueAtTimeMock,
        cancelScheduledValues: cancelScheduledValuesMock,
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }));

    class MockAudioContext {
      state: AudioContextState = 'running';
      currentTime = 0;
      destination = {};
      createGain = createGainMock;
      createOscillator = createOscillatorMock;
      suspend = () => {
        this.state = 'suspended';
        return suspendMock();
      };
      resume = () => {
        this.state = 'running';
        return resumeMock();
      };
    }

    vi.stubGlobal('AudioContext', MockAudioContext);

    // Reset internal soundFX AudioContext so it instantiates our mock cleanly
    (soundFX as unknown as { ctx: AudioContext | null; masterGain: GainNode | null }).ctx = null;
    (soundFX as unknown as { ctx: AudioContext | null; masterGain: GainNode | null }).masterGain = null;

    // Unmuted click creates oscillator
    soundFX.setMuted(false);
    soundFX.click();
    expect(createOscillatorMock).toHaveBeenCalledTimes(1);

    // Global mute immediately silences masterGain, suspends AudioContext, and mutes media elements
    setGlobalMuted(true);
    expect(soundFX.isMuted()).toBe(true);
    expect(suspendMock).toHaveBeenCalled();
    expect(audioEl.muted).toBe(true);
    expect(videoEl.muted).toBe(true);

    // Playing sounds while muted does not create new oscillators
    soundFX.click();
    soundFX.hint();
    soundFX.unlock();
    expect(createOscillatorMock).toHaveBeenCalledTimes(1);

    // Unmuting restores AudioContext and unmutes media elements
    setGlobalMuted(false);
    expect(soundFX.isMuted()).toBe(false);
    expect(resumeMock).toHaveBeenCalled();
    expect(audioEl.muted).toBe(false);
    expect(videoEl.muted).toBe(false);

    soundFX.click();
    expect(createOscillatorMock).toHaveBeenCalledTimes(2);

    document.body.removeChild(audioEl);
    document.body.removeChild(videoEl);
  });

  it('contains zero local mute buttons or menu items in Campaign RoomWorkspace', () => {
    const room = ROOMS[0];
    render(
      <UiSettingsProvider>
        <RoomWorkspace
          room={room}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={vi.fn(() => [])}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </UiSettingsProvider>
    );

    expect(getNonGlobalMuteControls()).toHaveLength(0);

    // Open the Room actions dropdown menu and confirm no mute item exists inside it
    const actionsBtn = screen.getByRole('button', { name: /Room actions/i });
    fireEvent.click(actionsBtn);
    expect(getNonGlobalMuteControls()).toHaveLength(0);
  });

  it('contains zero local mute buttons in Training AcademyChallengeWorkspace', async () => {
    const catalog = buildAcademyCatalogResponse();
    const summary = catalog.challenges[0];
    const def = getAcademyChallengeById(summary.challengeId)!;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes(`/api/academy/challenges/${summary.challengeId}`)) {
          return new Response(
            JSON.stringify({
              challengeId: def.challengeId,
              incidentId: def.incidentId,
              topicSlug: def.topicSlug,
              topicTitle: summary.topicTitle,
              topicOrder: summary.topicOrder,
              orderInTopic: def.orderInTopic,
              title: def.title,
              difficulty: def.difficulty,
              severity: def.severity,
              environment: def.environment,
              estimatedMinutes: def.estimatedMinutes,
              tags: [...def.tags],
              learningObjectives: [...def.learningObjectives],
              briefing: def.briefing,
              objective: def.objective,
              evidence: def.evidence,
              topology: def.topology,
              investigationFields: def.investigationFields,
              hintsTotal: def.hints.length,
              references: def.solution.references,
              mitreTechniques: def.solution.mitreTechniques,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return createMockFetch()(input);
      })
    );

    render(
      <UiSettingsProvider>
        <AcademyChallengeWorkspace
          challengeSummary={summary}
          progress={undefined}
          nextChallengeSummary={null}
          cloudSyncStatus="idle"
          cloudSyncError={null}
          onRetryCloudSync={vi.fn()}
          onUpdateProgress={vi.fn()}
          onBackToHub={vi.fn()}
          onOpenChallenge={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </UiSettingsProvider>
    );

    expect(await screen.findByText(def.title)).toBeInTheDocument();
    expect(getNonGlobalMuteControls()).toHaveLength(0);
  });

  it('contains zero local mute buttons in DynamicChallengeWorkspace (setup and active views)', async () => {
    render(
      <UiSettingsProvider>
        <DynamicChallengeWorkspace
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
          draft={{
            ...INITIAL_DYNAMIC_DRAFT,
            challenge: {
              sessionId: 'sess-ui-settings-1',
              incidentId: 'INC-UI-01',
              environment: 'Enterprise Core',
              severity: 'Medium',
              title: 'BGP Route Leak Investigation',
              domain: 'Routing Security and BGP',
              difficulty: 'Easy',
              briefing: 'Investigate unexpected BGP route announcements.',
              objective: 'Identify the misconfigured peer policy.',
              evidence: [
                {
                  id: 'ev-bgp-1',
                  label: 'BGP Summary',
                  category: 'Router Output',
                  content: 'Neighbor 198.51.100.2 AS 65002 State Established',
                },
              ],
              hintsTotal: 3,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 75,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              maxScore: 1000,
              attemptsUsed: 0,
              maxAttempts: 3,
              attemptsRemaining: 3,
              servedFromFallbackPool: false,
            },
          }}
        />
      </UiSettingsProvider>
    );

    expect(getNonGlobalMuteControls()).toHaveLength(0);

    // Open challenge details/actions menu if present
    const detailsBtn = screen.queryByRole('button', { name: /Challenge details and actions/i });
    if (detailsBtn) {
      fireEvent.click(detailsBtn);
      expect(getNonGlobalMuteControls()).toHaveLength(0);
    }
  });
});
