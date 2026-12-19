// @vitest-environment jsdom
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocalAtomicStore } from '../server/store';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { AuthProvider } from '../src/contexts/AuthContext';
import { ROOMS } from '../src/data/levels';
import type { PlayerProgress, RoomCompletionRecord } from '../src/types/game';
import {
  clearAllCampaignRoomDrafts,
  hasUnfinishedReplayDraft,
  loadCampaignRoomDraftSlots,
  mergeServerCampaignRoomDraftsMap,
  pickLatestCampaignRoomDraft,
  saveCampaignRoomDraft,
} from '../src/utils/storage';
import { createCampaignFetchHandler } from './helpers/campaignApiMock';

const mockUserRef: {
  current: {
    uid: string;
    email: string;
    emailVerified: boolean;
    getIdToken: () => Promise<string>;
  } | null;
} = { current: null };

vi.mock('../src/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    user: mockUserRef.current,
    loading: false,
    authReady: true,
    getFreshToken: async () => (mockUserRef.current ? `token-${mockUserRef.current.uid}` : null),
  }),
}));

function makeOfficialRecord(roomId: number, bestScore = 925): RoomCompletionRecord {
  return {
    roomId,
    bestScore,
    bestTimeSeconds: 42,
    hintsUsed: 1,
    attempts: 1,
    evaluatedAttempts: 1,
    outcome: 'solved',
    completedAt: '2026-12-18T10:00:00.000Z',
    verified: Boolean(mockUserRef.current),
  };
}

function makeProgress(completedRooms: Record<number, RoomCompletionRecord>): PlayerProgress {
  return {
    playerId: 'test-player',
    callsign: 'Analyst01',
    completedRooms,
    unlockedAchievements: [],
    readIntelIds: [],
    leaderboardHidden: false,
    muted: true,
  };
}

function createTempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-campaign-persist-'));
}

describe('Campaign Answer Persistence (All 10 Rooms)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockUserRef.current = null;
    const campaignMock = createCampaignFetchHandler({ callsign: 'Analyst01' });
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

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('auto-saves answers and investigation notes on View Solution, restores them in Review, and starts fresh on Replay across ALL 10 rooms', async () => {
    mockUserRef.current = {
      uid: 'campaign-persist-all10',
      email: 'persist10@example.com',
      emailVerified: true,
      getIdToken: async () => 'token-campaign-persist-all10',
    };
    const campaignMock = createCampaignFetchHandler({ callsign: 'Analyst01' });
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
    const roomNote = (id: number) => `Room ${id} forensic evidence notes`;

    for (const room of ROOMS) {
      const firstMount = render(
        <AuthProvider>
          <RoomWorkspace
            room={room}
            muted={true}
            onBack={vi.fn()}
            onReadIntel={vi.fn()}
            onCompleteRoom={() => []}
            onGoNextRoom={vi.fn()}
            onOpenLeaderboard={vi.fn()}
          />
        </AuthProvider>
      );

      // Make room-specific answer edits (without clicking Save Progress)
      switch (room.id) {
        case 1:
          fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
          break;
        case 2:
          fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
            target: { value: 'r2-draft-pass' },
          });
          break;
        case 3:
          fireEvent.click(screen.getAllByRole('button', { name: 'ALLOW' })[0]);
          break;
        case 4:
          fireEvent.change(screen.getByLabelText('Leaked Override Key'), {
            target: { value: 'DRAFT-4444' },
          });
          break;
        case 5:
          fireEvent.change(screen.getByLabelText(/Login Form Input:/i), {
            target: { value: 'r5-probe' },
          });
          break;
        case 6:
          fireEvent.change(screen.getByPlaceholderText('e.g. a1b2c3d4...'), {
            target: { value: 'deadbeef' },
          });
          break;
        case 7:
          fireEvent.click(screen.getAllByRole('button', { name: 'Revoke' })[0]);
          break;
        case 8:
          fireEvent.click(screen.getAllByRole('button', { name: 'Isolate Host' })[0]);
          break;
        case 9:
          fireEvent.click(screen.getByRole('button', { name: 'Permitted' }));
          break;
        case 10:
          fireEvent.change(screen.getByPlaceholderText(/e\.g\. 3a7c9e/i), {
            target: { value: 'abcd1234' },
          });
          break;
      }

      const notesEl = document.getElementById(`campaign-room-notes-${room.id}`) as HTMLTextAreaElement;
      expect(notesEl).toBeInTheDocument();
      fireEvent.change(notesEl, { target: { value: roomNote(room.id) } });

      // View Solution auto-saves answers + notes with zero manual save required
      fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
      fireEvent.click(screen.getByRole('button', { name: /Confirm & (View|Reveal) Solution/i }));
      await screen.findByRole('region', { name: 'Solution & Analysis' });

      const stored = loadCampaignRoomDraftSlots(room.id, 'campaign-persist-all10');
      expect(stored.officialDraft).not.toBeNull();
      expect(stored.officialDraft?.completed).toBe(true);
      expect(stored.officialDraft?.notes).toBe(roomNote(room.id));
      expect(stored.replayDraft).toBeNull();
      expect(hasUnfinishedReplayDraft(room.id, 'campaign-persist-all10')).toBe(false);
      firstMount.unmount();

      // Reopen in Review mode: displays saved answers + notes read-only alongside Solution & Analysis
      const officialRec = makeOfficialRecord(room.id, 0);
      officialRec.outcome = 'unsuccessful';
      officialRec.forfeited = true;

      const reviewMount = render(
        <AuthProvider>
          <RoomWorkspace
            room={room}
            existingCompletion={officialRec}
            isRoomCompletedPreviously={true}
            launchMode="review"
            muted={true}
            onBack={vi.fn()}
            onReadIntel={vi.fn()}
            onCompleteRoom={() => []}
            onGoNextRoom={vi.fn()}
            onOpenLeaderboard={vi.fn()}
          />
        </AuthProvider>
      );

      expect(screen.getByTestId('campaign-puzzle-workspace')).toHaveAttribute('data-readonly', 'true');
      expect(await screen.findByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
      const reviewNotes = document.getElementById(`campaign-room-notes-${room.id}`) as HTMLTextAreaElement;
      expect(reviewNotes.value).toBe(roomNote(room.id));
      expect(reviewNotes).toBeDisabled();

      if (room.id === 1) expect(screen.getByText('1 / 4 reviewed')).toBeInTheDocument();
      if (room.id === 2) {
        expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('r2-draft-pass');
      }
      if (room.id === 4) {
        expect((screen.getByLabelText('Leaked Override Key') as HTMLInputElement).value).toBe('DRAFT-4444');
      }
      if (room.id === 5) {
        expect((screen.getByLabelText(/Login Form Input:/i) as HTMLInputElement).value).toBe('r5-probe');
      }
      if (room.id === 6) {
        expect((screen.getByPlaceholderText('e.g. a1b2c3d4...') as HTMLInputElement).value).toBe('deadbeef');
      }
      if (room.id === 10) {
        expect((screen.getByPlaceholderText(/e\.g\. 3a7c9e/i) as HTMLInputElement).value).toBe('abcd1234');
      }
      reviewMount.unmount();

      // Reopen in fresh Replay mode: empty answers, cleared notes, WITHOUT deleting officialDraft
      const replayMount = render(
        <AuthProvider>
          <RoomWorkspace
            room={room}
            existingCompletion={officialRec}
            isRoomCompletedPreviously={true}
            launchMode="replay"
            muted={true}
            onBack={vi.fn()}
            onReadIntel={vi.fn()}
            onCompleteRoom={() => []}
            onGoNextRoom={vi.fn()}
            onOpenLeaderboard={vi.fn()}
          />
        </AuthProvider>
      );

      expect(screen.getByTestId('campaign-puzzle-workspace')).toHaveAttribute('data-readonly', 'false');
      expect((document.getElementById(`campaign-room-notes-${room.id}`) as HTMLTextAreaElement).value).toBe('');
      expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();

      const afterReplayOpen = loadCampaignRoomDraftSlots(room.id, 'campaign-persist-all10');
      expect(afterReplayOpen.officialDraft?.notes).toBe(roomNote(room.id));
      expect(afterReplayOpen.officialDraft?.completed).toBe(true);
      expect(hasUnfinishedReplayDraft(room.id, 'campaign-persist-all10')).toBe(false);
      replayMount.unmount();
    }
  });

  it('preserves latest replay answers separately from original attempt across 3 consecutive replays and supports Resume Replay with hints and attempt count', async () => {
    const room = ROOMS[1]; // Room 02: Salted Vault Breach (crisp input field for Answer 1..4)
    const onCompleteRoom = vi.fn(() => []);

    // 1. Original official attempt: Answer 1 + Note 1 -> View Solution
    const officialMount = render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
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
      target: { value: 'Answer-1' },
    });
    fireEvent.change(document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement, {
      target: { value: 'Official Note 1' },
    });
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & Reveal Solution/i }));
    await screen.findByRole('region', { name: 'Solution & Analysis' });
    officialMount.unmount();

    expect(onCompleteRoom).toHaveBeenCalledTimes(1);
    const officialRecord = makeOfficialRecord(2, 0);
    officialRecord.outcome = 'unsuccessful';
    officialRecord.forfeited = true;

    // 2. Replay 1: Answer 2 + Note 2 + 1 hint + 1 mistake -> Save Progress -> Resume Replay -> View Solution
    const r1Start = render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          existingCompletion={officialRecord}
          isRoomCompletedPreviously={true}
          launchMode="replay"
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
      target: { value: 'Answer-2' },
    });
    fireEvent.change(document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement, {
      target: { value: 'Replay Note 2' },
    });
    // Reveal 1 hint during replay
    const hintBtn = document.body.querySelector('button[data-hint-floating="true"]') as HTMLButtonElement;
    fireEvent.click(hintBtn);
    fireEvent.click(screen.getByRole('button', { name: /Reveal Next Hint/i }));
    await waitFor(() => {
      expect(document.body.querySelector('button[data-hint-floating="true"]')).toHaveTextContent('Hint (1/3)');
    });
    // Trigger 1 mistake during replay (submit incomplete/wrong password)
    fireEvent.click(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }));
    await waitFor(() => {
      expect(screen.queryByTestId('puzzle-evaluation-feedback')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    r1Start.unmount();

    // Unfinished replay draft exists -> CampaignModeView shows a single Resume button (taking priority over Review)
    expect(hasUnfinishedReplayDraft(2, null)).toBe(true);
    const onLaunchFromList = vi.fn();
    const viewMount = render(
      <AuthProvider>
        <CampaignModeView
          progress={makeProgress({ 2: officialRecord })}
          subView="rooms"
          onChangeSubView={vi.fn()}
          difficultyFilter="All"
          onChangeDifficultyFilter={vi.fn()}
          highestUnlockedRoom={3}
          onLaunchRoom={onLaunchFromList}
          onUpdateCallsign={vi.fn()}
          onBackHome={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );
    const resumeBtn = screen.getByRole('button', { name: /^Resume$/i });
    expect(resumeBtn).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Review$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Resume Replay$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Replay Challenge$/i })).not.toBeInTheDocument();
    fireEvent.click(resumeBtn);
    expect(onLaunchFromList).toHaveBeenCalledWith(2, 'resume-replay');
    viewMount.unmount();

    // Resume Replay restores Answer 2, Note 2, 1 hint, and 1 attempt used
    const r1Resume = render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          existingCompletion={officialRecord}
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
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('Answer-2');
    expect((document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement).value).toBe('Replay Note 2');
    expect(document.body.querySelector('button[data-hint-floating="true"]')).toHaveTextContent('Hint (1/3)');
    expect(loadCampaignRoomDraftSlots(2, null).replayDraft?.attemptsUsed).toBe(1);

    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    await screen.findByRole('region', { name: 'Solution & Analysis' });
    r1Resume.unmount();

    expect(hasUnfinishedReplayDraft(2, null)).toBe(false);

    // 3. Replay 2: Answer 3 + Note 3 -> View Solution (no manual save!)
    const r2Mount = render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          existingCompletion={officialRecord}
          isRoomCompletedPreviously={true}
          launchMode="replay"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
      target: { value: 'Answer-3' },
    });
    fireEvent.change(document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement, {
      target: { value: 'Replay Note 3' },
    });
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    await screen.findByRole('region', { name: 'Solution & Analysis' });
    r2Mount.unmount();

    // 4. Replay 3: Answer 4 + Note 4 -> View Solution (no manual save!)
    const r3Mount = render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          existingCompletion={officialRecord}
          isRoomCompletedPreviously={true}
          launchMode="replay"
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
      target: { value: 'Answer-4' },
    });
    fireEvent.change(document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement, {
      target: { value: 'Replay Note 4' },
    });
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));
    await screen.findByRole('region', { name: 'Solution & Analysis' });
    r3Mount.unmount();

    // Official attempt record stayed intact as Answer-1; replay slot holds Answer-4
    const finalSlots = loadCampaignRoomDraftSlots(2, null);
    expect(finalSlots.officialDraft?.puzzleState.duplicatePasswordInput).toBe('Answer-1');
    expect(finalSlots.officialDraft?.notes).toBe('Official Note 1');
    expect(finalSlots.replayDraft?.puzzleState.duplicatePasswordInput).toBe('Answer-4');
    expect(finalSlots.replayDraft?.notes).toBe('Replay Note 4');
    expect(finalSlots.replayDraft?.completed).toBe(true);
    expect(onCompleteRoom).toHaveBeenCalledTimes(1);

    // Review shows latest saved replay (Answer-4 + Replay Note 4), NOT Answer-1
    render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          existingCompletion={officialRecord}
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
    expect((screen.getByPlaceholderText('Enter cracked shared password...') as HTMLInputElement).value).toBe('Answer-4');
    expect((document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement).value).toBe('Replay Note 4');
    expect(await screen.findByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
  });

  it('isolates drafts across guest and registered accounts and rejects stale overwrites on both client and server store', async () => {
    saveCampaignRoomDraft(
      1,
      {
        puzzleState: { isolatedDomain: 'guest.example' },
        notes: 'Guest notes',
        isReplay: false,
        completed: true,
        updatedAt: '2026-12-18T12:00:00.000Z',
      },
      null
    );
    saveCampaignRoomDraft(
      1,
      {
        puzzleState: { isolatedDomain: 'user-a-newer.example' },
        notes: 'User A newer',
        isReplay: true,
        completed: true,
        updatedAt: '2026-12-18T12:05:00.000Z',
      },
      'user-a'
    );
    // Attempt stale overwrite on user-a -> MUST be ignored
    saveCampaignRoomDraft(
      1,
      {
        puzzleState: { isolatedDomain: 'user-a-stale.example' },
        notes: 'User A stale',
        isReplay: true,
        completed: false,
        updatedAt: '2026-12-18T12:01:00.000Z',
      },
      'user-a'
    );
    expect(loadCampaignRoomDraftSlots(1, 'user-a').replayDraft?.puzzleState.isolatedDomain).toBe(
      'user-a-newer.example'
    );
    expect(loadCampaignRoomDraftSlots(1, 'user-b').replayDraft).toBeNull();
    expect(loadCampaignRoomDraftSlots(1, null).officialDraft?.puzzleState.isolatedDomain).toBe(
      'guest.example'
    );

    // Server file store: separate slots, stale rejection, official_locked after verification
    const tmpDir = createTempDir();
    try {
      const store = new LocalAtomicStore({
        dataDir: tmpDir,
        campaignSessionTtlMs: 3_600_000,
      } as ConstructorParameters<typeof LocalAtomicStore>[0]);

      const officialSave = await store.saveCampaignRoomDraft({
        uid: 'uid-1',
        roomId: 1,
        puzzleState: { isolatedDomain: 'official.example' },
        notes: 'Official server note',
        isReplay: false,
        completed: true,
        updatedAt: '2026-12-18T12:00:00.000Z',
      });
      expect(officialSave.status).toBe('ok');

      // Finalize Room 1 as verified on server
      const session = await store.startCampaignSession({ uid: 'uid-1', roomId: 1 });
      await store.forfeitCampaignRoom({
        uid: 'uid-1',
        roomId: 1,
        sessionId: session.session!.sessionId,
      });

      // Official completed draft cannot be overwritten once room is verified
      const blockedOverwrite = await store.saveCampaignRoomDraft({
        uid: 'uid-1',
        roomId: 1,
        puzzleState: { isolatedDomain: 'tampered.example' },
        isReplay: false,
        completed: false,
        updatedAt: '2026-12-18T13:00:00.000Z',
      });
      expect(blockedOverwrite.status).toBe('official_locked');
      expect(blockedOverwrite.drafts.officialDraft?.puzzleState.isolatedDomain).toBe('official.example');

      // Replay draft saves separately and rejects stale timestamps
      const replaySave = await store.saveCampaignRoomDraft({
        uid: 'uid-1',
        roomId: 1,
        puzzleState: { isolatedDomain: 'replay-v2.example' },
        notes: 'Replay server note',
        isReplay: true,
        completed: true,
        updatedAt: '2026-12-18T12:10:00.000Z',
      });
      expect(replaySave.status).toBe('ok');

      const staleReplay = await store.saveCampaignRoomDraft({
        uid: 'uid-1',
        roomId: 1,
        puzzleState: { isolatedDomain: 'replay-v1.example' },
        isReplay: true,
        completed: false,
        updatedAt: '2026-12-18T12:05:00.000Z',
      });
      expect(staleReplay.status).toBe('stale');
      expect(staleReplay.drafts.replayDraft?.puzzleState.isolatedDomain).toBe('replay-v2.example');

      // Simulate logout + login on a fresh browser (clear localStorage, hydrate from server progress)
      clearAllCampaignRoomDrafts('uid-1');
      const serverProgress = await store.getUserProgress('uid-1');
      expect(serverProgress?.roomDrafts?.[1]?.officialDraft?.puzzleState.isolatedDomain).toBe(
        'official.example'
      );
      expect(serverProgress?.roomDrafts?.[1]?.replayDraft?.puzzleState.isolatedDomain).toBe(
        'replay-v2.example'
      );

      mergeServerCampaignRoomDraftsMap(serverProgress?.roomDrafts, 'uid-1');
      const latest = pickLatestCampaignRoomDraft(loadCampaignRoomDraftSlots(1, 'uid-1'));
      expect(latest?.puzzleState.isolatedDomain).toBe('replay-v2.example');
      expect(latest?.notes).toBe('Replay server note');
      // Another account sees nothing
      expect(loadCampaignRoomDraftSlots(1, 'uid-2').officialDraft).toBeNull();
      expect(loadCampaignRoomDraftSlots(1, 'uid-2').replayDraft).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('auto-saves registered user Replay answers via PUT /api/campaign/rooms/:roomId/draft on View Solution', async () => {
    mockUserRef.current = {
      uid: 'reg-user-1',
      email: 'reg@example.com',
      emailVerified: true,
      getIdToken: async () => 'token-reg-user-1',
    };

    const putPayloads: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/campaign/rooms/2/session')) {
          return new Response(
            JSON.stringify({
              sessionId: '11111111-1111-4111-8111-111111111111',
              roomId: 2,
              isReplay: true,
              hintsRevealed: 0,
              attemptsUsed: 0,
              maxAttempts: 3,
              roomDrafts: {
                roomId: 2,
                officialDraft: {
                  roomId: 2,
                  puzzleState: { duplicatePasswordInput: 'Official-Pass' },
                  notes: 'Original note',
                  isReplay: false,
                  completed: true,
                  updatedAt: '2026-12-18T10:00:00.000Z',
                },
                replayDraft: null,
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (url.includes('/api/campaign/rooms/2/draft') && init?.method === 'PUT') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
          putPayloads.push(parsed);
          return new Response(
            JSON.stringify({
              roomId: 2,
              stale: false,
              officialLocked: false,
              drafts: {
                roomId: 2,
                officialDraft: null,
                replayDraft: {
                  roomId: 2,
                  ...parsed,
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      })
    );

    const officialRecord = makeOfficialRecord(2, 950);
    render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[1]}
          existingCompletion={officialRecord}
          isRoomCompletedPreviously={true}
          launchMode="replay"
          muted={true}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={vi.fn(() => [])}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
      target: { value: 'Reg-Replay-Ans' },
    });
    fireEvent.change(document.getElementById('campaign-room-notes-2') as HTMLTextAreaElement, {
      target: { value: 'Reg replay note' },
    });
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: /Confirm & View Solution/i }));

    await waitFor(() => {
      expect(putPayloads.length).toBeGreaterThanOrEqual(1);
    });
    const lastPut = putPayloads[putPayloads.length - 1];
    expect(lastPut.isReplay).toBe(true);
    expect(lastPut.completed).toBe(true);
    expect(lastPut.notes).toBe('Reg replay note');
    expect((lastPut.puzzleState as Record<string, unknown>).duplicatePasswordInput).toBe(
      'Reg-Replay-Ans'
    );
  });
});
