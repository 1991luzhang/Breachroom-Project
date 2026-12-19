// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { verifyCampaignRoomSolution } from '../server/campaignSpecs';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { AuthProvider } from '../src/contexts/AuthContext';
import { ROOMS } from '../src/data/levels';
import type { RoomCompletionRecord } from '../src/types/game';

vi.mock('../src/contexts/AuthContext', () => ({
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useAuth: () => ({
    authReady: true,
    user: {
      uid: 'campaign-retain-user',
      email: 'retain@example.com',
      displayName: 'Retain Operator',
      emailVerified: true,
    },
    getFreshToken: async () => 'tok-retain',
  }),
}));

function assertFollowsInDom(earlier: HTMLElement, later: HTMLElement) {
  const pos = earlier.compareDocumentPosition(later);
  expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
}

interface RoomDriver {
  roomIndex: number;
  submitLabel: RegExp | string;
  applyValidSolution: () => void;
  assertSubmittedStateRetained: () => void;
  assertReadOnlyInspectionAndLock: () => void;
}

const ROOM_DRIVERS: RoomDriver[] = [
  {
    roomIndex: 0,
    submitLabel: 'Verify & Unlock Door',
    applyValidSolution: () => {
      fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
      fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
      fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
      fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
      fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
      fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
      fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
      fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    },
    assertSubmittedStateRetained: () => {
      expect(screen.getByText('4 / 4 reviewed')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Flag Phishing' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Mark Safe' })).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      // Non-mutating inbox selection still works in read-only mode
      fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
      expect(screen.getByText(/Acme Payroll Operations/)).toBeInTheDocument();
      // Mutating verdict button stays disabled and does not change state
      expect(screen.getByRole('button', { name: 'Flag Phishing' })).toBeDisabled();
    },
  },
  {
    roomIndex: 1,
    submitLabel: 'Rotate Credentials & Unlock Door',
    applyValidSolution: () => {
      fireEvent.change(screen.getByPlaceholderText('Enter cracked shared password...'), {
        target: { value: 'password' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'argon2id' }));
      fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
      fireEvent.change(screen.getByLabelText('Memory Cost (m)'), { target: { value: '64' } });
      fireEvent.change(screen.getByLabelText('Iterations (t)'), { target: { value: '3' } });
      fireEvent.change(screen.getByLabelText('Parallelism (p)'), { target: { value: '1' } });
    },
    assertSubmittedStateRetained: () => {
      const pwdInput = screen.getByPlaceholderText(
        'Enter cracked shared password...'
      ) as HTMLInputElement;
      expect(pwdInput.value).toBe('password');
      expect(pwdInput).toBeDisabled();
      expect((screen.getByLabelText('Memory Cost (m)') as HTMLInputElement).value).toBe('64');
      expect(screen.getByLabelText('Memory Cost (m)')).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      expect(screen.getByRole('button', { name: 'bcrypt' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Enabled' })).toBeDisabled();
    },
  },
  {
    roomIndex: 2,
    submitLabel: 'Test Traffic Flow',
    applyValidSolution: () => {
      const moveUpButtons = screen.getAllByRole('button', { name: 'Move rule up' });
      fireEvent.click(moveUpButtons[2]);
      const moveUpAfterFirst = screen.getAllByRole('button', { name: 'Move rule up' });
      fireEvent.click(moveUpAfterFirst[1]);
      const allowButtons = screen.getAllByRole('button', { name: 'ALLOW' });
      fireEvent.click(allowButtons[1]);
      fireEvent.click(allowButtons[3]);
    },
    assertSubmittedStateRetained: () => {
      const puzzle = within(screen.getByTestId('campaign-puzzle-workspace'));
      const traceHeading = puzzle.getByText('Packet Simulation Trace');
      const submitBtn = puzzle.getByRole('button', { name: 'Test Traffic Flow' });
      expect(traceHeading).toBeInTheDocument();
      expect(
        Boolean(traceHeading.compareDocumentPosition(submitBtn) & Node.DOCUMENT_POSITION_FOLLOWING)
      ).toBe(true);
      expect(
        puzzle.getByText(/legitimate and unauthorized flows enforced accurately\. Perimeter locked\./)
      ).toBeInTheDocument();
      expect(puzzle.getAllByText('Pass').length).toBeGreaterThanOrEqual(4);
    },
    assertReadOnlyInspectionAndLock: () => {
      for (const btn of screen.getAllByRole('button', { name: 'Move rule up' })) {
        expect(btn).toBeDisabled();
      }
      for (const btn of screen.getAllByRole('button', { name: 'Move rule down' })) {
        expect(btn).toBeDisabled();
      }
      for (const btn of screen.getAllByRole('button', { name: /^(ALLOW|DENY)$/ })) {
        expect(btn).toBeDisabled();
      }
    },
  },
  {
    roomIndex: 3,
    submitLabel: 'Seal Wiretap & Unlock Door',
    applyValidSolution: () => {
      const flagButtons = screen.getAllByRole('button', { name: 'Flag Anomaly' });
      fireEvent.click(flagButtons[4]);
      fireEvent.click(flagButtons[5]);
      fireEvent.change(screen.getByLabelText('Leaked Override Key'), {
        target: { value: 'GATE-7492' },
      });
    },
    assertSubmittedStateRetained: () => {
      expect(screen.getByText('2 frames flagged')).toBeInTheDocument();
      const keyInput = screen.getByLabelText('Leaked Override Key') as HTMLInputElement;
      expect(keyInput.value).toBe('GATE-7492');
      expect(keyInput).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      // Non-mutating PCAP packet inspection remains accessible
      fireEvent.click(screen.getByText('POST /api/v1/login HTTP/1.1'));
      expect(screen.getByText(/Frame #6 OSI Deep Inspection \(HTTP\)/)).toBeInTheDocument();
      for (const btn of screen.getAllByRole('button', { name: /^(Flag Anomaly|Flagged)$/ })) {
        expect(btn).toBeDisabled();
      }
    },
  },
  {
    roomIndex: 4,
    submitLabel: 'Deploy Patch & Unlock Door',
    applyValidSolution: () => {
      fireEvent.change(screen.getByLabelText(/Login Form Input:/i), {
        target: { value: "' OR 1=1 --" },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Execute Sandbox Query' }));
      fireEvent.click(screen.getByText('Implementation C'));
      fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    },
    assertSubmittedStateRetained: () => {
      const puzzle = within(screen.getByTestId('campaign-puzzle-workspace'));
      expect(puzzle.getByText('Implementation C')).toBeInTheDocument();
      expect(puzzle.getByRole('button', { name: 'Enforced' })).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      const puzzle = within(screen.getByTestId('campaign-puzzle-workspace'));
      // Non-mutating Stage 1 / Stage 2 view switching works in read-only mode
      fireEvent.click(puzzle.getByRole('button', { name: /Stage 1: Reproduce Auth Bypass/i }));
      const sqliInput = puzzle.getByLabelText(/Login Form Input:/i) as HTMLInputElement;
      expect(sqliInput.value).toBe("' OR 1=1 --");
      expect(sqliInput).toBeDisabled();
      expect(puzzle.getByRole('button', { name: 'Execute Sandbox Query' })).toBeDisabled();
      fireEvent.click(puzzle.getByRole('button', { name: /Stage 2: Query Implementation/i }));
      expect(puzzle.getByText('Implementation C')).toBeInTheDocument();
    },
  },
  {
    roomIndex: 5,
    submitLabel: 'Establish Trusted Tunnel',
    applyValidSolution: () => {
      fireEvent.click(screen.getAllByRole('button', { name: 'Reject Rogue Certificate' })[0]);
      fireEvent.click(screen.getAllByRole('button', { name: 'Quarantine Poisoned DNS' })[1]);
      fireEvent.click(screen.getAllByRole('button', { name: /Pin & Trust Tunnel/ })[2]);
      fireEvent.change(screen.getByPlaceholderText('e.g. a1b2c3d4...'), {
        target: { value: '7c4a8d09' },
      });
    },
    assertSubmittedStateRetained: () => {
      const pinInput = screen.getByPlaceholderText('e.g. a1b2c3d4...') as HTMLInputElement;
      expect(pinInput.value).toBe('7c4a8d09');
      expect(pinInput).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      for (const btn of screen.getAllByRole('button', { name: 'Reject Rogue Certificate' })) {
        expect(btn).toBeDisabled();
      }
    },
  },
  {
    roomIndex: 6,
    submitLabel: 'Apply Identity Lockdown',
    applyValidSolution: () => {
      const revokeButtons = screen.getAllByRole('button', { name: 'Revoke' });
      fireEvent.click(revokeButtons[1]);
      fireEvent.click(revokeButtons[2]);
      fireEvent.click(screen.getByRole('button', { name: /Strict RS256 JWKS Allowlist/ }));
      fireEvent.click(screen.getByRole('button', { name: /FIDO2 \/ WebAuthn Hardware Keys/ }));
      fireEvent.click(screen.getByRole('button', { name: 'Disabled' }));
    },
    assertSubmittedStateRetained: () => {
      expect(screen.getAllByRole('button', { name: 'Revoked' })).toHaveLength(2);
      expect(screen.getByRole('button', { name: /Strict RS256 JWKS Allowlist/ })).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      const puzzle = within(screen.getByTestId('campaign-puzzle-workspace'));
      // Non-mutating session selection and JWT Base64URL decoder remain functional
      fireEvent.click(puzzle.getByText('d.kim@acme-corp.com'));
      fireEvent.click(puzzle.getByRole('button', { name: /Decode Base64URL/i }));
      expect(puzzle.getByText(/"alg": "none"/)).toBeInTheDocument();
      for (const btn of puzzle.getAllByRole('button', { name: /^(Revoke|Revoked)$/ })) {
        expect(btn).toBeDisabled();
      }
    },
  },
  {
    roomIndex: 7,
    submitLabel: /Execute Network Containment/,
    applyValidSolution: () => {
      const isolateButtons = screen.getAllByRole('button', { name: 'Isolate Host' });
      fireEvent.click(isolateButtons[0]);
      fireEvent.click(isolateButtons[1]);
      fireEvent.click(isolateButtons[2]);
      fireEvent.click(isolateButtons[3]);
      fireEvent.click(screen.getByRole('button', { name: 'vssadmin.exe' }));
      fireEvent.click(screen.getByRole('button', { name: /preserve volatile memory\/logs/i }));
      fireEvent.click(screen.getByRole('button', { name: /Verify clean immutable snapshots/i }));
    },
    assertSubmittedStateRetained: () => {
      expect(screen.getAllByRole('button', { name: 'Isolated' })).toHaveLength(4);
      expect(screen.getByRole('button', { name: 'vssadmin.exe' })).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      // Non-mutating EDR host card inspection remains accessible
      fireEvent.click(screen.getByText('Backup-NAS'));
      expect(screen.getByText(/EDR Process & Network Telemetry — Backup-NAS/)).toBeInTheDocument();
      for (const btn of screen.getAllByRole('button', { name: /^(Isolate Host|Isolated)$/ })) {
        expect(btn).toBeDisabled();
      }
    },
  },
  {
    roomIndex: 8,
    submitLabel: 'Deploy Cloud Hardening & Unlock',
    applyValidSolution: () => {
      fireEvent.click(screen.getByRole('button', { name: 'Permitted' }));
      fireEvent.click(screen.getByRole('button', { name: 'IMDSv2 (HttpTokens: required)' }));
      fireEvent.click(screen.getByRole('button', { name: 'Active' }));
      fireEvent.click(screen.getByRole('button', { name: '"*" (Admin Wildcard)' }));
      fireEvent.click(screen.getByRole('button', { name: '"*" (All Buckets)' }));
    },
    assertSubmittedStateRetained: () => {
      expect(screen.getByRole('button', { name: 'Blocked' })).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Revoked' })).toBeDisabled();
      expect(screen.getByRole('button', { name: '"s3:GetObject"' })).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      expect(screen.getByRole('button', { name: 'IMDSv1 (Optional Tokens)' })).toBeDisabled();
    },
  },
  {
    roomIndex: 9,
    submitLabel: /Seal Core Vault & Escape/,
    applyValidSolution: () => {
      fireEvent.click(screen.getByText('auth-helper-2.4.1.tgz'));
      fireEvent.change(screen.getByPlaceholderText('e.g. 3a7c9e'), {
        target: { value: '9f8e7d' },
      });
      fireEvent.change(screen.getByPlaceholderText('Decoded domain...'), {
        target: { value: 'exfil-vault.badc2.net' },
      });
      fireEvent.click(screen.getByRole('button', { name: 'Inactive' }));
      const pendingButtons = screen.getAllByRole('button', { name: 'Pending' });
      fireEvent.click(pendingButtons[0]);
      fireEvent.click(pendingButtons[1]);
    },
    assertSubmittedStateRetained: () => {
      const hashInput = screen.getByPlaceholderText('e.g. 3a7c9e') as HTMLInputElement;
      const domainInput = screen.getByPlaceholderText('Decoded domain...') as HTMLInputElement;
      expect(hashInput.value).toBe('9f8e7d');
      expect(hashInput).toBeDisabled();
      expect(domainInput.value).toBe('exfil-vault.badc2.net');
      expect(domainInput).toBeDisabled();
    },
    assertReadOnlyInspectionAndLock: () => {
      // Non-mutating evidence tabs and Base64 payload decoder remain accessible
      fireEvent.click(screen.getByRole('button', { name: '2. Build Provenance' }));
      expect(
        screen.getByText(/CI\/CD registry publish audit & Kubernetes deployment rollouts/)
      ).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: '3. Runtime & DNS' }));
      fireEvent.click(screen.getByRole('button', { name: 'Load into Decoder' }));
      fireEvent.click(screen.getByRole('button', { name: 'Decode Base64' }));
      expect(screen.getByText(/Decoded Payload: exfil-vault\.badc2\.net/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Active' })).toBeDisabled();
    },
  },
];

describe('Campaign Mode Workspace Retention After Submission (All 10 Rooms)', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  let mistakesByRoom: Record<number, number>;

  beforeEach(() => {
    window.localStorage.clear();
    mistakesByRoom = {};
    fetchSpy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const parsedBody =
        typeof init?.body === 'string' && init.body.trim().length > 0
          ? (JSON.parse(init.body) as Record<string, unknown>)
          : {};
      const sessionMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/session/);
      if (sessionMatch) {
        const roomId = Number(sessionMatch[1]);
        const mistakes = mistakesByRoom[roomId] ?? 0;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            sessionId: `sess-retain-${roomId}`,
            hintsRevealed: 0,
            mistakes,
            attemptsUsed: mistakes,
            attemptsRemaining: Math.max(0, 3 - mistakes),
            maxAttempts: 3,
            isReplay: false,
          }),
        };
      }
      const mistakeMatch = url.match(/\/api\/campaign\/sessions\/sess-retain-(\d+)\/mistake/);
      if (mistakeMatch) {
        const roomId = Number(mistakeMatch[1]);
        const nextMistakes = (mistakesByRoom[roomId] ?? 0) + 1;
        mistakesByRoom[roomId] = nextMistakes;
        const finalized = nextMistakes >= 3;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            mistakes: nextMistakes,
            attemptsUsed: nextMistakes,
            attemptsRemaining: Math.max(0, 3 - nextMistakes),
            maxAttempts: 3,
            isReplay: false,
            finalized,
            outcome: finalized ? 'unsuccessful' : undefined,
            roomScore: 0,
            progress: finalized
              ? { callsign: 'Retain Operator', completedRooms: {}, readIntelIds: [], unlockedAchievements: [] }
              : undefined,
            leaderboardRank: null,
          }),
        };
      }
      const completeMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/complete/);
      if (completeMatch) {
        const roomId = Number(completeMatch[1]);
        const verification = verifyCampaignRoomSolution(roomId, parsedBody.solution);
        if (!verification.valid) {
          const nextMistakes = (mistakesByRoom[roomId] ?? 0) + 1;
          mistakesByRoom[roomId] = nextMistakes;
          const finalized = nextMistakes >= 3;
          return {
            ok: false,
            status: 422,
            json: async () => ({
              error: verification.reason || 'Submitted puzzle solution did not pass verification.',
              ...(finalized ? { errorCode: 'attempts_exhausted', finalized: true, outcome: 'unsuccessful', roomScore: 0, pointsAwarded: 0, progress: { callsign: 'Retain Operator', completedRooms: {}, readIntelIds: [], unlockedAchievements: [] } } : {}),
              mistakes: nextMistakes,
              attemptsUsed: nextMistakes,
              attemptsRemaining: Math.max(0, 3 - nextMistakes),
              maxAttempts: 3,
              isReplay: false,
            }),
          };
        }
        const mistakes = mistakesByRoom[roomId] ?? 0;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            progress: { callsign: 'Retain Operator', completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
            roomScore: 1000,
            pointsAwarded: 1000,
            isReplay: false,
            outcome: 'solved',
            evaluatedAttempts: mistakes + 1,
            firstAttemptSuccess: mistakes === 0,
            elapsedSeconds: 12,
            hintsUsed: 0,
            mistakes,
            newlyUnlocked: [],
            leaderboardRank: null,
          }),
        };
      }
      const forfeitMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/forfeit/);
      if (forfeitMatch) {
        const roomId = Number(forfeitMatch[1]);
        const mistakes = mistakesByRoom[roomId] ?? 0;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            progress: { callsign: 'Retain Operator', completedRooms: {}, readIntelIds: [], unlockedAchievements: [] },
            roomScore: 0,
            hintsUsed: 0,
            evaluatedAttempts: mistakes,
            outcome: 'unsuccessful',
            forfeited: true,
            alreadyFinalized: false,
            leaderboardRank: null,
          }),
        };
      }
      if (url.includes('/draft')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            roomId: 1,
            stale: false,
            officialLocked: false,
            drafts: { roomId: 1, officialDraft: null, replayDraft: null },
          }),
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ entries: [] }),
      };
    });
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    cleanup();
  });

  it.each(ROOM_DRIVERS)(
    'retains full puzzle workspace, briefing, evidence, and read-only submitted state after solving Room index $roomIndex',
    async ({
      roomIndex,
      submitLabel,
      applyValidSolution,
      assertSubmittedStateRetained,
      assertReadOnlyInspectionAndLock,
    }) => {
      const room = ROOMS[roomIndex];
      const onCompleteRoom = vi.fn().mockReturnValue([]);
      const onReadIntel = vi.fn();
      const onGoNextRoom = vi.fn();
      const onOpenLeaderboard = vi.fn();

      render(
        <AuthProvider>
          <RoomWorkspace
            room={room}
            muted={true}
            onToggleMute={vi.fn()}
            onBack={vi.fn()}
            onReadIntel={onReadIntel}
            onCompleteRoom={onCompleteRoom}
            onGoNextRoom={onGoNextRoom}
            onOpenLeaderboard={onOpenLeaderboard}
          />
        </AuthProvider>
      );

      const puzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
      expect(puzzleWrapper).toHaveAttribute('data-readonly', 'false');
      const mountedChildBeforeSubmit = puzzleWrapper.firstElementChild as HTMLElement;
      expect(mountedChildBeforeSubmit).toBeTruthy();

      fetchSpy.mockClear();
      applyValidSolution();
      fireEvent.click(screen.getByRole('button', { name: submitLabel }));

      // Zero extra AI calls triggered to retain puzzle state
      await waitFor(() => {
        expect(puzzleWrapper).toHaveAttribute('data-readonly', 'true');
      });
      const tutorCalls = fetchSpy.mock.calls.filter(([u]) => String(u).includes('/api/tutor'));
      expect(tutorCalls).toHaveLength(0);

      // Exact same puzzle DOM tree remains mounted (not unmounted or remounted)
      expect(mountedChildBeforeSubmit.isConnected).toBe(true);
      expect(puzzleWrapper.firstElementChild).toBe(mountedChildBeforeSubmit);
      expect(screen.getByText('Finalized · Read-Only')).toBeInTheDocument();

      // Incident Briefing and Investigation Objective remain visible
      expect(screen.getByRole('heading', { name: 'Incident Briefing' })).toBeInTheDocument();
      expect(screen.getByText(room.briefing)).toBeInTheDocument();
      expect(screen.getByRole('heading', { name: 'Investigation Objective' })).toBeInTheDocument();
      expect(screen.getByText(room.objective)).toBeInTheDocument();

      // Primary submit button is disabled and View Solution forfeit button is hidden
      expect(screen.getByRole('button', { name: submitLabel })).toBeDisabled();
      expect(screen.queryByTestId('campaign-view-solution-btn')).not.toBeInTheDocument();

      // Submitted selections/configurations remain intact and non-mutating inspection tools still work
      assertSubmittedStateRetained();
      assertReadOnlyInspectionAndLock();

      // Evaluation Feedback and Solution & Analysis render BELOW the puzzle workspace
      const evalSection = document.querySelector(
        '[data-workspace-section="evaluation-feedback"]'
      ) as HTMLElement;
      const solutionRegion = screen.getByRole('region', { name: 'Solution & Analysis' });
      expect(evalSection).toBeInTheDocument();
      expect(within(evalSection).getByText(`${room.title} Contained`)).toBeInTheDocument();
      assertFollowsInDom(puzzleWrapper, evalSection);
      assertFollowsInDom(puzzleWrapper, solutionRegion);

      // Post-completion navigation buttons remain functional
      expect(screen.getByRole('button', { name: 'Replay Challenge' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Campaign Leaderboard' })).toBeInTheDocument();
      if (room.id < 10) {
        expect(screen.getByRole('button', { name: /Next Room/ })).toBeInTheDocument();
      } else {
        expect(screen.queryByRole('button', { name: /Next Room/ })).not.toBeInTheDocument();
      }
    }
  );

  it('keeps answers editable after an incorrect submission with attempts remaining, preserves selections, and clears stale error feedback on subsequent solve', async () => {
    const room = ROOMS[3]; // Room 04: Packet Forensics
    const onCompleteRoom = vi.fn().mockReturnValue([]);

    render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const puzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
    const mountedPuzzleNode = puzzleWrapper.firstElementChild as HTMLElement;

    // Flag the 2 anomalous frames correctly, but enter an incorrect override key
    const flagButtons = screen.getAllByRole('button', { name: 'Flag Anomaly' });
    fireEvent.click(flagButtons[4]);
    fireEvent.click(flagButtons[5]);
    const keyInput = screen.getByLabelText('Leaked Override Key') as HTMLInputElement;
    fireEvent.change(keyInput, { target: { value: 'GATE-0000' } });

    fireEvent.click(screen.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }));

    // 1. Attempts decrement to 2/3, puzzle stays mounted and editable
    await waitFor(() => {
      expect(screen.getByText('Attempts: 2 / 3 left')).toBeInTheDocument();
    });
    expect(puzzleWrapper).toHaveAttribute('data-readonly', 'false');
    expect(mountedPuzzleNode.isConnected).toBe(true);
    expect(keyInput).not.toBeDisabled();
    expect(keyInput.value).toBe('GATE-0000');
    expect(screen.getByText('2 frames flagged')).toBeInTheDocument();

    // 2. Neutral evaluation feedback is displayed without revealing hints or Solution & Analysis
    const inlineFeedback = screen.getByTestId('puzzle-evaluation-feedback');
    expect(inlineFeedback).toHaveTextContent(/override key/i);
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(document.body.querySelector('[data-hint-panel="true"]')).toBeNull();

    // 3. Player revises only the override key without re-flagging frames and submits valid answer
    fireEvent.change(keyInput, { target: { value: 'GATE-7492' } });
    fireEvent.click(screen.getByRole('button', { name: 'Seal Wiretap & Unlock Door' }));

    // Stale error banner is cleared, puzzle locks read-only with revised key preserved, and Solved feedback renders below
    await waitFor(() => {
      expect(puzzleWrapper).toHaveAttribute('data-readonly', 'true');
    });
    expect(screen.queryByTestId('puzzle-evaluation-feedback')).not.toBeInTheDocument();
    expect(keyInput.value).toBe('GATE-7492');
    expect(keyInput).toBeDisabled();
    expect(onCompleteRoom).toHaveBeenCalledTimes(1);
    expect(onCompleteRoom.mock.calls[0][0]).toMatchObject({
      roomId: 4,
      mistakes: 1,
      evaluatedAttempts: 2,
      outcome: 'solved',
    });
    const evalSection = document.querySelector(
      '[data-workspace-section="evaluation-feedback"]'
    ) as HTMLElement;
    assertFollowsInDom(puzzleWrapper, evalSection);
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
  });

  it('retains original puzzle and last submitted answers in read-only mode after exhausting all 3 attempts', async () => {
    const room = ROOMS[1]; // Room 02: Salted Vault Breach
    const onCompleteRoom = vi.fn().mockReturnValue([]);

    render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const puzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
    const pwdInput = screen.getByPlaceholderText(
      'Enter cracked shared password...'
    ) as HTMLInputElement;

    fireEvent.change(pwdInput, { target: { value: 'wrong-guess-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }));
    await waitFor(() => {
      expect(screen.getByText('Attempts: 2 / 3 left')).toBeInTheDocument();
    });
    expect(puzzleWrapper).toHaveAttribute('data-readonly', 'false');

    fireEvent.change(pwdInput, { target: { value: 'wrong-guess-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }));
    await waitFor(() => {
      expect(screen.getByText('Attempts: 1 / 3 left')).toBeInTheDocument();
    });
    expect(puzzleWrapper).toHaveAttribute('data-readonly', 'false');

    fireEvent.change(pwdInput, { target: { value: 'wrong-guess-3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' }));

    // Finalized after 3 attempts: puzzle remains visible, preserves last input, and becomes read-only
    await waitFor(() => {
      expect(puzzleWrapper).toHaveAttribute('data-readonly', 'true');
    });
    expect(screen.getByText('Finalized · Read-Only')).toBeInTheDocument();
    expect(pwdInput.value).toBe('wrong-guess-3');
    expect(pwdInput).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' })).toBeDisabled();
    expect(screen.queryByTestId('campaign-view-solution-btn')).not.toBeInTheDocument();

    const evalSection = document.querySelector(
      '[data-workspace-section="evaluation-feedback"]'
    ) as HTMLElement;
    expect(evalSection).toHaveTextContent('Room 02 Finalized · 3 Attempts Used');
    expect(evalSection).toHaveTextContent('Recorded as Unsuccessful (0 pts)');
    assertFollowsInDom(puzzleWrapper, evalSection);
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
    expect(onCompleteRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 2,
        score: 0,
        outcome: 'unsuccessful',
        forfeited: false,
        evaluatedAttempts: 3,
      })
    );
  });

  it('retains original puzzle and partial answers in read-only mode after voluntarily revealing the solution', async () => {
    const room = ROOMS[0]; // Room 01: The Poisoned Inbox
    const onCompleteRoom = vi.fn().mockReturnValue([]);

    render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const puzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
    // Make a partial selection before forfeiting
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    expect(screen.getByText('1 / 4 reviewed')).toBeInTheDocument();

    // Click View Solution -> inline confirmation dialog appears below puzzle without unmounting puzzle
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    const dialog = screen.getByRole('alertdialog');
    assertFollowsInDom(puzzleWrapper, dialog);

    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Reveal Solution (0 pts)' }));

    // Puzzle remains mounted with partial classification preserved and locked read-only
    await waitFor(() => {
      expect(puzzleWrapper).toHaveAttribute('data-readonly', 'true');
    });
    expect(screen.getByText('1 / 4 reviewed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Flag Phishing' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Verify & Unlock Door' })).toBeDisabled();

    const evalSection = document.querySelector(
      '[data-workspace-section="evaluation-feedback"]'
    ) as HTMLElement;
    expect(evalSection).toHaveTextContent('Room 01 Finalized · Solution Revealed');
    expect(evalSection).toHaveTextContent('Recorded as Unsuccessful (0 pts)');
    assertFollowsInDom(puzzleWrapper, evalSection);
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
    expect(onCompleteRoom).toHaveBeenCalledWith(
      expect.objectContaining({
        roomId: 1,
        score: 0,
        outcome: 'unsuccessful',
        forfeited: true,
      })
    );
  });

  it('resets question state, removes solutions, keeps Educational Replay · Official Result Locked, and restores Submit Answer and View Solution on Replay Challenge across mobile and desktop viewports', async () => {
    // Test mobile viewport (375px) first, then desktop viewport (1280px)
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 });
    window.dispatchEvent(new Event('resize'));

    const officialRecord: RoomCompletionRecord = {
      roomId: 1,
      bestScore: 925,
      bestTimeSeconds: 45,
      hintsUsed: 1,
      attempts: 1,
      evaluatedAttempts: 1,
      outcome: 'solved',
      completedAt: '2026-12-17T00:00:00.000Z',
      verified: false,
    };

    const onCompleteRoom = vi.fn().mockReturnValue([]);
    const onGoNextRoom = vi.fn();

    const { rerender } = render(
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

    // Solve Room 01
    ROOM_DRIVERS[0].applyValidSolution();
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    await waitFor(() => {
      expect(screen.getByTestId('campaign-puzzle-workspace')).toHaveAttribute('data-readonly', 'true');
    });
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();

    // Rerender with existingCompletion recorded by parent App, then click Replay Challenge
    rerender(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[0]}
          existingCompletion={officialRecord}
          isRoomCompletedPreviously={true}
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

    fireEvent.click(screen.getByRole('button', { name: 'Replay Challenge' }));

    // Fresh editable puzzle mounts for Educational Replay, solutions are removed, and Submit + View Solution are restored
    const replayPuzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
    expect(replayPuzzleWrapper).toHaveAttribute('data-readonly', 'false');
    expect(screen.getByText('Educational Replay · Official Result Locked')).toBeInTheDocument();
    expect(screen.getByText('0 / 4 reviewed')).toBeInTheDocument();
    expect(screen.getByText(/Solved · 925 pts/)).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-workspace-section="evaluation-feedback"]')
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Verify & Unlock Door' })).not.toBeDisabled();
    expect(screen.getByTestId('campaign-view-solution-btn')).toHaveTextContent(/^View Solution$/i);

    // Make a partial selection during replay, then click View Solution & confirm
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    expect(screen.getByText('1 / 4 reviewed')).toBeInTheDocument();
    const mountedReplayChild = replayPuzzleWrapper.firstElementChild as HTMLElement;

    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    const replayDialog = screen.getByRole('alertdialog');
    expect(replayDialog).toHaveTextContent('Reveal Official Solution?');
    assertFollowsInDom(replayPuzzleWrapper, replayDialog);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & View Solution' }));

    // Puzzle retains partial state in read-only mode, Solution & Analysis renders below, and official score stays locked
    expect(mountedReplayChild.isConnected).toBe(true);
    expect(replayPuzzleWrapper).toHaveAttribute('data-readonly', 'true');
    expect(screen.getByText('1 / 4 reviewed')).toBeInTheDocument();
    const replaySolutionRegion = screen.getByRole('region', { name: 'Solution & Analysis' });
    assertFollowsInDom(replayPuzzleWrapper, replaySolutionRegion);
    expect(screen.getByText('Room 01 Educational Replay · Solution Revealed')).toBeInTheDocument();
    expect(onCompleteRoom).toHaveBeenCalledTimes(1);

    // Switch to desktop viewport (1280px), click Replay Challenge again -> resets puzzle & removes solution again
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1280 });
    window.dispatchEvent(new Event('resize'));

    fireEvent.click(screen.getByRole('button', { name: 'Replay Challenge' }));
    expect(screen.getByText('Educational Replay · Official Result Locked')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Solution & Analysis' })).not.toBeInTheDocument();
    expect(screen.getByText('0 / 4 reviewed')).toBeInTheDocument();
    expect(screen.getByTestId('campaign-view-solution-btn')).toBeInTheDocument();

    // Complete all classifications and submit during replay
    ROOM_DRIVERS[0].applyValidSolution();
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));

    await waitFor(() => {
      expect(screen.getByText('Room 01 Educational Replay Complete')).toBeInTheDocument();
    });
    expect(screen.getByRole('region', { name: 'Solution & Analysis' })).toBeInTheDocument();
    // Official score remains locked at 925 and onCompleteRoom was not called a second time
    expect(onCompleteRoom).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Next Room/ }));
    expect(onGoNextRoom).toHaveBeenCalledWith(2);

    // Simulate parent advancing to Room 02
    rerender(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[1]}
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

    expect(screen.getByRole('heading', { name: ROOMS[1].title })).toBeInTheDocument();
    expect(screen.getByTestId('campaign-puzzle-workspace')).toHaveAttribute('data-readonly', 'false');
    expect(screen.getByText('Attempts: 3 / 3 left')).toBeInTheDocument();
  });

  it('retains Room 05 Stage 1 input and unlocks read-only Stage 2 inspection when View Solution is clicked before bypassing Stage 1', async () => {
    const room = ROOMS[4]; // Room 05: SQL Injection Vault
    const onCompleteRoom = vi.fn().mockReturnValue([]);

    render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const puzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
    const sqliInput = screen.getByLabelText(/Login Form Input:/i) as HTMLInputElement;
    fireEvent.change(sqliInput, { target: { value: 'alice_probe' } });

    // Before View Solution, Stage 2 is locked until Stage 1 bypass is confirmed
    const stage2Tab = screen.getByRole('button', { name: /Stage 2: Query Implementation/i });
    expect(stage2Tab).toBeDisabled();

    // Click View Solution and confirm
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Reveal Solution (0 pts)' }));

    // Stage 1 input is retained in read-only mode
    await waitFor(() => {
      expect(puzzleWrapper).toHaveAttribute('data-readonly', 'true');
    });
    expect(sqliInput.value).toBe('alice_probe');
    expect(sqliInput).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Execute Sandbox Query' })).toBeDisabled();

    // Stage 2 tab is now inspectable in read-only mode so players can review Implementation A–E alongside Solution & Analysis
    expect(stage2Tab).not.toBeDisabled();
    fireEvent.click(stage2Tab);
    expect(screen.getByText('Implementation C')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' })).toBeDisabled();

    // Solution & Analysis renders below the retained puzzle workspace
    const solutionRegion = screen.getByRole('region', { name: 'Solution & Analysis' });
    assertFollowsInDom(puzzleWrapper, solutionRegion);
  });

  it('retains Room 02 partial inputs in read-only mode while keeping the non-mutating Run Lookup tool interactive after View Solution', async () => {
    const room = ROOMS[1]; // Room 02: Salted Vault Breach
    const onCompleteRoom = vi.fn().mockReturnValue([]);

    render(
      <AuthProvider>
        <RoomWorkspace
          room={room}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const puzzleWrapper = screen.getByTestId('campaign-puzzle-workspace');
    const pwdInput = screen.getByPlaceholderText(
      'Enter cracked shared password...'
    ) as HTMLInputElement;
    fireEvent.change(pwdInput, { target: { value: 'partial-guess' } });

    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm & Reveal Solution (0 pts)' }));

    await waitFor(() => {
      expect(puzzleWrapper).toHaveAttribute('data-readonly', 'true');
    });
    expect(pwdInput.value).toBe('partial-guess');
    expect(pwdInput).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Rotate Credentials & Unlock Door' })).toBeDisabled();

    // Non-mutating forensic lookup remains interactive for post-solution review
    const runLookupButtons = screen.getAllByRole('button', { name: 'Run Lookup' });
    expect(runLookupButtons.length).toBeGreaterThan(0);
    expect(runLookupButtons[0]).not.toBeDisabled();
    fireEvent.click(runLookupButtons[0]);

    const solutionRegion = screen.getByRole('region', { name: 'Solution & Analysis' });
    assertFollowsInDom(puzzleWrapper, solutionRegion);
  });

  it('displays exact attempts left right after clicking Submit across pre-checks, incorrect attempts, solved completion, and Educational Replay', async () => {
    const onCompleteRoom = vi.fn().mockReturnValue([]);

    const firstMount = render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[0]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={onCompleteRoom}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const submitBtn = screen.getByRole('button', { name: 'Verify & Unlock Door' });

    // Non-penalizing incomplete pre-check keeps all 3 attempts left
    fireEvent.click(submitBtn);
    expect(screen.getByTestId('campaign-post-submit-attempts-left')).toHaveTextContent(
      '3 attempts left (3 of 3)'
    );

    // Classify all 4 emails wrongly and submit Attempt 1 -> 2 attempts left
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(screen.getByTestId('campaign-post-submit-attempts-left')).toHaveTextContent(
        '2 attempts left (2 of 3)'
      );
    });

    // Fix classifications & domain IOC, then solve on Attempt 2 -> 1 attempt left in finalized Evaluation Feedback
    fireEvent.click(screen.getByText('Action Required: Corporate SSO Password Expiring in 2 Hours'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));

    fireEvent.click(submitBtn);
    await waitFor(() => {
      expect(screen.getByTestId('campaign-finalized-attempts-left')).toHaveTextContent(
        'Attempt 2 of 3 · 1 attempt left'
      );
    });

    // Start Educational Replay and submit an incorrect attempt -> shows Unlimited replay attempts
    fireEvent.click(screen.getByRole('button', { name: 'Replay Challenge' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    await waitFor(() => {
      expect(screen.getByTestId('campaign-post-submit-attempts-left')).toHaveTextContent(
        'Unlimited replay attempts'
      );
    });

    firstMount.unmount();

    // Exhaust all 3 attempts in Room 09 and confirm 2 -> 1 -> 0 attempts left after each Submit click
    render(
      <AuthProvider>
        <RoomWorkspace
          room={ROOMS[8]}
          muted={true}
          onToggleMute={vi.fn()}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={vi.fn().mockReturnValue([])}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      </AuthProvider>
    );

    const deployBtn = screen.getByRole('button', { name: /Deploy Cloud Hardening & Unlock/i });
    fireEvent.click(deployBtn);
    await waitFor(() => {
      expect(screen.getByTestId('campaign-post-submit-attempts-left')).toHaveTextContent(
        '2 attempts left (2 of 3)'
      );
    });

    fireEvent.click(deployBtn);
    await waitFor(() => {
      expect(screen.getByTestId('campaign-post-submit-attempts-left')).toHaveTextContent(
        '1 attempt left (1 of 3)'
      );
    });

    fireEvent.click(deployBtn);
    await waitFor(() => {
      expect(screen.getByTestId('campaign-post-submit-attempts-left')).toHaveTextContent(
        '0 attempts left (0 of 3)'
      );
    });
    await waitFor(() => {
      expect(screen.getByTestId('campaign-finalized-attempts-left')).toHaveTextContent(
        'Attempt 3 of 3 · 0 attempts left'
      );
    });
  });
});

