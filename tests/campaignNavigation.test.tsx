// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { AuthProvider } from '../src/contexts/AuthContext';
import { ROOMS } from '../src/data/levels';
import type { PlayerProgress, RoomCompletionRecord } from '../src/types/game';
import {
  clearAllCampaignRoomDrafts,
  clearAllLocalActiveCampaignRoomStates,
  loadCampaignRoomDraftSlots,
  mergeServerCampaignRoomDraftsMap,
  resolveCampaignRoomAction,
  saveCampaignRoomDraft,
  saveLocalActiveCampaignRoomState,
} from '../src/utils/storage';
import { createCampaignFetchHandler } from './helpers/campaignApiMock';

const mockAuthState: {
  user: null | {
    uid: string;
    email: string;
    emailVerified: boolean;
    displayName: string;
    getIdToken: () => Promise<string>;
  };
  loading: boolean;
} = {
  user: null,
  loading: false,
};

vi.mock('../src/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    user: mockAuthState.user,
    loading: mockAuthState.loading,
    isAuthenticated: Boolean(mockAuthState.user),
    isEmailVerified: Boolean(mockAuthState.user?.emailVerified),
    getIdToken: async () => (mockAuthState.user ? 'mock-token' : null),
    signInWithEmail: vi.fn(),
    signUpWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    sendVerificationEmail: vi.fn(),
    reloadUser: vi.fn(),
    signOutUser: vi.fn(),
    sendPasswordReset: vi.fn(),
  }),
}));

vi.mock('../src/utils/campaignSync', () => ({
  startServerCampaignSession: vi.fn(async () => ({
    sessionId: 'sess-nav-test',
    hintsRevealed: 0,
    attemptsUsed: 0,
    maxAttempts: 3,
    isReplay: false,
    locked: false,
    roomDrafts: null,
  })),
  saveServerCampaignRoomDraft: vi.fn(async () => ({ ok: true })),
  revealServerCampaignHint: vi.fn(async () => ({ hintsRevealed: 1 })),
  recordServerCampaignMistake: vi.fn(async () => ({ attemptsUsed: 1, finalized: false })),
  forfeitServerCampaignRoom: vi.fn(async () => ({
    evaluatedAttempts: 0,
    hintsUsed: 0,
    progress: { completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
    leaderboardRank: null,
  })),
  recordServerRoomCompletion: vi.fn(async () => ({
    roomScore: 1000,
    elapsedSeconds: 10,
    hintsUsed: 0,
    mistakes: 0,
    evaluatedAttempts: 1,
    outcome: 'solved',
    isReplay: false,
    newlyUnlocked: [],
    progress: { completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
  })),
}));

function makeRecord(
  roomId: number,
  overrides?: Partial<RoomCompletionRecord>
): RoomCompletionRecord {
  return {
    roomId,
    bestScore: 950,
    bestTimeSeconds: 45,
    hintsUsed: 0,
    evaluatedAttempts: 1,
    attempts: 1,
    completedAt: new Date().toISOString(),
    outcome: 'solved',
    forfeited: false,
    verified: Boolean(mockAuthState.user),
    ...overrides,
  };
}

function makeProgress(completedRooms: Record<number, RoomCompletionRecord> = {}): PlayerProgress {
  return {
    playerId: mockAuthState.user?.uid ?? 'guest-nav-test',
    callsign: 'Navigator',
    completedRooms,
    readIntelIds: [],
    unlockedAchievements: [],
    muted: true,
  };
}

function getRoomCard(roomId: number): HTMLElement {
  const padded = String(roomId).padStart(2, '0');
  const label = screen.getByText(`Room ${padded}`);
  let el: HTMLElement | null = label;
  while (el && el.parentElement) {
    if (el.className.includes('rounded-xl') && el.className.includes('border')) {
      return el;
    }
    el = el.parentElement;
  }
  throw new Error(`Could not find card container for Room ${padded}`);
}

function getFooterButtons(card: HTMLElement): HTMLButtonElement[] {
  return within(card).getAllByRole('button') as HTMLButtonElement[];
}

function renderCampaignList(
  progress: PlayerProgress,
  onLaunchRoom = vi.fn(),
  highestUnlockedRoom = 1
) {
  return render(
    <AuthProvider>
      <CampaignModeView
        progress={progress}
        subView="rooms"
        onChangeSubView={vi.fn()}
        difficultyFilter="All"
        onChangeDifficultyFilter={vi.fn()}
        highestUnlockedRoom={highestUnlockedRoom}
        onLaunchRoom={onLaunchRoom}
        onUpdateCallsign={vi.fn()}
        onBackHome={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    </AuthProvider>
  );
}

describe('Campaign Mode Navigation — single status-driven button across all 10 rooms', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockAuthState.user = null;
    clearAllCampaignRoomDrafts(null);
    clearAllLocalActiveCampaignRoomStates(null);
    vi.clearAllMocks();
    const campaignMock = createCampaignFetchHandler();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await campaignMock.handle(input, init);
        if (res) return res;
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );
  });

  it('resolves every required status transition identically across all 10 Campaign rooms (and locks Rooms 3-10 for guests)', () => {
    expect(ROOMS).toHaveLength(10);
    const testUid = 'uid-nav-all-10';

    for (const room of ROOMS) {
      const id = room.id;

      // Guest entitlement rule: Rooms 1-2 unlocked/progressive, Rooms 3-10 always guest_locked
      if (id >= 3) {
        expect(
          resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: false, uid: null })
        ).toMatchObject({ action: 'guest_locked', label: 'Sign up to unlock' });
      } else if (id === 2) {
        expect(
          resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: false, uid: null })
        ).toMatchObject({ action: 'locked', label: 'Complete Previous' });
      }

      // Signed-in progression (rooms 2..10 before previous room is completed)
      if (id > 1) {
        expect(
          resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: false, uid: testUid })
        ).toMatchObject({ action: 'locked', label: 'Complete Previous' });
      }

      // 1. Never attempted -> Enter Room
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: true, uid: testUid })
      ).toMatchObject({ action: 'enter', label: 'Enter Room', launchMode: 'play' });

      // 2. In progress (hint revealed) -> Resume
      saveLocalActiveCampaignRoomState(id, { hintsRevealed: 1 }, testUid);
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: true, uid: testUid })
      ).toMatchObject({ action: 'resume', label: 'Resume', launchMode: 'play', isReplayResume: false });
      clearAllLocalActiveCampaignRoomStates(testUid);

      // 2b. In progress (wrong attempt used) -> Resume
      saveLocalActiveCampaignRoomState(id, { attemptsUsed: 1 }, testUid);
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: true, uid: testUid })
      ).toMatchObject({ action: 'resume', label: 'Resume', launchMode: 'play', isReplayResume: false });
      clearAllLocalActiveCampaignRoomStates(testUid);

      // 3. Saved unfinished answers -> Resume
      saveCampaignRoomDraft(
        id,
        { puzzleState: { draftKey: `ans-${id}` }, notes: `note-${id}`, isReplay: false, completed: false },
        testUid
      );
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: false, isUnlocked: true, uid: testUid })
      ).toMatchObject({ action: 'resume', label: 'Resume', launchMode: 'play', isReplayResume: false });

      // 4. Successfully completed -> Review
      saveCampaignRoomDraft(
        id,
        { puzzleState: { draftKey: `ans-${id}` }, isReplay: false, completed: true },
        testUid
      );
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: true, isUnlocked: true, uid: testUid })
      ).toMatchObject({ action: 'review', label: 'Review', launchMode: 'review' });

      // 5. Saved unfinished replay takes priority over previous completion -> Resume (resume-replay)
      saveCampaignRoomDraft(
        id,
        {
          puzzleState: { draftKey: `replay-wip-${id}` },
          notes: `replay-note-${id}`,
          isReplay: true,
          completed: false,
          hintsRevealed: 1,
          attemptsUsed: 1,
        },
        testUid
      );
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: true, isUnlocked: true, uid: testUid })
      ).toMatchObject({
        action: 'resume',
        label: 'Resume',
        launchMode: 'resume-replay',
        isReplayResume: true,
      });

      // 6. Completed replay -> Review
      saveCampaignRoomDraft(
        id,
        { puzzleState: { draftKey: `replay-done-${id}` }, isReplay: true, completed: true },
        testUid
      );
      expect(
        resolveCampaignRoomAction({ roomId: id, isCompleted: true, isUnlocked: true, uid: testUid })
      ).toMatchObject({ action: 'review', label: 'Review', launchMode: 'review' });

      clearAllCampaignRoomDrafts(testUid);
      clearAllLocalActiveCampaignRoomStates(testUid);
    }
  });

  it('renders exactly ONE action button per room card across all 10 rooms with no Replay button in the room list', () => {
    const uid = 'uid-nav-cards';
    mockAuthState.user = {
      uid,
      email: 'nav-cards@example.com',
      emailVerified: true,
      displayName: 'Nav Tester',
      getIdToken: async () => 'tok-nav',
    };
    const completedRooms: Record<number, RoomCompletionRecord> = {
      1: makeRecord(1, { outcome: 'solved', bestScore: 1000 }), // Successfully completed -> Review
      2: makeRecord(2, { outcome: 'unsuccessful', bestScore: 0, forfeited: true }), // View Solution -> Review
      3: makeRecord(3, { outcome: 'unsuccessful', bestScore: 0, evaluatedAttempts: 3, attempts: 3, forfeited: false }), // Failed 3 attempts -> Review
      4: makeRecord(4, { outcome: 'solved', bestScore: 900 }), // Unfinished replay -> Resume (priority!)
      5: makeRecord(5, { outcome: 'solved', bestScore: 850 }), // Completed replay -> Review
      6: makeRecord(6, { outcome: 'solved', bestScore: 800 }), // Unlocks Room 07
      // Room 07: unlocked + saved unfinished official answers -> Resume
      // Rooms 08..10: locked -> disabled Complete Previous
    };

    saveCampaignRoomDraft(
      4,
      { puzzleState: { step: 'wip' }, notes: 'replay in progress', isReplay: true, completed: false },
      uid
    );
    saveCampaignRoomDraft(
      5,
      { puzzleState: { step: 'done' }, notes: 'replay completed', isReplay: true, completed: true },
      uid
    );
    saveCampaignRoomDraft(
      7,
      { puzzleState: { step: 'draft' }, notes: 'official wip', isReplay: false, completed: false },
      uid
    );

    const onLaunchRoom = vi.fn();
    renderCampaignList(makeProgress(completedRooms), onLaunchRoom, 7);

    const expected: Array<{ roomId: number; label: string; disabled: boolean; mode?: string }> = [
      { roomId: 1, label: 'Review', disabled: false, mode: 'review' },
      { roomId: 2, label: 'Review', disabled: false, mode: 'review' },
      { roomId: 3, label: 'Review', disabled: false, mode: 'review' },
      { roomId: 4, label: 'Resume', disabled: false, mode: 'resume-replay' },
      { roomId: 5, label: 'Review', disabled: false, mode: 'review' },
      { roomId: 6, label: 'Review', disabled: false, mode: 'review' },
      { roomId: 7, label: 'Resume', disabled: false, mode: 'play' },
      { roomId: 8, label: 'Complete Previous', disabled: true },
      { roomId: 9, label: 'Complete Previous', disabled: true },
      { roomId: 10, label: 'Complete Previous', disabled: true },
    ];

    for (const item of expected) {
      const card = getRoomCard(item.roomId);
      const buttons = getFooterButtons(card);
      expect(buttons).toHaveLength(1);
      const btn = buttons[0];
      expect(btn).toHaveTextContent(new RegExp(`^${item.label}$`, 'i'));
      expect(btn.disabled).toBe(item.disabled);
      expect(within(card).queryByRole('button', { name: /Replay/i })).not.toBeInTheDocument();

      if (!item.disabled && item.mode) {
        fireEvent.click(btn);
        expect(onLaunchRoom).toHaveBeenLastCalledWith(item.roomId, item.mode);
      }
    }
  });

  it('transitions Room 02 button Enter Room -> Resume -> Review -> Replay from Review -> Resume -> Review (guest)', async () => {
    const room2 = ROOMS[1];
    const onCompleteRoom = vi.fn();
    const record1 = makeRecord(1, { outcome: 'solved', bestScore: 1000 });

    // Never attempted Room 02 -> Enter Room
    let view = renderCampaignList(makeProgress({ 1: record1 }), vi.fn(), 2);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Enter Room$/i);
    view.unmount();

    // Enter Room 02, type draft, click Save Progress -> becomes Resume
    let ws = render(
      <AuthProvider>
        <RoomWorkspace
          room={room2}
          existingCompletion={undefined}
          isRoomCompletedPreviously={false}
          launchMode="play"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
      target: { value: 'Draft-Pass-1' },
    });
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    ws.unmount();

    view = renderCampaignList(makeProgress({ 1: record1 }), vi.fn(), 2);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Resume$/i);
    view.unmount();

    // Complete Room 02 via View Solution -> becomes Review
    ws = render(
      <AuthProvider>
        <RoomWorkspace
          room={room2}
          existingCompletion={undefined}
          isRoomCompletedPreviously={false}
          launchMode="play"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('Draft-Pass-1');
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Reveal Solution/i }));
    await screen.findByRole('region', { name: 'Solution & Analysis' });
    ws.unmount();

    const record2 = makeRecord(2, { outcome: 'unsuccessful', bestScore: 0, forfeited: true });
    view = renderCampaignList(makeProgress({ 1: record1, 2: record2 }), vi.fn(), 3);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Review$/i);
    expect(within(getRoomCard(2)).queryByRole('button', { name: /Replay/i })).not.toBeInTheDocument();
    view.unmount();

    // Open Review -> shows saved answer + Replay Room button inside top review banner and stays at top
    const scrollIntoViewSpy = vi.fn();
    const originalScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoViewSpy;
    try {
      ws = render(
        <AuthProvider>
          <RoomWorkspace
            room={room2}
            existingCompletion={record2}
            isRoomCompletedPreviously={true}
            launchMode="review"
            muted={true}
            onBack={vi.fn()}
            onReadIntel={vi.fn()}
            onCompleteRoom={onCompleteRoom}
            onGoNextRoom={vi.fn()}
            onOpenLeaderboard={vi.fn()}
          />
        </AuthProvider>
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(scrollIntoViewSpy).not.toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = originalScrollIntoView;
    }
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('Draft-Pass-1');
    const reviewBanner = screen.getByTestId('campaign-review-banner');
    expect(within(reviewBanner).getByRole('button', { name: /^Back to Campaign$/i })).toBeInTheDocument();
    const replayBtnInsideReview = within(reviewBanner).getByRole('button', { name: /^Replay Room$/i });
    expect(screen.queryByRole('button', { name: /^Replay Challenge$/i })).not.toBeInTheDocument();
    fireEvent.click(replayBtnInsideReview);

    // Replay starts empty!
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('');
    // Without saving, room list stays Review
    ws.unmount();
    view = renderCampaignList(makeProgress({ 1: record1, 2: record2 }), vi.fn(), 3);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Review$/i);
    view.unmount();

    // Now start replay again, enter Answer 2, and save progress -> room list flips to Resume!
    ws = render(
      <AuthProvider>
        <RoomWorkspace
          room={room2}
          existingCompletion={record2}
          isRoomCompletedPreviously={true}
          launchMode="review"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    fireEvent.click(screen.getByTestId('campaign-top-replay-room-btn'));
    fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
      target: { value: 'Replay-Pass-2' },
    });
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    ws.unmount();

    view = renderCampaignList(makeProgress({ 1: record1, 2: record2 }), vi.fn(), 3);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Resume$/i);
    view.unmount();

    // Resume unfinished replay, finish via View Solution -> flips back to Review!
    ws = render(
      <AuthProvider>
        <RoomWorkspace
          room={room2}
          existingCompletion={record2}
          isRoomCompletedPreviously={true}
          launchMode="resume-replay"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('Replay-Pass-2');
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    await screen.findByRole('region', { name: 'Solution & Analysis' });
    ws.unmount();

    view = renderCampaignList(makeProgress({ 1: record1, 2: record2 }), vi.fn(), 3);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Review$/i);
    view.unmount();

    // Original official score & official draft stayed intact
    const slots = loadCampaignRoomDraftSlots(2, null);
    expect(slots.officialDraft?.puzzleState.duplicatePasswordInput).toBe('Draft-Pass-1');
    expect(slots.replayDraft?.puzzleState.duplicatePasswordInput).toBe('Replay-Pass-2');
    expect(slots.replayDraft?.completed).toBe(true);
    expect(onCompleteRoom).toHaveBeenCalledTimes(1);
  });

  it('persists button states across logout/login and strictly isolates guest vs registered accounts', () => {
    const uidA = 'user-alpha';
    const uidB = 'user-beta';

    // Guest has unfinished Room 01 draft
    saveCampaignRoomDraft(
      1,
      { puzzleState: { x: 'guest' }, isReplay: false, completed: false },
      null
    );

    // User A receives synced unfinished replay on Room 01 and unfinished official draft on Room 02
    mergeServerCampaignRoomDraftsMap(
      {
        1: {
          roomId: 1,
          officialDraft: {
            roomId: 1,
            puzzleState: { x: 'alpha-official' },
            isReplay: false,
            completed: true,
            updatedAt: '2026-12-18T10:00:00.000Z',
          },
          replayDraft: {
            roomId: 1,
            puzzleState: { x: 'alpha-replay-wip' },
            isReplay: true,
            completed: false,
            hintsRevealed: 1,
            attemptsUsed: 1,
            updatedAt: '2026-12-18T10:05:00.000Z',
          },
        },
        2: {
          roomId: 2,
          officialDraft: {
            roomId: 2,
            puzzleState: { x: 'alpha-room2-wip' },
            isReplay: false,
            completed: false,
            hintsRevealed: 1,
            attemptsUsed: 2,
            updatedAt: '2026-12-18T10:10:00.000Z',
          },
          replayDraft: null,
        },
      },
      uidA
    );

    // Signed in as User A -> Room 01 Resume (unfinished replay), Room 02 Resume (unfinished official)
    mockAuthState.user = {
      uid: uidA,
      email: 'alpha@example.com',
      emailVerified: true,
      displayName: 'Alpha',
      getIdToken: async () => 'tok-a',
    };
    const progressA = makeProgress({ 1: makeRecord(1, { verified: true }) });
    let view = renderCampaignList(progressA, vi.fn(), 2);
    expect(getFooterButtons(getRoomCard(1))[0]).toHaveTextContent(/^Resume$/i);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Resume$/i);
    expect(getFooterButtons(getRoomCard(3))[0]).toHaveTextContent(/^Complete Previous$/i);
    view.unmount();

    // Switch to User B (fresh account) -> Room 01 Enter Room, Room 02 locked
    mockAuthState.user = {
      uid: uidB,
      email: 'beta@example.com',
      emailVerified: true,
      displayName: 'Beta',
      getIdToken: async () => 'tok-b',
    };
    view = renderCampaignList(makeProgress({}), vi.fn(), 1);
    expect(getFooterButtons(getRoomCard(1))[0]).toHaveTextContent(/^Enter Room$/i);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Complete Previous$/i);
    view.unmount();

    // Log back in as User A -> button states still Resume / Resume
    mockAuthState.user = {
      uid: uidA,
      email: 'alpha@example.com',
      emailVerified: true,
      displayName: 'Alpha',
      getIdToken: async () => 'tok-a',
    };
    view = renderCampaignList(progressA, vi.fn(), 2);
    expect(getFooterButtons(getRoomCard(1))[0]).toHaveTextContent(/^Resume$/i);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Resume$/i);
    view.unmount();
  });

  it('restores hints and attempt count immediately when resuming an uncompleted room from officialDraft alone (after fresh login)', () => {
    const uid = 'user-fresh-login';
    mockAuthState.user = {
      uid,
      email: 'fresh@example.com',
      emailVerified: true,
      displayName: 'Fresh',
      getIdToken: async () => 'tok-fresh',
    };
    // Simulate fresh browser where ONLY server roomDrafts were merged (localActive is empty)
    saveCampaignRoomDraft(
      2,
      {
        puzzleState: { duplicatePasswordInput: 'Synced-Pass' },
        notes: 'Synced Note',
        isReplay: false,
        completed: false,
        hintsRevealed: 2,
        attemptsUsed: 1,
      },
      uid
    );
    clearAllLocalActiveCampaignRoomStates(uid);

    const record1 = makeRecord(1, { verified: true });
    const view = renderCampaignList(makeProgress({ 1: record1 }), vi.fn(), 2);
    expect(getFooterButtons(getRoomCard(2))[0]).toHaveTextContent(/^Resume$/i);
    view.unmount();

    render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[1]}
          existingCompletion={undefined}
          isRoomCompletedPreviously={false}
          launchMode="play"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={vi.fn()}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('Synced-Pass');
    expect((document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement).value).toBe('Synced Note');
    expect(document.body.querySelector('button[data-hint-floating="true"]')).toHaveTextContent('Hint (2/3)');
    expect(screen.getByText(/Attempts:\s*2\s*\/\s*3\s*left/i)).toBeInTheDocument();
  });
});
