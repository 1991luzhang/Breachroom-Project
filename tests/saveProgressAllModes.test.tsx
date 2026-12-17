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

const SAMPLE_DYNAMIC_CHALLENGE: DynamicChallengePublic = {
  sessionId: 'dyn-sess-save-01',
  challengeId: '33333333-3333-4333-8333-333333333333',
  incidentId: 'INC-SAVE-303',
  title: 'Unauthorized OSPF Neighbor Injection on Core VLAN',
  domain: 'Routing & Switching Security',
  difficulty: 'Medium',
  severity: 'High',
  briefing: 'Core distribution router established an unexpected OSPF adjacency on VLAN 40.',
  objective: 'Identify the rogue router ID, affected interface, and passive-interface / MD5 remediation.',
  evidence: [
    {
      id: 'ev-ospf-1',
      label: 'OSPF Neighbor Table & Syslog',
      category: 'Logs',
      content:
        '%OSPF-5-ADJCHG: Process 10, Nbr 10.40.0.99 on Vlan40 from LOADING to FULL\ninterface Vlan40\n ip ospf authentication null',
    },
  ],
  hintsTotal: 3,
  hintsRevealed: 0,
  revealedHints: [],
  hintPenaltyPerHint: 75,
  expiresAt: new Date(Date.now() + 3600_000).toISOString(),
  maxScore: 1250,
  attemptsUsed: 0,
  maxAttempts: 3,
  attemptsRemaining: 3,
  savedToLibrary: true,
};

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

    const field1Input = document.getElementById(`academy-field-${firstField.id}`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement;
    const savedValue1 =
      firstField.type === 'single_select' && firstField.options?.length
        ? firstField.options[0].id
        : 'Saved TACACS+ local fallback observation';
    fireEvent.change(field1Input, { target: { value: savedValue1 } });

    let savedValue2 = '';
    if (secondField) {
      const field2Input = document.getElementById(`academy-field-${secondField.id}`) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement;
      savedValue2 =
        secondField.type === 'single_select' && secondField.options?.length
          ? secondField.options[0].id
          : '10.10.5.20';
      fireEvent.change(field2Input, { target: { value: savedValue2 } });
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

    // Re-enter the same Academy question and verify saved inputs & notes load automatically
    const secondMount = render(<AcademyTestHarness />);

    await screen.findByText(ACADEMY_DEF.title);
    const restoredField1 = document.getElementById(`academy-field-${firstField.id}`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement;
    expect(restoredField1.value).toBe(savedValue1);

    if (secondField) {
      const restoredField2 = document.getElementById(`academy-field-${secondField.id}`) as
        | HTMLInputElement
        | HTMLTextAreaElement
        | HTMLSelectElement;
      expect(restoredField2.value).toBe(savedValue2);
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

    const clearedField1 = document.getElementById(`academy-field-${firstField.id}`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement;
    expect(clearedField1.value).toBe('');

    const replaySavedVal =
      firstField.type === 'single_select' && firstField.options && firstField.options.length > 1
        ? firstField.options[1].id
        : 'Mid-replay saved answer';
    fireEvent.change(clearedField1, { target: { value: replaySavedVal } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });

    secondMount.unmount();

    render(<AcademyTestHarness />);

    await screen.findByText(ACADEMY_DEF.title);
    expect(screen.getByTestId('workspace-save-progress-btn')).toBeInTheDocument();
    const restoredReplayField1 = document.getElementById(`academy-field-${firstField.id}`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement;
    expect(restoredReplayField1.value).toBe(replaySavedVal);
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

    const rootCauseInput = document.getElementById('structured-rootCause') as HTMLTextAreaElement;
    const evidenceInput = document.getElementById(
      'structured-supportingEvidence'
    ) as HTMLTextAreaElement;
    const remediationInput = document.getElementById(
      'structured-remediation'
    ) as HTMLTextAreaElement;

    fireEvent.change(rootCauseInput, {
      target: { value: 'Rogue OSPF adjacency on unauthenticated VLAN 40' },
    });
    fireEvent.change(evidenceInput, {
      target: { value: 'Nbr 10.40.0.99 transitioned to FULL with ip ospf authentication null' },
    });
    fireEvent.change(remediationInput, {
      target: { value: 'Configure passive-interface default and OSPF cryptographic authentication' },
    });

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
      (document.getElementById('structured-rootCause') as HTMLTextAreaElement).value
    ).toBe('Rogue OSPF adjacency on unauthenticated VLAN 40');
    expect(
      (document.getElementById('structured-supportingEvidence') as HTMLTextAreaElement).value
    ).toBe('Nbr 10.40.0.99 transitioned to FULL with ip ospf authentication null');
    expect(
      (document.getElementById('structured-remediation') as HTMLTextAreaElement).value
    ).toBe('Configure passive-interface default and OSPF cryptographic authentication');
    expect(
      (document.getElementById('investigation-notebook-input') as HTMLTextAreaElement).value
    ).toBe('Correlate MAC of 10.40.0.99 on access switch CAM table');
  });

  it('places Save Progress immediately before the primary Submit button across all 10 Campaign rooms (including both Stage 1 & Stage 2 of Room 05)', () => {
    for (const room of ROOMS) {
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
    // 1. Room 01: verdicts + extracted domain IOC + synchronous ref submission after restore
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

    // 2. Room 03: reordered firewall rules + toggled actions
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
