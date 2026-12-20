// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';
import type { AcademyChallengePublic, AcademyChallengeSummary } from '../shared/academy';
import { buildGuestSamplePublicChallenge } from '../shared/guestSamplePublic';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { AcademyHubView } from '../src/components/AcademyHubView';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { RoomWorkspace } from '../src/components/RoomWorkspace';
import { ROOMS } from '../src/data/levels';
import type { DynamicChallengePublic } from '../src/types/game';
import {
  loadLocalAcademyProgressMap,
  saveLocalAcademyProgressMap,
} from '../src/utils/academyStorage';
import {
  loadLocalDynamicDraft,
  saveGuestChallengeToLocalLibrary,
  saveLocalDynamicDraftWithStatus,
} from '../src/utils/guestChallengeLibrary';
import {
  createEmptyProgress,
  loadCampaignRoomDraft,
  saveCampaignRoomDraftWithStatus,
  saveProgress,
} from '../src/utils/storage';
import { SAVE_STATUS_LABELS, resolveSaveProgressState } from '../src/utils/saveStatus';
import { createCampaignFetchHandler } from './helpers/campaignApiMock';

const authMock = vi.hoisted(() => ({
  user: null as null | {
    uid: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
  },
  getFreshToken: async () => (authMock.user ? `mock-token-${authMock.user.uid}` : null),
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
  saveAcademyProgressToFirestore: vi.fn(
    async (_user: unknown, progress: unknown) => progress as unknown
  ),
}));

vi.mock('../src/utils/academySync', () => ({
  loadAllAcademyProgressFromFirestore: academySyncSpies.loadAllAcademyProgressFromFirestore,
  saveAcademyProgressToFirestore: academySyncSpies.saveAcademyProgressToFirestore,
}));

const firestoreSyncSpies = vi.hoisted(() => ({
  updateSavedChallengeDraftInFirestore: vi.fn(async () => ({ ok: true, status: 'written', draftRevision: 1 } as unknown)),
  saveChallengeToFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
  loadAllSavedChallengesWithTombstonesFromFirestore: vi.fn(async () => ({
    summaries: [] as unknown[],
    deletedIds: [] as string[],
    rawDocsById: {} as Record<string, unknown>,
    encounterHistory: [] as unknown[],
    purgedLegacyIds: [] as string[],
  })),
  loadEncounterHistoryFromFirestore: vi.fn(async () => []),
  getSavedChallengeHydrationFromFirestore: vi.fn(async () => null),
  extractSavedChallengeHydration: vi.fn(() => null),
  filterAndPaginateSavedSummaries: vi.fn((items: unknown[]) => ({
    items,
    totalCount: items.length,
    page: 1,
    totalPages: 1,
  })),
  backfillSavedChallengeSealsInFirestore: vi.fn(async () => undefined),
  buildSignatureFromPublicChallenge: vi.fn(() => null),
  deleteSavedChallengeFromFirestore: vi.fn(async () => undefined),
  deleteTutorThreadFromFirestore: vi.fn(async () => undefined),
  recordSavedChallengeReplayInFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
  toggleSavedChallengeFavoriteInFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
  updateSavedChallengeHintsInFirestore: vi.fn(async () => ({ ok: true, status: 'written' })),
}));

vi.mock('../src/utils/firestoreSync', () => firestoreSyncSpies);

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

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

function makeSavedDynamicChallenge(id = 'dyn-saved-01'): DynamicChallengePublic {
  return {
    ...buildGuestSamplePublicChallenge({ sessionId: `sess-${id}` }),
    challengeId: id,
    savedToLibrary: true,
  };
}

function makeQuotaExceededError() {
  const err = new Error('Storage quota exceeded');
  err.name = 'QuotaExceededError';
  return err;
}

function installDynamicFetchMock(options?: {
  savedChallenge?: DynamicChallengePublic;
  draftStatus?: number;
  draftDelayMs?: number;
  draftOk?: boolean;
}) {
  const savedChallenge = options?.savedChallenge ?? makeSavedDynamicChallenge();
  const id = savedChallenge.challengeId || 'dyn-saved-01';
  const topicLabel = 'Web Security';
  let draftCalls = 0;

  const handler = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method || 'GET').toUpperCase();

    if (url.includes('/api/account/entitlements')) {
      return new Response(
        JSON.stringify({
          authenticated: Boolean(authMock.user),
          tier: authMock.user ? 'free' : 'guest',
          status: 'none',
          dailyUsed: 0,
          dailyLimit: 5,
          monthlyUsed: 0,
          monthlyLimit: 30,
          allowedDifficulties: ['Easy', 'Medium', 'Hard'],
          currentPeriodEnd: null,
        }),
        { status: 200 }
      );
    }

    if (url.includes(`/api/dynamic-challenges/library/${id}/draft`) && method === 'PUT') {
      draftCalls += 1;
      if (options?.draftDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, options.draftDelayMs));
      }
      const status = options?.draftStatus ?? 200;
      if (status >= 400) {
        return new Response(JSON.stringify({ error: 'Server draft save failed' }), { status });
      }
      return new Response(JSON.stringify({ ok: options?.draftOk !== false }), { status: 200 });
    }

    if (url.includes(`/api/dynamic-challenges/library/${id}/resume`) && method === 'POST') {
      return new Response(
        JSON.stringify({
          entry: {
            challengeId: id,
            title: savedChallenge.title,
            category: topicLabel,
            difficulty: savedChallenge.difficulty,
            topic: topicLabel,
            favorite: false,
            replayCount: 0,
            hintsUsed: 0,
            completed: false,
            savedAt: '2026-12-19T12:00:00.000Z',
            lastPlayedAt: '2026-12-19T12:00:00.000Z',
            answerFormat: 'selection',
          },
          challenge: savedChallenge,
          draftState: null,
          evaluation: null,
          revealedHints: [],
          hintsTotal: savedChallenge.hintsTotal ?? 3,
          solutionRevealed: false,
        }),
        { status: 200 }
      );
    }

    if (url.includes('/api/dynamic-challenges/library') && method === 'GET') {
      const savedSummary = {
        challengeId: id,
        title: savedChallenge.title,
        category: topicLabel,
        difficulty: savedChallenge.difficulty,
        topic: topicLabel,
        status: 'in_progress',
        bestScore: 0,
        bestScorePercent: 0,
        favorite: false,
        replayCount: 0,
        hintsUsed: 0,
        completed: false,
        hasDraft: false,
        hasInProgressReplayDraft: false,
        savedAt: '2026-12-19T12:00:00.000Z',
        lastPlayedAt: '2026-12-19T12:00:00.000Z',
        answerFormat: 'selection',
      };
      firestoreSyncSpies.loadAllSavedChallengesWithTombstonesFromFirestore.mockResolvedValue({
        summaries: [savedSummary],
        deletedIds: [],
        rawDocsById: {},
        encounterHistory: [],
        purgedLegacyIds: [],
      });

      return new Response(
        JSON.stringify({
          items: [savedSummary],
          totalCount: 1,
          page: 1,
          totalPages: 1,
        }),
        { status: 200 }
      );
    }

    if (url.includes('/api/dynamic-challenges/guest-sample/session')) {
      return new Response(
        JSON.stringify({
          challenge: buildGuestSamplePublicChallenge({ sessionId: 'dyn-sess-sample-verify-01' }),
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({}), { status: 200 });
  });

  vi.stubGlobal('fetch', handler);
  return { handler, getDraftCalls: () => draftCalls, challenge: savedChallenge, challengeId: id };
}

function getNotesTextarea(): HTMLTextAreaElement {
  return screen.getByLabelText(/^Notes\b/i) as HTMLTextAreaElement;
}

describe('Save Progress Verification & Failure Recovery Across All 3 Modes', () => {
  beforeEach(() => {
    window.localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
    authMock.user = null;
    academySyncSpies.loadAllAcademyProgressFromFirestore.mockReset().mockResolvedValue({});
    academySyncSpies.saveAcademyProgressToFirestore
      .mockReset()
      .mockImplementation(async (_user: unknown, progress: unknown) => progress);
    firestoreSyncSpies.updateSavedChallengeDraftInFirestore
      .mockReset()
      .mockResolvedValue({ ok: true, status: 'written', draftRevision: 1 });
    firestoreSyncSpies.loadAllSavedChallengesWithTombstonesFromFirestore
      .mockReset()
      .mockResolvedValue({
        summaries: [],
        deletedIds: [],
        rawDocsById: {},
        encounterHistory: [],
        purgedLegacyIds: [],
      });
    firestoreSyncSpies.loadEncounterHistoryFromFirestore.mockReset().mockResolvedValue([]);
    firestoreSyncSpies.getSavedChallengeHydrationFromFirestore.mockReset().mockResolvedValue(null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('resolveSaveProgressState maps every persistence outcome to the exact required status label', () => {
    expect(SAVE_STATUS_LABELS.saving).toBe('Saving…');
    expect(SAVE_STATUS_LABELS.saved).toBe('Saved');
    expect(SAVE_STATUS_LABELS.saved_local_pending_cloud).toBe(
      'Saved locally — cloud sync pending'
    );
    expect(SAVE_STATUS_LABELS.failed).toBe('Save failed — retry');

    expect(
      resolveSaveProgressState({ requiresCloud: true, localOk: true, cloudOk: true })
    ).toBe('saved');
    expect(
      resolveSaveProgressState({ requiresCloud: true, localOk: false, cloudOk: true })
    ).toBe('saved');
    expect(
      resolveSaveProgressState({ requiresCloud: true, localOk: true, cloudOk: false })
    ).toBe('saved_local_pending_cloud');
    expect(
      resolveSaveProgressState({ requiresCloud: true, localOk: false, cloudOk: false })
    ).toBe('failed');
    expect(
      resolveSaveProgressState({ requiresCloud: false, localOk: true, cloudOk: false })
    ).toBe('saved');
    expect(
      resolveSaveProgressState({ requiresCloud: false, localOk: false, cloudOk: false })
    ).toBe('failed');
  });

  it('storage helpers report failures honestly and reject stale timestamp overwrites', () => {
    const newer = saveLocalDynamicDraftWithStatus('uid-a', 'chal-1', {
      answer: '',
      answerFormat: 'selection',
      selectedAnswers: { q1: 'opt-newer' },
      notes: 'newer note',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      completed: false,
      updatedAt: '2026-12-19T12:05:00.000Z',
    });
    expect(newer.ok).toBe(true);

    const older = saveLocalDynamicDraftWithStatus('uid-a', 'chal-1', {
      answer: '',
      answerFormat: 'selection',
      selectedAnswers: { q1: 'opt-older' },
      notes: 'older note',
      bookmarkedEvidenceIds: [],
      markedLines: {},
      completed: false,
      updatedAt: '2026-12-19T12:01:00.000Z',
    });
    expect(older.stale).toBe(true);
    expect(loadLocalDynamicDraft('uid-a', 'chal-1')?.draft.notes).toBe('newer note');

    const newerCampaign = saveCampaignRoomDraftWithStatus(
      1,
      {
        puzzleState: { step: 2 },
        notes: 'campaign newer',
        isReplay: false,
        updatedAt: '2026-12-19T12:05:00.000Z',
      },
      'uid-a'
    );
    expect(newerCampaign.ok).toBe(true);
    const olderCampaign = saveCampaignRoomDraftWithStatus(
      1,
      {
        puzzleState: { step: 1 },
        notes: 'campaign older',
        isReplay: false,
        updatedAt: '2026-12-19T12:01:00.000Z',
      },
      'uid-a'
    );
    expect(olderCampaign.stale).toBe(true);
    expect(loadCampaignRoomDraft(1, 'uid-a')?.notes).toBe('campaign newer');

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw makeQuotaExceededError();
    });
    expect(
      saveLocalDynamicDraftWithStatus('uid-a', 'chal-2', {
        answer: '',
        answerFormat: 'selection',
        selectedAnswers: {},
        notes: 'should fail',
        bookmarkedEvidenceIds: [],
        markedLines: {},
        completed: false,
        updatedAt: '2026-12-19T12:10:00.000Z',
      }).ok
    ).toBe(false);
    expect(
      saveCampaignRoomDraftWithStatus(
        2,
        {
          puzzleState: {},
          notes: 'should fail',
          isReplay: false,
          updatedAt: '2026-12-19T12:10:00.000Z',
        },
        'uid-a'
      ).ok
    ).toBe(false);
    expect(saveLocalAcademyProgressMap({}, 'uid-a')).toBe(false);
    expect(saveProgress(createEmptyProgress('uid-a'), 'uid-a')).toBe(false);
  });

  it('Dynamic Challenge: reports Saved locally — cloud sync pending on Firestore permission-denied even when backend returns 200, then recovers on retry', async () => {
    authMock.user = {
      uid: 'dyn-perm-user',
      email: 'perm@breachroom.test',
      displayName: 'PermOp',
      emailVerified: true,
    };
    const { challenge, challengeId } = installDynamicFetchMock({ draftStatus: 200 });
    const permErr = Object.assign(new Error('Missing or insufficient permissions'), {
      code: 'permission-denied',
    });
    firestoreSyncSpies.updateSavedChallengeDraftInFirestore.mockRejectedValueOnce(permErr);

    render(<DynamicChallengeWorkspace onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await screen.findByText(challenge.title);

    const notes = getNotesTextarea();
    fireEvent.change(notes, { target: { value: 'Preserved IOC note' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved_local_pending_cloud
      );
    });
    expect(screen.getByTestId('notebook-sync-status')).toHaveTextContent(
      SAVE_STATUS_LABELS.saved_local_pending_cloud
    );
    expect(notes.value).toBe('Preserved IOC note');
    expect(loadLocalDynamicDraft('dyn-perm-user', challengeId)?.draft.notes).toBe(
      'Preserved IOC note'
    );

    firestoreSyncSpies.updateSavedChallengeDraftInFirestore.mockResolvedValueOnce({
      ok: true,
      status: 'written',
      draftRevision: 2,
    });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });
    expect(notes.value).toBe('Preserved IOC note');
  });

  it('Dynamic Challenge: reports Save failed — retry when localStorage, Firestore, and backend all fail simultaneously and preserves in-memory draft', async () => {
    authMock.user = {
      uid: 'dyn-allfail-user',
      email: 'allfail@breachroom.test',
      displayName: 'AllFailOp',
      emailVerified: true,
    };
    const { challenge } = installDynamicFetchMock({ draftStatus: 500 });
    firestoreSyncSpies.updateSavedChallengeDraftInFirestore.mockRejectedValue(
      new Error('Firestore unavailable')
    );

    render(<DynamicChallengeWorkspace onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await screen.findByText(challenge.title);

    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw makeQuotaExceededError();
    });

    const notes = getNotesTextarea();
    fireEvent.change(notes, { target: { value: 'Must not be lost' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(screen.getByTestId('notebook-sync-status')).toHaveTextContent(
      SAVE_STATUS_LABELS.failed
    );
    expect(notes.value).toBe('Must not be lost');
  });

  it('Dynamic Challenge guest: reports Save failed — retry when localStorage quota is exceeded and recovers to Saved', async () => {
    installDynamicFetchMock();
    const sample = buildGuestSamplePublicChallenge({ sessionId: 'dyn-sess-sample-verify-01' });
    saveGuestChallengeToLocalLibrary(sample);

    render(<DynamicChallengeWorkspace onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await screen.findByText(sample.title);

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw makeQuotaExceededError();
    });

    const notes = getNotesTextarea();
    fireEvent.change(notes, { target: { value: 'Guest draft kept in memory' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(notes.value).toBe('Guest draft kept in memory');

    setItemSpy.mockRestore();
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });
  });

  it('Campaign: reports Saved locally — cloud sync pending on backend HTTP 500, Save failed — retry when localStorage also fails, and recovers on retry', async () => {
    authMock.user = {
      uid: 'camp-fail-user',
      email: 'camp@breachroom.test',
      displayName: 'CampOp',
      emailVerified: true,
    };
    const baseMock = createCampaignFetchHandler();
    let draftHttpStatus = 500;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/draft') && (init?.method || 'GET').toUpperCase() === 'PUT') {
          return new Response(JSON.stringify({ error: 'Internal Server Error' }), {
            status: draftHttpStatus,
          });
        }
        const handled = await baseMock.handle(input, init);
        return handled ?? new Response(JSON.stringify({}), { status: 200 });
      })
    );

    render(
      <RoomWorkspace
        room={ROOMS[2]}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    const notes = getNotesTextarea();
    fireEvent.change(notes, { target: { value: 'Firewall rule note' } });
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved_local_pending_cloud
      );
    });
    expect(loadCampaignRoomDraft(3, 'camp-fail-user')?.notes).toBe('Firewall rule note');

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw makeQuotaExceededError();
    });
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(notes.value).toBe('Firewall rule note');

    setItemSpy.mockRestore();
    draftHttpStatus = 200;
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent('Saved');
    });
  });

  it('Campaign: ignores delayed save response from previous account after account switch', async () => {
    authMock.user = {
      uid: 'account-a',
      email: 'a@breachroom.test',
      displayName: 'Alpha',
      emailVerified: true,
    };
    let resolveDelayedSave!: (res: Response) => void;
    const baseMock = createCampaignFetchHandler();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/draft') && (init?.method || 'GET').toUpperCase() === 'PUT') {
          return await new Promise<Response>((resolve) => {
            resolveDelayedSave = resolve;
          });
        }
        const handled = await baseMock.handle(input, init);
        return handled ?? new Response(JSON.stringify({}), { status: 200 });
      })
    );

    const { rerender } = render(
      <RoomWorkspace
        room={ROOMS[2]}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    fireEvent.change(getNotesTextarea(), { target: { value: 'Alpha secret note' } });
    fireEvent.click(screen.getByTestId('campaign-save-progress-btn'));
    expect(screen.getByTestId('campaign-save-progress-btn')).toHaveTextContent(
      SAVE_STATUS_LABELS.saving
    );
    await waitFor(() => {
      expect(typeof resolveDelayedSave).toBe('function');
    });

    authMock.user = {
      uid: 'account-b',
      email: 'b@breachroom.test',
      displayName: 'Bravo',
      emailVerified: true,
    };
    rerender(
      <RoomWorkspace
        room={ROOMS[2]}
        onBack={vi.fn()}
        onReadIntel={vi.fn()}
        onCompleteRoom={() => []}
        onGoNextRoom={vi.fn()}
        onOpenLeaderboard={vi.fn()}
      />
    );

    await act(async () => {
      resolveDelayedSave(new Response(JSON.stringify({ ok: true }), { status: 200 }));
      await Promise.resolve();
    });

    expect(screen.getByTestId('campaign-save-progress-btn')).not.toHaveTextContent('Saved');
    expect(loadCampaignRoomDraft(3, 'account-b')).toBeNull();
  });

  it('Training Academy: reports Saved locally — cloud sync pending on Firestore failure, Save failed — retry when both fail, and recovers on retry', async () => {
    authMock.user = {
      uid: 'acad-fail-user',
      email: 'acad@breachroom.test',
      displayName: 'AcadOp',
      emailVerified: true,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/academy/challenges/aaa-01')) {
          return new Response(JSON.stringify(ACADEMY_CHALLENGE_PUBLIC), { status: 200 });
        }
        return new Response(JSON.stringify(FULL_CATALOG), { status: 200 });
      })
    );

    academySyncSpies.saveAcademyProgressToFirestore.mockResolvedValue(null);

    const { unmount } = render(<AcademyHubView onBackHome={vi.fn()} onRequestSignIn={vi.fn()} />);
    const investigateBtns = await screen.findAllByRole('button', { name: /^Investigate$/i });
    fireEvent.click(investigateBtns[0]);
    await screen.findByText(ACADEMY_DEF.title);

    const notes = getNotesTextarea();
    fireEvent.change(notes, { target: { value: 'Academy persistence note' } });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.saved_local_pending_cloud
      );
    });
    expect(loadLocalAcademyProgressMap('acad-fail-user')['aaa-01']?.draft.notes).toBe(
      'Academy persistence note'
    );

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw makeQuotaExceededError();
    });
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent(
        SAVE_STATUS_LABELS.failed
      );
    });
    expect(notes.value).toBe('Academy persistence note');

    setItemSpy.mockRestore();
    academySyncSpies.saveAcademyProgressToFirestore.mockImplementation(
      async (_user: unknown, progress: unknown) => progress
    );
    fireEvent.click(screen.getByTestId('workspace-save-progress-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('workspace-save-progress-btn')).toHaveTextContent('Saved');
    });

    unmount();

    render(
      <AcademyChallengeWorkspace
        challengeSummary={ACADEMY_SUMMARY}
        progress={loadLocalAcademyProgressMap('acad-fail-user')['aaa-01']}
        nextChallengeSummary={null}
        cloudSyncStatus="synced"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={(updated) => {
          const prev = loadLocalAcademyProgressMap('acad-fail-user');
          const ok = saveLocalAcademyProgressMap(
            { ...prev, [updated.challengeId]: updated },
            'acad-fail-user'
          );
          return { localOk: ok, cloudOk: true };
        }}
        onBackToHub={vi.fn()}
        onBackHome={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    );
    await screen.findByText(ACADEMY_DEF.title);
    expect(getNotesTextarea().value).toBe('Academy persistence note');
  });
});
