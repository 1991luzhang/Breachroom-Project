// @vitest-environment jsdom
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fireEvent, render, screen } from '@testing-library/react';
import { eligibleRequest as request } from './helpers/eligibilityTestHelper';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app';
import type { TokenVerifier } from '../server/auth';
import { loadServerConfig } from '../server/config';
import {
  buildTutorSystemPrompt,
  type GeminiGateway,
  type TutorQuestionParams,
} from '../server/gemini';
import { MetricsRegistry, StructuredLogger } from '../server/logger';
import { LocalAtomicStore, normalizeHistoricalServerProgress } from '../server/store';
import { CampaignModeView } from '../src/components/CampaignModeView';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { AuthProvider } from '../src/contexts/AuthContext';
import { ROOMS } from '../src/data/levels';
import type { PlayerProgress } from '../src/types/game';
import { createCampaignFetchHandler } from './helpers/campaignApiMock';

const compAuthOverride = vi.hoisted(() => ({
  enabled: false,
  user: {
    uid: 'comp-user-1',
    email: 'comp-user-1@example.com',
    displayName: 'Competitive Analyst',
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
      if (!compAuthOverride.enabled) return real;
      return {
        ...real,
        authReady: true,
        user: compAuthOverride.user,
        getFreshToken: async () => 'valid-token',
      };
    },
  };
});

const VALID_ROOM_1_SOLUTION = {
  verdicts: {
    'mail-1': 'phishing',
    'mail-2': 'safe',
    'mail-3': 'phishing',
    'mail-4': 'phishing',
  },
  isolatedDomain: 'rnicrosoft-sso.com',
};

function makeAuth(uid = 'comp-user-1', emailVerified = true): TokenVerifier {
  return async (token: string) => {
    if (token === 'valid-token') {
      return {
        uid,
        email: `${uid}@example.com`,
        emailVerified,
        name: 'Competitive Analyst',
      };
    }
    throw new Error('Invalid token');
  };
}

function makeFakeTutorGateway(captured: TutorQuestionParams[]): GeminiGateway {
  return {
    async generateScenario({ difficulty, domain }) {
      return {
        title: `Training Scenario (${difficulty})`,
        domain: domain || 'Network Security',
        briefing: 'Investigate suspicious lateral movement.',
        objective: 'Identify root cause and containment.',
        evidence: [
          {
            id: 'ev-1',
            label: 'Firewall Log',
            category: 'Log',
            formatHint: 'config',
            content: 'DENY TCP 10.0.0.5 -> 10.0.2.10:445',
          },
        ],
        hints: ['Hint 1', 'Hint 2', 'Hint 3'] as [string, string, string],
        expectedAnswer: 'Block unauthorized SMB lateral movement.',
        evaluationCriteria: ['Identify SMB port 445'],
        explanation: 'Unauthorized SMB traversal.',
        stepByStepExplanation: ['Inspect firewall log.'],
        defensiveRecommendations: ['Restrict SMB traffic.'],
        tokensUsed: 50,
      };
    },
    async askTutorStream(params, onDelta) {
      captured.push(params);
      const reply =
        params.mode === 'post_completion'
          ? 'Post-completion walkthrough unlocked.'
          : 'Conceptual explanation of DMARC and SPF alignment.';
      onDelta?.(reply);
      return {
        reply,
        model: 'gemini-3.1-flash-lite-preview',
        tokensUsed: 30,
        promptTokens: 20,
        candidateTokens: 10,
      };
    },
  };
}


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

describe('Breachroom Training & Competitive Campaign Architecture', () => {
  const tempDirs: string[] = [];

  async function createTestServer(opts?: { uid?: string; emailVerified?: boolean }) {
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'breachroom-comp-'));
    tempDirs.push(dataDir);
    const capturedTutorParams: TutorQuestionParams[] = [];
    const config = loadServerConfig({
      dataDir,
      quotaGuestDaily: 5,
      quotaTutorGuestDaily: 10,
      quotaTutorFreeDaily: 20,
      rateLimitTutorPerMin: 20,
    });
    const store = new LocalAtomicStore(config);
    const { app } = await createApp({
      config,
      store,
      gemini: makeFakeTutorGateway(capturedTutorParams),
      tokenVerifier: makeAuth(opts?.uid ?? 'comp-user-1', opts?.emailVerified ?? true),
      logger: new StructuredLogger(true),
      metrics: new MetricsRegistry(),
      enableFrontendMiddleware: false,
    });
    return { app, store, capturedTutorParams };
  }

  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('enforces sequential room progression on server and removes Unlock All / Reset Run from Campaign UI', async () => {
    const { app } = await createTestServer();

    // Skipping directly to Room 2 session or forfeit before Room 1 is finalized is rejected with 403
    const skipSession = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer valid-token');
    expect(skipSession.status).toBe(403);

    const skipForfeit = await request(app)
      .post('/api/campaign/rooms/2/forfeit')
      .set('Authorization', 'Bearer valid-token')
      .send({});
    expect(skipForfeit.status).toBe(403);

    // CampaignModeView renders without Unlock All (Practice) or Reset Run and disables Room 02..10
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ entries: [], userRank: null, totalRankedPlayers: 0 }),
      })
    );

    const emptyProgress: PlayerProgress = {
      playerId: 'local-1',
      callsign: 'ALPHA_01',
      completedRooms: {},
      unlockedAchievements: [],
      readIntelIds: [],
      muted: true,
    };

    compAuthOverride.enabled = true;
    try {
      render(
        <AuthProvider>
          <CampaignModeView
          progress={emptyProgress}
          subView="rooms"
          onChangeSubView={vi.fn()}
          difficultyFilter="All"
          onChangeDifficultyFilter={vi.fn()}
          highestUnlockedRoom={1}
          onLaunchRoom={vi.fn()}
          onUpdateCallsign={vi.fn()}
          onBackHome={vi.fn()}
          onSwitchToDynamic={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AuthProvider>
    );

    expect(screen.getByText(/Campaign Mode · Prove Your Skills/i)).toBeInTheDocument();
    expect(screen.queryByText(/Unlock All/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Reset Run/i)).not.toBeInTheDocument();

    const enterButtons = screen.getAllByRole('button', { name: /Enter Room/i });
    expect(enterButtons).toHaveLength(1);
      const lockedButtons = screen.getAllByRole('button', { name: /Complete Previous/i });
      expect(lockedButtons).toHaveLength(9);
      for (const btn of lockedButtons) {
        expect(btn).toBeDisabled();
      }
    } finally {
      compAuthOverride.enabled = false;
    }
  });

  it('preserves active attempt count across session reloads and finalizes Room 1 as unsuccessful (0 pts) after 3 failed attempts while unlocking Room 2', async () => {
    const { app } = await createTestServer();

    const session1 = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-token');
    expect(session1.status).toBe(200);
    expect(session1.body.attemptsUsed).toBe(0);
    expect(session1.body.maxAttempts).toBe(3);

    const sid1 = session1.body.sessionId as string;

    // Record 2 failed attempts + 1 hint
    const h1 = await request(app)
      .post(`/api/campaign/sessions/${sid1}/hints`)
      .set('Authorization', 'Bearer valid-token');
    expect(h1.status).toBe(200);
    const m1 = await request(app)
      .post(`/api/campaign/sessions/${sid1}/mistake`)
      .set('Authorization', 'Bearer valid-token');
    expect(m1.body.attemptsUsed).toBe(1);
    expect(m1.body.finalized).toBe(false);

    const m2 = await request(app)
      .post(`/api/campaign/sessions/${sid1}/mistake`)
      .set('Authorization', 'Bearer valid-token');
    expect(m2.body.attemptsUsed).toBe(2);
    expect(m2.body.attemptsRemaining).toBe(1);
    expect(m2.body.finalized).toBe(false);

    // Simulating page reload / new tab opening a new session: attemptsUsed & hintsRevealed persist!
    const session2 = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-token');
    expect(session2.status).toBe(200);
    expect(session2.body.attemptsUsed).toBe(2);
    expect(session2.body.hintsRevealed).toBe(1);
    expect(session2.body.isReplay).toBe(false);

    // 3rd failed evaluated attempt finalizes Room 1 as unsuccessful with 0 points
    const sid2 = session2.body.sessionId as string;
    const m3 = await request(app)
      .post(`/api/campaign/sessions/${sid2}/mistake`)
      .set('Authorization', 'Bearer valid-token');
    expect(m3.status).toBe(200);
    expect(m3.body.finalized).toBe(true);
    expect(m3.body.outcome).toBe('unsuccessful');
    expect(m3.body.attemptsRemaining).toBe(0);
    expect(m3.body.progress.completedRooms['1']).toMatchObject({
      roomId: 1,
      bestScore: 0,
      outcome: 'unsuccessful',
      evaluatedAttempts: 3,
      hintsUsed: 1,
      verified: true,
    });
    // Unsuccessful room must NOT unlock solved-only achievements
    expect(m3.body.progress.unlockedAchievements).not.toContain('first_breach');

    // Room 2 is now unlocked even though Room 1 was unsuccessful!
    const room2Session = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer valid-token');
    expect(room2Session.status).toBe(200);
    expect(room2Session.body.isReplay).toBe(false);

    // Educational replay of finalized Room 1 with a 100% valid solution awards 0 competitive points and preserves unsuccessful official record
    const replaySession = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-token');
    expect(replaySession.status).toBe(200);
    expect(replaySession.body.isReplay).toBe(true);

    const replayComplete = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-token')
      .send({
        sessionId: replaySession.body.sessionId,
        solution: VALID_ROOM_1_SOLUTION,
        callsign: 'ALPHA_01',
      });
    expect(replayComplete.status).toBe(200);
    expect(replayComplete.body.isReplay).toBe(true);
    expect(replayComplete.body.pointsAwarded).toBe(0);
    expect(replayComplete.body.progress.completedRooms['1']).toMatchObject({
      bestScore: 0,
      outcome: 'unsuccessful',
      evaluatedAttempts: 3,
    });
  });

  it('finalizes voluntary View Solution forfeit with 0 points, unlocks next room, and never overwrites an already-solved room', async () => {
    const { app } = await createTestServer();

    const s1 = await request(app)
      .post('/api/campaign/rooms/1/session')
      .set('Authorization', 'Bearer valid-token');

    // Solve Room 1 cleanly on first attempt (1,000 pts)
    const solve1 = await request(app)
      .post('/api/campaign/rooms/1/complete')
      .set('Authorization', 'Bearer valid-token')
      .send({
        sessionId: s1.body.sessionId,
        solution: VALID_ROOM_1_SOLUTION,
        callsign: 'DEFENDER_1',
      });
    expect(solve1.status).toBe(200);
    expect(solve1.body.pointsAwarded).toBe(1000);
    expect(solve1.body.progress.completedRooms['1']).toMatchObject({
      bestScore: 1000,
      outcome: 'solved',
      evaluatedAttempts: 1,
      firstAttemptSuccess: true,
      verified: true,
    });

    // Calling forfeit on already-solved Room 1 is idempotent and preserves 1,000 pts
    const forfeitSolved = await request(app)
      .post('/api/campaign/rooms/1/forfeit')
      .set('Authorization', 'Bearer valid-token')
      .send({ callsign: 'DEFENDER_1' });
    expect(forfeitSolved.status).toBe(200);
    expect(forfeitSolved.body.alreadyFinalized).toBe(true);
    expect(forfeitSolved.body.progress.completedRooms['1'].bestScore).toBe(1000);
    expect(forfeitSolved.body.progress.completedRooms['1'].outcome).toBe('solved');

    // Start Room 2 and voluntarily forfeit via View Solution
    const s2 = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer valid-token');
    expect(s2.status).toBe(200);

    const forfeitRoom2 = await request(app)
      .post('/api/campaign/rooms/2/forfeit')
      .set('Authorization', 'Bearer valid-token')
      .send({ sessionId: s2.body.sessionId, callsign: 'DEFENDER_1' });
    expect(forfeitRoom2.status).toBe(200);
    expect(forfeitRoom2.body.outcome).toBe('unsuccessful');
    expect(forfeitRoom2.body.forfeited).toBe(true);
    expect(forfeitRoom2.body.pointsAwarded).toBe(0);
    expect(forfeitRoom2.body.progress.completedRooms['2']).toMatchObject({
      bestScore: 0,
      outcome: 'unsuccessful',
      forfeited: true,
      verified: true,
    });

    // Room 3 is now unlocked!
    const s3 = await request(app)
      .post('/api/campaign/rooms/3/session')
      .set('Authorization', 'Bearer valid-token');
    expect(s3.status).toBe(200);

    // Official leaderboard reflects 1 solved room (roomsCleared: 1) and 1,000 score
    const lb = await request(app)
      .get('/api/leaderboard')
      .set('Authorization', 'Bearer valid-token');
    expect(lb.status).toBe(200);
    expect(lb.body.userRank).toBe(1);
    expect(lb.body.totalRankedPlayers).toBe(1);
    expect(lb.body.entries[0]).toMatchObject({
      callsign: 'DEFENDER_1',
      score: 1000,
      roomsCleared: 1,
    });
  });

  it('provides player-visible Campaign context without hidden answers or unrevealed hints during active rooms, and unlocks solution debrief once finalized', async () => {
    const { app, capturedTutorParams } = await createTestServer();

    // 1. Active unfinalized Room 1: AI Assistant receives player-visible artifacts, questions, notes, and drafts while withholding hidden answers/unrevealed hints
    const activeRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer valid-token')
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'What is DMARC alignment in general?',
        history: [],
        stream: false,
        selectedEvidence: { artifactId: 'mail-1', label: 'Leaked Email', excerpt: 'rnicrosoft-sso.com' },
        clientProgress: {
          notes: 'My draft IOC list: rnicrosoft-sso.com',
          answerDraft: 'mail-1 phishing',
        },
      });
    expect(activeRes.status).toBe(200);
    expect(capturedTutorParams).toHaveLength(1);
    const activeCall = capturedTutorParams[0];
    expect(activeCall.mode).toBe('active_learning');
    expect(activeCall.challengeType).toBe('campaign');
    expect(activeCall.evidence.length).toBeGreaterThan(0);
    expect(activeCall.visibleQuestions?.length).toBeGreaterThan(0);
    expect(activeCall.selectedEvidence?.artifactId).toBe('mail-1');
    // Phase 1 Pillar 3: notes and answerDraft MUST NOT be sent by default without explicit opt-in
    expect(activeCall.playerNotes).toBeUndefined();
    expect(activeCall.playerAnswerDraft).toBeUndefined();
    expect(activeCall.revealedHints).toEqual([]);
    expect(activeCall.privateExpectedAnswer).toBeUndefined();
    expect(activeCall.privateEvaluationCriteria).toBeUndefined();
    expect(activeCall.postCompletionSolution).toBeUndefined();
    expect(activeCall.postCompletionRecommendations).toBeUndefined();

    // Explicit opt-in includes player notes and current answer draft for that request
    const optInRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer valid-token')
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Review my opted-in notes and draft.',
        history: [],
        stream: false,
        includeNotes: true,
        includeAnswerDraft: true,
        clientProgress: {
          notes: 'My draft IOC list: rnicrosoft-sso.com',
          answerDraft: 'mail-1 phishing',
        },
      });
    expect(optInRes.status).toBe(200);
    expect(capturedTutorParams[1].playerNotes).toBe('My draft IOC list: rnicrosoft-sso.com');
    expect(capturedTutorParams[1].playerAnswerDraft).toBe('mail-1 phishing');

    const activePrompt = buildTutorSystemPrompt(activeCall);
    expect(activePrompt).toContain("You are Breachroom's general-purpose AI Assistant.");
    expect(activePrompt).toContain('You are not a coach, tutor, evaluator, or hint generator.');

    // 2. Finalize Room 1 via View Solution forfeit (no solvedProof needed because server record is finalized)
    await request(app)
      .post('/api/campaign/rooms/1/forfeit')
      .set('Authorization', 'Bearer valid-token')
      .send({});

    const postRes = await request(app)
      .post('/api/tutor/chat')
      .set('Authorization', 'Bearer valid-token')
      .send({
        challengeType: 'campaign',
        roomId: 1,
        question: 'Walk me through why mail-1 failed authentication.',
        history: [],
        stream: false,
      });
    expect(postRes.status).toBe(200);
    expect(capturedTutorParams).toHaveLength(3);
    const postCall = capturedTutorParams[2];
    expect(postCall.mode).toBe('post_completion');
    expect(postCall.evidence.length).toBeGreaterThan(0);
    expect(postCall.postCompletionSolution).toBeTruthy();
    expect(postCall.postCompletionRecommendations?.length).toBeGreaterThan(0);
  });

  it('enforces 3 attempts and View Solution confirmation in RoomWorkspace UI, unlocking Solution & Analysis, Next Room, and Educational Replay', async () => {
    const campaignMock = createCampaignFetchHandler();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const res = await campaignMock.handle(input, init);
        if (res) return res;
        return new Response(
          JSON.stringify({
            authenticated: false,
            tier: 'guest',
            tutor: { used: 0, limit: 3, remaining: 3, period: 'hourly' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      })
    );

    const onCompleteRoom = vi.fn().mockReturnValue([]);
    const onGoNextRoom = vi.fn();

    const { unmount } = render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[0]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={onGoNextRoom}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    expect(screen.getByText('Attempts: 3 / 3 left')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();

    // Incomplete submission before classifying all 4 emails does NOT consume an evaluated attempt
    const submitBtn = screen.getByRole('button', { name: 'Verify & Unlock Door' });
    fireEvent.click(submitBtn);
    expect(screen.getByText('Attempts: 3 / 3 left')).toBeInTheDocument();

    // Classify all 4 emails inaccurately (Mark Safe on all 4) and submit 3 evaluated attempts
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));

    fireEvent.click(submitBtn);
    expect(await screen.findByText('Attempts: 2 / 3 left')).toBeInTheDocument();

    fireEvent.click(submitBtn);
    expect(await screen.findByText('Attempts: 1 / 3 left')).toBeInTheDocument();

    fireEvent.click(submitBtn);

    // 3rd failure finalizes room as Unsuccessful (0 pts), shows Solution & Analysis, Next Room, and Educational Replay
    expect(
      await screen.findByText(/Recorded as Unsuccessful \(0 pts\)/i)
    ).toBeInTheDocument();
    expect(onCompleteRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 1,
        score: 0,
        outcome: 'unsuccessful',
        evaluatedAttempts: 3,
      })
    );
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();

    const nextRoomBtn = screen.getByRole('button', { name: /Next Room/i });
    fireEvent.click(nextRoomBtn);
    expect(onGoNextRoom).toHaveBeenCalledWith(2);

    // Clicking Replay Challenge re-opens puzzle in replay mode
    fireEvent.click(screen.getByRole('button', { name: /^Replay Challenge$/i }));
    expect(screen.getByText(/Educational Replay · Official Result Locked/i)).toBeInTheDocument();

    unmount();
    window.localStorage.clear();

    // Verify voluntary View Solution confirmation flow in Room 02
    const onCompleteForfeit = vi.fn().mockReturnValue([]);
    render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[1]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteForfeit}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    fireEvent.click(screen.getAllByRole('button', { name: /^View Solution$/i })[0]);
    expect(
      screen.getByRole('alertdialog')
    ).toHaveTextContent(/Revealing the solution forfeits competitive points/i);

    fireEvent.click(screen.getByRole('button', { name: /Confirm & Reveal Solution \(0 pts\)/i }));
    expect(
      await screen.findByText(/Finalized · Solution Revealed/i)
    ).toBeInTheDocument();
    expect(onCompleteForfeit).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 2,
        score: 0,
        outcome: 'unsuccessful',
        forfeited: true,
      })
    );
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
  });

  it('normalizes historical legacy progress without invalidating legitimate scores', () => {
    // Historical legacy progress (pre-outcome field) normalizes cleanly as solved
    const normalized = normalizeHistoricalServerProgress({
      uid: 'legacy-uid',
      callsign: 'VETERAN_9',
      completedRooms: {
        1: {
          roomId: 1,
          bestScore: 925,
          bestTimeSeconds: 45,
          hintsUsed: 1,
          attempts: 1,
          completedAt: '2026-05-01T10:00:00.000Z',
          verified: true,
        },
      },
      unlockedAchievements: ['first_breach'],
      readIntelIds: ['intel-01'],
      migratedLocalAt: null,
      updatedAt: '2026-05-01T10:00:00.000Z',
    });
    expect(normalized.completedRooms[1]).toMatchObject({
      bestScore: 925,
      outcome: 'solved',
      verified: true,
    });
  });
});
