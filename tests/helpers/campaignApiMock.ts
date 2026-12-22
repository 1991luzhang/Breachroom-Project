import {
  getCampaignRoomHints,
  getCampaignRoomSolutionAnalysis,
} from '../../server/campaignSolutions';
import {
  CAMPAIGN_ROOM_SPECS,
  calculateCampaignRoomScore,
  verifyCampaignRoomSolution,
} from '../../server/campaignSpecs';
import { canAccessCampaignRoom, SIGN_UP_TO_UNLOCK_LABEL } from '../../shared/guestEntitlements';
import type { PuzzleSolvePayload, PuzzleVerifyResult } from '../../src/types/game';
import {
  createMockEligibilityFetchState,
  tryHandleEligibilityMockFetch,
  type MockEligibilityFetchState,
} from './eligibilityTestHelper';

export function createServerBackedPuzzleVerifier(
  roomId: number,
  onMistake?: () => void
): (solution: Record<string, unknown>, payload: PuzzleSolvePayload) => Promise<PuzzleVerifyResult> {
  return async (solution) => {
    const verification = verifyCampaignRoomSolution(roomId, solution);
    if (!verification.valid) {
      onMistake?.();
      return {
        ok: false,
        error: verification.reason || 'Submitted puzzle solution did not pass verification.',
        penaltyApplied: true,
        evaluationTrace: verification.evaluationTrace,
      };
    }
    return {
      ok: true,
      evaluationTrace: verification.evaluationTrace,
      solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
    };
  };
}

export interface CampaignFetchMockState {
  guestAttempts: Record<number, number>;
  guestHints: Record<number, number>;
  guestFinalized: Record<number, boolean>;
  serverAttempts: Record<number, number>;
  serverHints: Record<number, number>;
  serverFinalized: Record<number, boolean>;
  sessionRooms: Record<string, number>;
}

export function createCampaignFetchHandler(options?: {
  callsign?: string;
  eligibility?: MockEligibilityFetchState;
}): {
  state: CampaignFetchMockState;
  eligibility: MockEligibilityFetchState;
  handle: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response | null>;
} {
  const callsign = options?.callsign ?? 'Operator';
  const eligibility = options?.eligibility ?? createMockEligibilityFetchState();
  const state: CampaignFetchMockState = {
    guestAttempts: {},
    guestHints: {},
    guestFinalized: {},
    serverAttempts: {},
    serverHints: {},
    serverFinalized: {},
    sessionRooms: {},
  };

  const jsonResponse = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });

  const parseBody = (init?: RequestInit): Record<string, unknown> => {
    if (typeof init?.body !== 'string' || !init.body.trim()) return {};
    try {
      return JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  };

  const handle = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response | null> => {
    const eligRes = tryHandleEligibilityMockFetch(input, init, eligibility);
    if (eligRes) return eligRes;

    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = parseBody(init);

    // Room 02 server MD5 lookup
    if (url.includes('/api/campaign/rooms/2/lookup')) {
      const digest = typeof body.digest === 'string' ? body.digest.trim().toLowerCase() : '';
      let plaintext: string | null = null;
      if (digest === '5f4dcc3b5aa765d61d8327deb882cf99') plaintext = 'password';
      else if (digest === 'e10adc3949ba59abbe56e057f20f883e') plaintext = '123456';
      return jsonResponse({ digest, plaintext }, 200);
    }

    // Guest endpoints
    const guestHintMatch = url.match(/\/api\/campaign\/guest\/rooms\/(\d+)\/hints/);
    if (guestHintMatch) {
      const roomId = Number(guestHintMatch[1]);
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        return jsonResponse({ error: SIGN_UP_TO_UNLOCK_LABEL, errorCode: 'guest_access_locked', roomId }, 403);
      }
      const current = state.guestHints[roomId] ?? 0;
      const rawTarget = Number(body.targetHintsRevealed);
      const next =
        Number.isInteger(rawTarget) && rawTarget >= 1 && rawTarget <= 3
          ? Math.max(current, rawTarget)
          : Math.min(3, current + 1);
      state.guestHints[roomId] = next;
      return jsonResponse({
        roomId,
        hintsRevealed: next,
        revealedHints: getCampaignRoomHints(roomId, next),
        locked: false,
      });
    }

    const guestForfeitMatch = url.match(/\/api\/campaign\/guest\/rooms\/(\d+)\/forfeit/);
    if (guestForfeitMatch) {
      const roomId = Number(guestForfeitMatch[1]);
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        return jsonResponse({ error: SIGN_UP_TO_UNLOCK_LABEL, errorCode: 'guest_access_locked', roomId }, 403);
      }
      const isReplay = body.isReplay === true;
      if (!isReplay) state.guestFinalized[roomId] = true;
      return jsonResponse({
        roomId,
        outcome: 'unsuccessful',
        forfeited: true,
        roomScore: 0,
        hintsUsed: state.guestHints[roomId] ?? 0,
        attemptsUsed: state.guestAttempts[roomId] ?? 0,
        isReplay,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        solutionProof: `mock-guest-proof-${roomId}`,
      });
    }

    const guestVerifyMatch = url.match(/\/api\/campaign\/guest\/rooms\/(\d+)\/verify/);
    if (guestVerifyMatch) {
      const roomId = Number(guestVerifyMatch[1]);
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        return jsonResponse({ error: SIGN_UP_TO_UNLOCK_LABEL, errorCode: 'guest_access_locked', roomId }, 403);
      }
      const isReplay = body.isReplay === true;
      const verification = verifyCampaignRoomSolution(roomId, body.solution);
      if (isReplay) {
        if (!verification.valid) {
          return jsonResponse(
            {
              ok: false,
              error: verification.reason || 'Submitted puzzle solution did not pass verification.',
              penaltyApplied: true,
              isReplay: true,
              ...(verification.evaluationTrace ? { evaluationTrace: verification.evaluationTrace } : {}),
            },
            422
          );
        }
        return jsonResponse({
          ok: true,
          isReplay: true,
          outcome: 'solved',
          roomScore: 0,
          hintsUsed: Number(body.hintsUsed) || 0,
          mistakes: Number(body.mistakes) || 0,
          solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
          solutionProof: `mock-guest-proof-${roomId}`,
          ...(verification.evaluationTrace ? { evaluationTrace: verification.evaluationTrace } : {}),
        });
      }

      if (!verification.valid) {
        const nextAttempts = Math.min(3, (state.guestAttempts[roomId] ?? 0) + 1);
        state.guestAttempts[roomId] = nextAttempts;
        const finalized = nextAttempts >= 3;
        if (finalized) state.guestFinalized[roomId] = true;
        return jsonResponse(
          {
            ok: false,
            error: verification.reason || 'Submitted puzzle solution did not pass verification.',
            penaltyApplied: true,
            finalized,
            ...(finalized
              ? {
                  errorCode: 'attempts_exhausted',
                  outcome: 'unsuccessful',
                  roomScore: 0,
                  solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
                  solutionProof: `mock-guest-proof-${roomId}`,
                }
              : {}),
            attemptsUsed: nextAttempts,
            attemptsRemaining: Math.max(0, 3 - nextAttempts),
            maxAttempts: 3,
            isReplay: false,
            ...(verification.evaluationTrace ? { evaluationTrace: verification.evaluationTrace } : {}),
          },
          422
        );
      }

      const mistakes = state.guestAttempts[roomId] ?? 0;
      const hintsUsed = Math.max(state.guestHints[roomId] ?? 0, Number(body.hintsUsed) || 0);
      state.guestFinalized[roomId] = true;
      return jsonResponse({
        ok: true,
        isReplay: false,
        outcome: 'solved',
        roomScore: calculateCampaignRoomScore({ roomId, hintsUsed, mistakes }),
        hintsUsed,
        mistakes,
        evaluatedAttempts: mistakes + 1,
        firstAttemptSuccess: mistakes === 0,
        finalized: true,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        solutionProof: `mock-guest-proof-${roomId}`,
        ...(verification.evaluationTrace ? { evaluationTrace: verification.evaluationTrace } : {}),
      });
    }

    const guestSolutionMatch = url.match(/\/api\/campaign\/guest\/rooms\/(\d+)\/solution/);
    if (guestSolutionMatch) {
      const roomId = Number(guestSolutionMatch[1]);
      if (!canAccessCampaignRoom({ isAuthenticated: false, roomId })) {
        return jsonResponse({ error: SIGN_UP_TO_UNLOCK_LABEL, errorCode: 'guest_access_locked', roomId }, 403);
      }
      return jsonResponse({
        roomId,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        solutionProof: `mock-guest-proof-${roomId}`,
      });
    }

    // Signed-in endpoints
    const sessionMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/session/);
    if (sessionMatch) {
      const roomId = Number(sessionMatch[1]);
      const sessionId = `sess-mock-${roomId}`;
      state.sessionRooms[sessionId] = roomId;
      const attemptsUsed = state.serverAttempts[roomId] ?? 0;
      const hintsRevealed = state.serverHints[roomId] ?? 0;
      return jsonResponse({
        sessionId,
        hintsRevealed,
        revealedHints: getCampaignRoomHints(roomId, hintsRevealed),
        mistakes: attemptsUsed,
        attemptsUsed,
        attemptsRemaining: Math.max(0, 3 - attemptsUsed),
        maxAttempts: 3,
        isReplay: false,
      });
    }

    const serverHintMatch = url.match(/\/api\/campaign\/sessions\/([^/]+)\/hints/);
    if (serverHintMatch) {
      const sid = serverHintMatch[1];
      const roomId = state.sessionRooms[sid] ?? Number(sid.replace(/\D+/g, '')) ?? 1;
      const current = state.serverHints[roomId] ?? 0;
      const rawTarget = Number(body.targetHintsRevealed);
      const next =
        Number.isInteger(rawTarget) && rawTarget >= 1 && rawTarget <= 3
          ? Math.max(current, rawTarget)
          : Math.min(3, current + 1);
      state.serverHints[roomId] = next;
      return jsonResponse({
        hintsRevealed: next,
        revealedHints: getCampaignRoomHints(roomId, next),
      });
    }

    const mistakeMatch = url.match(/\/api\/campaign\/sessions\/([^/]+)\/mistake/);
    if (mistakeMatch) {
      const sid = mistakeMatch[1];
      const roomId = state.sessionRooms[sid] ?? Number(sid.replace(/\D+/g, '')) ?? 1;
      const next = Math.min(3, (state.serverAttempts[roomId] ?? 0) + 1);
      state.serverAttempts[roomId] = next;
      const finalized = next >= 3;
      if (finalized) state.serverFinalized[roomId] = true;
      return jsonResponse({
        mistakes: next,
        attemptsUsed: next,
        attemptsRemaining: Math.max(0, 3 - next),
        maxAttempts: 3,
        isReplay: false,
        finalized,
        outcome: finalized ? 'unsuccessful' : undefined,
        roomScore: 0,
        ...(finalized
          ? {
              solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
              progress: { callsign, completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
            }
          : {}),
        leaderboardRank: null,
      });
    }

    const completeMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/complete/);
    if (completeMatch) {
      const roomId = Number(completeMatch[1]);
      if (!CAMPAIGN_ROOM_SPECS[roomId]) {
        return jsonResponse({ error: 'Invalid campaign room ID.' }, 400);
      }
      const verification = verifyCampaignRoomSolution(roomId, body.solution);
      if (!verification.valid) {
        const nextAttempts = Math.min(3, (state.serverAttempts[roomId] ?? 0) + 1);
        state.serverAttempts[roomId] = nextAttempts;
        const finalized = nextAttempts >= 3;
        if (finalized) state.serverFinalized[roomId] = true;
        return jsonResponse(
          {
            error: verification.reason || 'Submitted puzzle solution did not pass verification.',
            ...(finalized
              ? {
                  errorCode: 'attempts_exhausted',
                  finalized: true,
                  outcome: 'unsuccessful',
                  roomScore: 0,
                  pointsAwarded: 0,
                  solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
                  progress: { callsign, completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
                }
              : {}),
            mistakes: nextAttempts,
            attemptsUsed: nextAttempts,
            attemptsRemaining: Math.max(0, 3 - nextAttempts),
            maxAttempts: 3,
            isReplay: false,
            ...(verification.evaluationTrace ? { evaluationTrace: verification.evaluationTrace } : {}),
          },
          422
        );
      }
      const mistakes = state.serverAttempts[roomId] ?? 0;
      const hintsUsed = state.serverHints[roomId] ?? 0;
      const roomScore = calculateCampaignRoomScore({ roomId, hintsUsed, mistakes });
      state.serverFinalized[roomId] = true;
      return jsonResponse({
        progress: { callsign, completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
        roomScore,
        pointsAwarded: roomScore,
        isReplay: false,
        outcome: 'solved',
        evaluatedAttempts: mistakes + 1,
        firstAttemptSuccess: mistakes === 0,
        elapsedSeconds: 12,
        hintsUsed,
        mistakes,
        newlyUnlocked: [],
        leaderboardRank: null,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
        ...(verification.evaluationTrace ? { evaluationTrace: verification.evaluationTrace } : {}),
      });
    }

    const forfeitMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/forfeit/);
    if (forfeitMatch) {
      const roomId = Number(forfeitMatch[1]);
      const attempts = state.serverAttempts[roomId] ?? 0;
      state.serverFinalized[roomId] = true;
      return jsonResponse({
        progress: { callsign, completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
        roomScore: 0,
        hintsUsed: state.serverHints[roomId] ?? 0,
        evaluatedAttempts: attempts,
        outcome: 'unsuccessful',
        forfeited: true,
        alreadyFinalized: false,
        leaderboardRank: null,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
      });
    }

    const solutionMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/solution/);
    if (solutionMatch) {
      const roomId = Number(solutionMatch[1]);
      return jsonResponse({
        roomId,
        solutionAnalysis: getCampaignRoomSolutionAnalysis(roomId),
      });
    }

    if (url.includes('/api/campaign/rooms/') && url.includes('/draft')) {
      const roomId = Number(url.match(/\/api\/campaign\/rooms\/(\d+)\/draft/)?.[1] ?? 1);
      return jsonResponse({
        roomId,
        stale: false,
        officialLocked: Boolean(state.serverFinalized[roomId]),
        drafts: { roomId, officialDraft: null, replayDraft: null },
      });
    }

    return null;
  };

  return { state, eligibility, handle };
}
