// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';
import type { AcademyChallengePublic, AcademyChallengeSummary } from '../shared/academy';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { ROOMS } from '../src/data/levels';
import type { DynamicChallengePublic, RoomCompletionRecord } from '../src/types/game';
import {
  loadLocalAcademyProgressMap,
  saveLocalAcademyProgressMap,
} from '../src/utils/academyStorage';
import { saveGuestChallengeToLocalLibrary } from '../src/utils/guestChallengeLibrary';
import { buildGuestSamplePublicChallenge } from '../shared/guestSamplePublic';

const authMock = vi.hoisted(() => ({
  user: null as null | {
    uid: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
  },
  getFreshToken: async () => (authMock.user ? 'mock-id-token' : null),
}));

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => ({
    authReady: true,
    firebaseConfigured: true,
    user: authMock.user,
    getFreshToken: authMock.getFreshToken,
    signInWithEmail: vi.fn(),
    registerWithEmail: vi.fn(),
    signInWithGoogle: vi.fn(),
    resendVerificationEmail: vi.fn(),
    reloadUser: vi.fn(),
    signOutUser: vi.fn(),
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => children,
}));

const academySyncSpies = vi.hoisted(() => ({
  loadAllAcademyProgressFromFirestore: vi.fn(async () => ({})),
  saveAcademyProgressToFirestore: vi.fn(async () => {}),
}));

vi.mock('../src/utils/academySync', () => ({
  loadAllAcademyProgressFromFirestore: academySyncSpies.loadAllAcademyProgressFromFirestore,
  saveAcademyProgressToFirestore: academySyncSpies.saveAcademyProgressToFirestore,
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

function assertButtonPrecedesInDom(saveBtn: HTMLElement, submitBtn: HTMLElement) {
  const pos = saveBtn.compareDocumentPosition(submitBtn);
  expect(Boolean(pos & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
}

const FULL_CATALOG = buildAcademyCatalogResponse();
const ACADEMY_DEF = getAcademyChallengeById('aaa-01')!;
const ACADEMY_SUMMARY: AcademyChallengeSummary = FULL_CATALOG.challenges.find(
  (c) => c.challengeId === 'aaa-01'
)!;

const ACADEMY_CHALLENGE_PUBLIC: AcademyChallengePublic = {
  challengeId: ACADEMY_DEF.challengeId,
  incidentId: ACADEMY_DEF.incidentId,
  topicSlug: ACADEMY_DEF.topicSlug,
  topicTitle: ACADEMY_SUMMARY.topicTitle,
  topicOrder: ACADEMY_SUMMARY.topicOrder,
  orderInTopic: ACADEMY_DEF.orderInTopic,
  title: ACADEMY_DEF.title,
  difficulty: ACADEMY_DEF.difficulty,
  severity: ACADEMY_DEF.severity,
  environment: ACADEMY_DEF.environment,
  estimatedMinutes: ACADEMY_DEF.estimatedMinutes,
  tags: [...ACADEMY_DEF.tags],
  learningObjectives: [...ACADEMY_DEF.learningObjectives],
  briefing: ACADEMY_DEF.briefing,
  objective: ACADEMY_DEF.objective,
  evidence: ACADEMY_DEF.evidence,
  topology: ACADEMY_DEF.topology,
  investigationFields: ACADEMY_DEF.investigationFields,
  hintsTotal: ACADEMY_DEF.hints.length,
  references: ACADEMY_DEF.solution.references,
  mitreTechniques: ACADEMY_DEF.solution.mitreTechniques,
};

const SAMPLE_DYNAMIC_CHALLENGE: DynamicChallengePublic = buildGuestSamplePublicChallenge({
  sessionId: 'dyn-sess-sample-save-01',
});

const CAMPAIGN_SUBMIT_LABELS: Record<number, RegExp | string> = {
  1: 'Verify & Unlock Door',
  2: 'Rotate Credentials & Unlock Door',
  3: 'Test Traffic Flow',
  4: 'Seal Wiretap & Unlock Door',
  5: 'Execute Sandbox Query',
  6: 'Establish Trusted Tunnel',
  7: 'Apply Identity Lockdown',
  8: /Execute Network Containment/,
  9: 'Deploy Cloud Hardening & Unlock',
  10: 'Seal Core Vault & Escape',
};

describe('Save Progress Button & State Restoration Across All 3 Modes', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    authMock.user = null;
    academySyncSpies.loadAllAcademyProgressFromFirestore.mockResolvedValue({});
    academySyncSpies.saveAcademyProgressToFirestore.mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('places Save Progress immediately before Submit Answer in Training Academy, saves inputs & notes, and restores them on re-entry (including mid-replay)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/academy/challenges/aaa-01/reveal-solution')) {
          return new Response(
            JSON.stringify({
              challengeId: 'aaa-01',
              solutionBreakdown: ACADEMY_DEF.solution,
            }),
            { status: 200 }
          );
        }
        if (url.includes('/api/academy/challenges/aaa-01')) {
          return new Response(JSON.stringify(ACADEMY_CHALLENGE_PUBLIC), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    function AcademyTestHarness() {
      const [progressState, setProgressState] = React.useState(
        () => loadLocalAcademyProgressMap(null)['aaa-01']
      );
      const handleUpdate = (updated: ReturnType<typeof loadLocalAcademyProgressMap>[string]) => {
        const prev = loadLocalAcademyProgressMap(null);
        saveLocalAcademyProgressMap({ ...prev, [updated.challengeId]: updated }, null);
        setProgressState(updated);
      };
      return (
        <AcademyChallengeWorkspace
          challengeSummary={ACADEMY_SUMMARY}
          progress={progressState}
          nextChallengeSummary={null}
          cloudSyncStatus="idle"
          cloudSyncError={null}
          onRetryCloudSync={vi.fn()}
          onUpdateProgress={handleUpdate}
          onBackToHub={vi.fn()}
          onBackHome={vi.fn()}
          onOpenChallenge={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      );
    }

    const firstField = ACADEMY_DEF.investigationFields[0];
    const secondField = ACADEMY_DEF.investigationFields[1];

    const firstMount = render(<AcademyTestHarness />);

    await screen.findByText(ACADEMY_DEF.title);

    const saveBtn = screen.getByTestId('workspace-save-progress-btn');
    const submitBtn = screen.getByRole('button', { name: 'Submit Answer' });
    expect(saveBtn).toHaveTextContent('Save Progress');
    assertButtonPrecedesInDom(saveBtn, submitBtn);

    const getOptionInput = (fieldId: string, optionId: string) =>
      document
        .getElementById(`academy-field-${fieldId}`)!
        .querySelector(`input[value="${optionId}"]`) as HTMLInputElement;

    const option1A = firstField.options[0];
    const option1B = firstField.options[1];
    fireEvent.click(getOptionInput(firstField.id, option1A.id));

    const option2A = secondField?.options[0];
    if (secondField && option2A) {
      fireEvent.click(getOptionInput(secondField.id, option2A.id));
    }

    const expandNotesBtn = screen.queryByRole('button', { name: /Investigation Notes/i });
    if (expandNotesBtn && expandNotesBtn.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(expandNotesBtn);
    }
    const notesInput = screen.getByPlaceholderText(/Scratchpad|timestamps|IOCs|notes/i);
    fireEvent.change(notesInput, { target: { value: 'Saved Academy analyst scratchpad note' } });

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });

    firstMount.unmount();

    // Re-enter the same Academy question and verify saved selections & notes load automatically
    const secondMount = render(<AcademyTestHarness />);

    await screen.findByText(ACADEMY_DEF.title);
    expect(getOptionInput(firstField.id, option1A.id).checked).toBe(true);

    if (secondField && option2A) {
      expect(getOptionInput(secondField.id, option2A.id).checked).toBe(true);
    }

    const restoredNotes = screen.getByPlaceholderText(
      /Scratchpad|timestamps|IOCs|notes/i
    ) as HTMLTextAreaElement;
    expect(restoredNotes.value).toBe('Saved Academy analyst scratchpad note');

    // Reveal solution, start Replay Challenge, save replay draft, and confirm re-entry restores replay progress
    fireEvent.click(screen.getByRole('button', { name: 'View Solution' }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm & View Solution/i }));
    const replayBtn = await screen.findByRole('button', { name: /Replay Challenge/i });
    fireEvent.click(replayBtn);

    expect(getOptionInput(firstField.id, option1A.id).checked).toBe(false);

    fireEvent.click(getOptionInput(firstField.id, option1B.id));
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });

    secondMount.unmount();

    render(<AcademyTestHarness />);

    await screen.findByText(ACADEMY_DEF.title);
    expect(screen.getByTestId('workspace-save-progress-btn')).toBeInTheDocument();
    expect(getOptionInput(firstField.id, option1B.id).checked).toBe(true);
  });

  it('places Save Progress immediately before Submit Answer in Dynamic Challenge Mode, saves structured answers & notes, and restores them when resuming from Challenge Library', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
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
            { status: 200 }
          );
        }
        if (url.includes('/api/dynamic-challenges/guest-sample/session')) {
          return new Response(
            JSON.stringify({
              challenge: buildGuestSamplePublicChallenge({
                sessionId: 'dyn-sess-sample-save-01',
              }),
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    saveGuestChallengeToLocalLibrary(SAMPLE_DYNAMIC_CHALLENGE);

    const firstDynMount = render(
      <DynamicChallengeWorkspace onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />
    );

    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));

    await screen.findByText(SAMPLE_DYNAMIC_CHALLENGE.title);

    const saveBtn = screen.getByTestId('workspace-save-progress-btn');
    const submitBtn = screen.getByRole('button', { name: 'Submit Answer' });
    expect(saveBtn).toHaveTextContent('Save Progress');
    assertButtonPrecedesInDom(saveBtn, submitBtn);

    const rootCauseOptA = document.querySelector(
      '#dynamic-field-exfil_mechanism input[type="radio"]'
    ) as HTMLInputElement;
    const remediationCheckboxes = Array.from(
      document.querySelectorAll('#dynamic-field-immediate_containment input[type="checkbox"]')
    ) as HTMLInputElement[];
    const remediationOptA = remediationCheckboxes[0];
    const remediationOptB = remediationCheckboxes[1];
    const rootCauseVal = rootCauseOptA.value;
    const remValA = remediationOptA.value;
    const remValB = remediationOptB.value;

    fireEvent.click(rootCauseOptA);
    fireEvent.click(remediationOptA);
    fireEvent.click(remediationOptB);

    const dynNotesToggle = screen.queryByRole('button', { name: /Investigation Notes/i });
    if (dynNotesToggle && dynNotesToggle.getAttribute('aria-expanded') === 'false') {
      fireEvent.click(dynNotesToggle);
    }
    const notesInput = document.getElementById('investigation-notebook-input') as HTMLTextAreaElement;
    fireEvent.change(notesInput, {
      target: { value: 'Correlate MAC of 10.40.0.99 on access switch CAM table' },
    });

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });

    // Unmount workspace completely, re-mount Dynamic mode, and Resume the same challenge from Challenge Library
    firstDynMount.unmount();

    render(<DynamicChallengeWorkspace onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    const resumeBtn = await screen.findByRole('button', { name: /^Resume$/i });
    fireEvent.click(resumeBtn);

    await screen.findByText(SAMPLE_DYNAMIC_CHALLENGE.title);
    expect(
      (
        document.querySelector(
          `#dynamic-field-exfil_mechanism input[value="${rootCauseVal}"]`
        ) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(
      (
        document.querySelector(
          `#dynamic-field-immediate_containment input[value="${remValA}"]`
        ) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(
      (
        document.querySelector(
          `#dynamic-field-immediate_containment input[value="${remValB}"]`
        ) as HTMLInputElement
      ).checked
    ).toBe(true);
    expect(
      (document.getElementById('investigation-notebook-input') as HTMLTextAreaElement).value
    ).toBe('Correlate MAC of 10.40.0.99 on access switch CAM table');
  });

  it('places Save Progress immediately before the primary Submit button across all 10 Campaign rooms (including both Stage 1 & Stage 2 of Room 05)', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const sessMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/session/);
        if (sessMatch) {
          return new Response(
            JSON.stringify({
              sessionId: `sess-save-${sessMatch[1]}`,
              hintsRevealed: 0,
              mistakes: 0,
              attemptsUsed: 0,
              attemptsRemaining: 3,
              maxAttempts: 3,
              isReplay: false,
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({}), { status: 200 });
      })
    );

    for (const room of ROOMS) {
      authMock.user =
        room.id <= 2
          ? null
          : {
              uid: 'uid-save-all-rooms',
              email: 'save-rooms@example.com',
              displayName: 'SaveRoomsOp',
              emailVerified: true,
            };
      const { unmount } = render(
        <RoomWorkspace
          room={room}
          onBack={vi.fn()}
          onReadIntel={vi.fn()}
          onCompleteRoom={() => []}
          onGoNextRoom={vi.fn()}
          onOpenLeaderboard={vi.fn()}
        />
      );

      const saveBtn = screen.getByTestId('campaign-save-progress-btn');
      const submitBtn = screen.getByRole('button', { name: CAMPAIGN_SUBMIT_LABELS[room.id] });
      expect(saveBtn).toHaveTextContent('Save Progress');
      assertButtonPrecedesInDom(saveBtn, submitBtn);

      // In Room 05, also verify Stage 2 action bar button ordering
      if (room.id === 5) {
        fireEvent.change(screen.getByLabelText(/Login Form Input/i), {
          target: { value: "' OR 1=1 --" },
        });
        fireEvent.click(submitBtn);
        const stage2SaveBtn = screen.getByTestId('campaign-save-progress-btn');
        const stage2SubmitBtn = screen.getByRole('button', {
          name: 'Deploy Patch & Unlock Door',
        });
        assertButtonPrecedesInDom(stage2SaveBtn, stage2SubmitBtn);
      }

      unmount();
    }
  });

  it('saves and restores Campaign puzzle progress on room re-entry (Room 01, Room 03, Room 05) and clears saved draft on Replay Challenge', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        const sessMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/session/);
        if (sessMatch) {
          return new Response(
            JSON.stringify({
              sessionId: `sess-restore-${sessMatch[1]}`,
              hintsRevealed: 0,
              mistakes: 0,
              attemptsUsed: 0,
              attemptsRemaining: 3,
              maxAttempts: 3,
              isReplay: false,
            }),
            { status: 200 }
          );
        }
        const forfeitMatch = url.match(/\/api\/campaign\/rooms\/(\d+)\/forfeit/);
        if (forfeitMatch) {
          return new Response(
            JSON.stringify({
              progress: {
                uid: 'uid-save-campaign-restore',
                callsign: 'SaveRestoreOp',
                completedRooms: {},
                readIntelIds: [],
                unlockedAchievements: [],
              },
              roomScore: 0,
              hintsUsed: 0,
              evaluatedAttempts: 0,
              outcome: 'unsuccessful',
              forfeited: true,
              alreadyFinalized: false,
              leaderboardRank: null,
            }),
            { status: 200 }
          );
        }
        if (url.includes('/draft')) {
          return new Response(
            JSON.stringify({
              roomId: 1,
              stale: false,
              officialLocked: false,
              drafts: { roomId: 1, officialDraft: null, replayDraft: null },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ entries: [] }), { status: 200 });
      })
    );

    // 1. Room 01 (Guest): verdicts + extracted domain IOC + synchronous ref submission after restore
    authMock.user = null;
    const room1 = ROOMS[0];
    const r1First = render(
      <RoomWorkspace
        room={room1}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Extract Domain IOC' }));
    fireEvent.click(screen.getByText('Q4 Direct Deposit Statement Available'));
    fireEvent.click(screen.getByRole('button', { name: 'Mark Safe' }));

    expect(screen.getByText('2 / 4 reviewed')).toBeInTheDocument();
    expect(screen.getByText('rnicrosoft-sso.com')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Saved');

    // Editing resets button label back to Save Progress
    fireEvent.click(screen.getByText('OVERDUE: Final Wire Notice Invoice #88412'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Save Progress');
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Saved');

    r1First.unmount();

    const onCompleteRoom1 = vi.fn(() => []);
    const r1Second = render(
      <RoomWorkspace
        room={room1}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={onCompleteRoom1}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    expect(screen.getByText('3 / 4 reviewed')).toBeInTheDocument();
    expect(screen.getByText('rnicrosoft-sso.com')).toBeInTheDocument();

    // Finish the 4th email and submit to confirm restored synchronous refs submit cleanly!
    fireEvent.click(screen.getByText('Unrecognized Login Attempt From Unknown Device'));
    fireEvent.click(screen.getByRole('button', { name: 'Flag Phishing' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verify & Unlock Door' }));
    expect(onCompleteRoom1).toHaveBeenCalledTimes(1);
    r1Second.unmount();

    // 2. Room 03 (Authenticated): reordered firewall rules + toggled actions
    authMock.user = {
      uid: 'uid-save-campaign-restore',
      email: 'save-restore@example.com',
      displayName: 'SaveRestoreOp',
      emailVerified: true,
    };
    const room3 = ROOMS[2];
    const r3First = render(
      <RoomWorkspace
        room={room3}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    const allowButtons = screen.getAllByRole('button', { name: 'ALLOW' });
    fireEvent.click(allowButtons[0]); // toggle Legacy Troubleshoot Rule -> DENY
    const moveDownButtons = screen.getAllByRole('button', { name: 'Move rule down' });
    fireEvent.click(moveDownButtons[0]); // move Legacy Troubleshoot Rule to slot 2

    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Saved');
    r3First.unmount();

    const r3Second = render(
      <RoomWorkspace
        room={room3}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    // Public Web HTTPS is now rule #1, and 2 DENY buttons exist (Legacy Troubleshoot + Default Catch-All)
    const ruleTitles = Array.from(
      document.querySelectorAll('p.text-sm.font-medium')
    ).map((el) => el.textContent);
    expect(ruleTitles[0]).toBe('Public Web HTTPS');
    expect(ruleTitles[1]).toBe('Legacy Troubleshoot Rule');
    expect(screen.getAllByRole('button', { name: 'DENY' })).toHaveLength(2);
    r3Second.unmount();

    // 3. Room 05: Stage 2 exploitConfirmed + selectedPatch + strictValidation, plus Replay Challenge reset
    const room5 = ROOMS[4];
    const r5First = render(
      <RoomWorkspace
        room={room5}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    fireEvent.change(screen.getByLabelText(/Login Form Input/i), {
      target: { value: "' OR 1=1 --" },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Execute Sandbox Query' }));
    fireEvent.click(screen.getByText('Implementation D'));
    fireEvent.click(screen.getByRole('button', { name: 'Disabled' })); // enable strictValidation -> Enforced
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Saved');
    r5First.unmount();

    const r5Second = render(
      <RoomWorkspace
        room={room5}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    // Restores directly into Stage 2 with Implementation D and Enforced regex
    expect(
      screen.getByRole('button', { name: 'Deploy Patch & Unlock Door' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enforced' })).toBeInTheDocument();

    // Reveal solution, click Replay Challenge, verify puzzle resets cleanly to Stage 1 default
    fireEvent.click(screen.getByTestId('campaign-view-solution-btn'));
    fireEvent.click(
      screen.getByRole('button', { name: /Confirm & (View|Reveal) Solution/i })
    );
    const replayBtn = await screen.findByRole('button', { name: /Replay Challenge/i });
    fireEvent.click(replayBtn);

    expect(screen.getByRole('button', { name: 'Execute Sandbox Query' })).toBeInTheDocument();
    expect((screen.getByLabelText(/Login Form Input/i) as HTMLInputElement).value).toBe(
      "' AND '1'='1"
    );
    r5Second.unmount();

    // 4. Replay session save & restore on a previously completed Campaign room
    const completedRecord: RoomCompletionRecord = {
      roomId: 9,
      bestScore: 950,
      bestTimeSeconds: 45,
      hintsUsed: 0,
      attempts: 1,
      evaluatedAttempts: 1,
      outcome: 'solved',
      completedAt: '2026-12-16T10:00:00.000Z',
      verified: true,
    };
    const room9 = ROOMS[8];
    const r9Replay1 = render(
      <RoomWorkspace
        room={room9}
        existingCompletion={completedRecord}
        isRoomCompletedPreviously={true}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: 'Permitted' })); // -> Blocked
    fireEvent.click(screen.getByRole('button', { name: /IMDSv2/i }));
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Saved');
    r9Replay1.unmount();

    render(
      <RoomWorkspace
        room={room9}
        existingCompletion={completedRecord}
        isRoomCompletedPreviously={true}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    expect(screen.getByRole('button', { name: 'Blocked' })).toBeInTheDocument();
  });
});
