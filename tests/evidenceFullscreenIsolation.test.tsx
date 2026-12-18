// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildAcademyCatalogResponse, getAcademyChallengeById } from '../server/academy';
import type { AcademyChallengeProgress, AcademyChallengePublic } from '../shared/academy';
import { AcademyChallengeWorkspace } from '../src/components/AcademyChallengeWorkspace';
import { DynamicChallengeWorkspace } from '../src/components/DynamicChallengeWorkspace';
import { EvidenceExplorer } from '../src/components/EvidenceExplorer';
import { FloatingWorkspaceActions } from '../src/components/workspace/FloatingWorkspaceActions';
import { AiAssistantProvider } from '../src/contexts/AiAssistantContext';
import type { DynamicEvidenceItem } from '../src/types/game';

const authState = {
  user: {
    uid: 'uid-fs-test',
    email: 'analyst@example.com',
    displayName: 'SOC Analyst',
    emailVerified: true,
  } as null | { uid: string; email: string; displayName: string; emailVerified: boolean },
  getFreshToken: async () => (authState.user ? 'mock-id-token' : null),
};

vi.mock('../src/contexts/AuthContext', () => ({
  useAuth: () => authState,
}));

vi.mock('../src/utils/sound', () => ({
  soundFX: {
    click: vi.fn(),
    hint: vi.fn(),
    unlock: vi.fn(),
    error: vi.fn(),
  },
}));

const FULL_CATALOG = buildAcademyCatalogResponse();

function makeAcademyFixture(challengeId: string) {
  const def = getAcademyChallengeById(challengeId);
  if (!def) throw new Error(`Missing Academy fixture: ${challengeId}`);
  const summary = FULL_CATALOG.challenges.find((c) => c.challengeId === challengeId);
  if (!summary) throw new Error(`Missing Academy summary: ${challengeId}`);
  const pub: AcademyChallengePublic = {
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
  };
  return { def, summary, pub };
}

const AAA_FIXTURE = makeAcademyFixture('aaa-01');
const NDH_FIXTURE = makeAcademyFixture('ndh-01');

const UNFINISHED_DYNAMIC_SUMMARY = {
  challengeId: '11111111-1111-4111-8111-111111111111',
  incidentId: 'INC-DYN-FS-1',
  title: 'BGP Prefix Hijack on Core Transit Edge',
  domain: 'BGP & Routing Security',
  difficulty: 'Medium' as const,
  severity: 'High' as const,
  environment: 'ISP Core Edge',
  maxScore: 1500,
  source: 'live_generated' as const,
  version: 1,
  generatedAt: '2026-12-15T10:00:00.000Z',
  status: 'unfinished' as const,
  solved: false,
  gaveUp: false,
  solutionUnlocked: false,
  bestScore: 0,
  bestScorePercent: 30,
  attemptsCount: 1,
  maxAttempts: 3,
  replayCount: 0,
  hintsRevealed: 0,
  favorite: false,
  lastPlayedAt: '2026-12-16T08:00:00.000Z',
  completedAt: null,
  hasDraft: true,
};

const COMPLETED_DYNAMIC_SUMMARY = {
  challengeId: '22222222-2222-4222-8222-222222222222',
  incidentId: 'INC-DYN-FS-2',
  title: 'TACACS+ Fallback Misconfiguration',
  domain: 'AAA, TACACS+ and RADIUS',
  difficulty: 'Easy' as const,
  severity: 'High' as const,
  environment: 'Campus Core Switch',
  maxScore: 1000,
  source: 'live_generated' as const,
  version: 1,
  generatedAt: '2026-12-14T09:00:00.000Z',
  status: 'completed' as const,
  solved: true,
  gaveUp: false,
  solutionUnlocked: true,
  bestScore: 950,
  bestScorePercent: 95,
  attemptsCount: 1,
  maxAttempts: 3,
  replayCount: 0,
  hintsRevealed: 0,
  favorite: true,
  lastPlayedAt: '2026-12-15T09:00:00.000Z',
  completedAt: '2026-12-15T09:00:00.000Z',
  hasDraft: false,
};

function setViewportWidth(width: number) {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    writable: true,
    value: width,
  });
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn().mockImplementation((query: string) => {
      const maxMatch = query.match(/\(max-width:\s*(\d+)px\)/);
      const minMatch = query.match(/\(min-width:\s*(\d+)px\)/);
      let matches = false;
      if (maxMatch) matches = width <= Number(maxMatch[1]);
      else if (minMatch) matches = width >= Number(minMatch[1]);
      return {
        matches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
    }),
  });
}

function StatefulAcademyHarness({ fixture }: { fixture: ReturnType<typeof makeAcademyFixture> }) {
  const [progress, setProgress] = useState<AcademyChallengeProgress | undefined>(undefined);
  return (
    <AiAssistantProvider>
      <AcademyChallengeWorkspace
        challengeSummary={fixture.summary}
        progress={progress}
        nextChallengeSummary={null}
        muted={true}
        onToggleMute={vi.fn()}
        cloudSyncStatus="synced"
        cloudSyncError={null}
        onRetryCloudSync={vi.fn()}
        onUpdateProgress={(nextProgress) => setProgress(nextProgress)}
        onBackToHub={vi.fn()}
        onOpenChallenge={vi.fn()}
        onRequestSignIn={vi.fn()}
      />
    </AiAssistantProvider>
  );
}

describe('Fullscreen Evidence Viewer Isolation & Regression Suite', () => {
  const originalInnerWidth = window.innerWidth;
  const originalMatchMedia = window.matchMedia;
  const originalScrollTo = window.scrollTo;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
    delete document.documentElement.dataset.evidenceFullscreen;
    Element.prototype.scrollIntoView = vi.fn();
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
    setViewportWidth(1280);
  });

  afterEach(() => {
    cleanup();
    document.documentElement.classList.remove('dark');
    document.documentElement.style.overflow = '';
    document.body.style.overflow = '';
    document.body.style.paddingRight = '';
    delete document.documentElement.dataset.evidenceFullscreen;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      writable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
    window.scrollTo = originalScrollTo;
    vi.restoreAllMocks();
  });

  it('isolates fullscreen via body portal, hides floating controls, locks/restores page scroll, and preserves all state across repeated toggles, artifact switching, submit, view solution, and replay in Training Academy (AAA)', async () => {
    const fixture = AAA_FIXTURE;

    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes(`/api/academy/challenges/${fixture.pub.challengeId}/hints`) && method === 'POST') {
        return new Response(
          JSON.stringify({
            challengeId: fixture.pub.challengeId,
            hintIndex: 0,
            hintText: fixture.def.hints[0],
            hintsTotal: fixture.def.hints.length,
          }),
          { status: 200 }
        );
      }

      if (url.includes(`/api/academy/challenges/${fixture.pub.challengeId}/submit`) && method === 'POST') {
        return new Response(
          JSON.stringify({
            challengeId: fixture.pub.challengeId,
            correct: false,
            scorePercent: 50,
            passingScorePercent: 80,
            feedbackSummary: 'Partial findings confirmed from AAA logs.',
            fieldResults: fixture.pub.investigationFields.map((f) => ({
              fieldId: f.id,
              correct: false,
              scorePercent: 50,
              feedback: 'Review the AAA fallback configuration.',
            })),
            whatYouGotRight: ['Identified the suspicious login event.'],
            whatYouMissed: ['Specify the exact AAA fallback remediation.'],
            recommendedNextSteps: ['Re-check the running config in fullscreen.'],
            solutionBreakdown: null,
            evaluatedAt: new Date().toISOString(),
          }),
          { status: 200 }
        );
      }

      if (url.includes(`/api/academy/challenges/${fixture.pub.challengeId}/reveal-solution`) && method === 'POST') {
        return new Response(
          JSON.stringify({
            challengeId: fixture.pub.challengeId,
            solutionBreakdown: fixture.def.solution,
            revealedAt: new Date().toISOString(),
          }),
          { status: 200 }
        );
      }

      if (url.includes(`/api/academy/challenges/${fixture.pub.challengeId}`)) {
        return new Response(JSON.stringify(fixture.pub), { status: 200 });
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const { container } = render(<StatefulAcademyHarness fixture={fixture} />);

    // Wait for Academy AAA challenge to render
    await screen.findByTestId('workspace-left-scroll-pane');

    // Fill an investigation answer (select or input)
    const firstField = fixture.pub.investigationFields[0];
    const firstFieldInput = document.getElementById(`academy-field-${firstField.id}`) as
      | HTMLInputElement
      | HTMLTextAreaElement
      | HTMLSelectElement
      | null;
    if (firstFieldInput) {
      if (firstFieldInput.tagName === 'SELECT') {
        const optionValue = (firstFieldInput as HTMLSelectElement).options[1]?.value ?? '';
        fireEvent.change(firstFieldInput, { target: { value: optionValue } });
      } else {
        fireEvent.change(firstFieldInput, { target: { value: 'TACACS+ fallback none' } });
      }
    } else {
      // Radio / checkbox field
      const firstChoice = screen.getAllByRole('radio')[0] ?? screen.getAllByRole('checkbox')[0];
      if (firstChoice) fireEvent.click(firstChoice);
    }

    // Enter notes in Investigation Notebook (always mounted in right pane)
    const notesTextarea = await screen.findByLabelText(/Notes \(Investigation Notebook\)/i);
    fireEvent.change(notesTextarea, { target: { value: 'AAA fallback none observed on vty0' } });

    // Reveal a hint via the floating Hint control
    const floatingDockBefore = document.querySelector('[data-floating-workspace-actions="true"]');
    expect(floatingDockBefore).toBeInTheDocument();
    fireEvent.click(document.querySelector('[data-hint-floating="true"]') as HTMLElement);
    fireEvent.click(await screen.findByRole('button', { name: /Reveal Next Hint/i }));
    await waitFor(() => {
      expect(screen.getByTestId('hint-usage-counter')).toHaveTextContent(`(1/${fixture.pub.hintsTotal})`);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Close hints panel' }));

    // Enter search term, mark line 1, and scroll the evidence surface
    const searchInput = screen.getByLabelText('Search evidence lines');
    fireEvent.change(searchInput, { target: { value: 'tacacs' } });
    const firstMarkBtn = screen.getAllByRole('button', { name: /Mark line \d+ suspicious/i })[0];
    fireEvent.click(firstMarkBtn);

    const scrollSurfaceBefore = document.querySelector('[data-evidence-scroll-surface="true"]') as HTMLElement;
    scrollSurfaceBefore.scrollTop = 145;
    scrollSurfaceBefore.scrollLeft = 36;
    fireEvent.scroll(scrollSurfaceBefore);

    // Simulate user scrolled page before opening fullscreen
    Object.defineProperty(window, 'scrollY', { configurable: true, value: 260 });
    Object.defineProperty(window, 'scrollX', { configurable: true, value: 0 });

    // 1. Enter fullscreen
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));

    const dialog = screen.getByRole('dialog', { name: 'Evidence Explorer' });
    expect(dialog).toBeInTheDocument();
    // Root-cause guarantee: portaled directly to document.body, NOT inside sticky left pane!
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain('fixed');
    expect(dialog.className).toContain('inset-0');
    expect(dialog.className).toContain('br-fullscreen-viewport');
    expect(dialog.className).toContain('bg-white');
    expect(dialog.className).toContain('dark:bg-slate-950');

    // Placeholder remains in left column so layout doesn't collapse
    expect(container.querySelector('[data-evidence-fullscreen-placeholder="true"]')).toBeInTheDocument();

    // Background container is completely inert and hidden from assistive tech
    expect(container).toHaveAttribute('aria-hidden', 'true');
    expect((container as HTMLElement & { inert?: boolean }).inert).toBe(true);

    // Floating Hint & AI Assistant controls are hidden while fullscreen is active
    expect(document.querySelector('[data-floating-workspace-actions="true"]')).toBeNull();
    expect(document.documentElement.dataset.evidenceFullscreen).toBe('true');

    // Background scroll is locked
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');

    // Scroll position, search term, and marked line preserved inside fullscreen
    const scrollSurfaceFs = dialog.querySelector('[data-evidence-scroll-surface="true"]') as HTMLElement;
    expect(scrollSurfaceFs.scrollTop).toBe(145);
    expect(scrollSurfaceFs.scrollLeft).toBe(36);
    expect(within(dialog).getByLabelText('Search evidence lines')).toHaveValue('tacacs');
    expect(within(dialog).getAllByText(/1 marked/i).length).toBeGreaterThanOrEqual(1);

    // Pinned top-right Exit Fullscreen button is visible and Escape exits cleanly
    expect(within(dialog).getByRole('button', { name: 'Exit fullscreen view' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });

    expect(screen.queryByRole('dialog', { name: 'Evidence Explorer' })).not.toBeInTheDocument();
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(container).not.toHaveAttribute('aria-hidden');
    expect((container as HTMLElement & { inert?: boolean }).inert).toBe(false);
    expect(document.querySelector('[data-floating-workspace-actions="true"]')).toBeInTheDocument();
    expect(window.scrollTo).toHaveBeenCalledWith(
      expect.objectContaining({ left: 0, top: 260 })
    );

    // Verify evidence state, hints, notes, and answers preserved after exit
    expect(screen.getByLabelText('Search evidence lines')).toHaveValue('tacacs');
    const scrollSurfaceAfter = document.querySelector('[data-evidence-scroll-surface="true"]') as HTMLElement;
    expect(scrollSurfaceAfter.scrollTop).toBe(145);
    expect(scrollSurfaceAfter.scrollLeft).toBe(36);
    expect(screen.getByTestId('hint-usage-counter')).toHaveTextContent(`(1/${fixture.pub.hintsTotal})`);

    // 2. Re-enter fullscreen repeatedly, switch evidence artifact inside fullscreen, and exit via button
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    const dialog2 = screen.getByRole('dialog', { name: 'Evidence Explorer' });
    const tabs = within(dialog2).getAllByRole('tab');
    expect(tabs.length).toBeGreaterThan(1);
    fireEvent.click(tabs[1]);
    expect(tabs[1]).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(within(dialog2).getByRole('button', { name: 'Exit fullscreen view' }));

    expect(screen.queryByRole('dialog', { name: 'Evidence Explorer' })).not.toBeInTheDocument();
    // Newly selected artifact remains active after exit
    const inlineArtifactTabs = within(
      screen.getByRole('tablist', { name: 'Forensic artifacts' })
    ).getAllByRole('tab');
    expect(inlineArtifactTabs[1]).toHaveAttribute('aria-selected', 'true');

    // Verify notes survived both fullscreen cycles
    expect(screen.getByLabelText(/Notes \(Investigation Notebook\)/i)).toHaveValue(
      'AAA fallback none observed on vty0'
    );

    // 3. Submit answer, then enter & exit fullscreen after submitting
    fireEvent.click(screen.getByRole('button', { name: /^Submit Answer$/i }));
    await screen.findByText(/Partial findings confirmed from AAA logs/i);

    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(screen.getByRole('dialog', { name: 'Evidence Explorer' }).parentElement).toBe(document.body);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText(/Partial findings confirmed from AAA logs/i)).toBeInTheDocument();

    // 4. View solution, then enter & exit fullscreen in completed review mode
    fireEvent.click(screen.getByRole('button', { name: /^View Solution$/i }));
    fireEvent.click(await screen.findByRole('button', { name: /Confirm & View Solution/i }));
    await screen.findByRole('region', { name: /Solution & Analysis/i });

    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(screen.getByRole('dialog', { name: 'Evidence Explorer' }).parentElement).toBe(document.body);
    expect(document.querySelector('[data-floating-workspace-actions="true"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen view' }));
    expect(screen.getByRole('region', { name: /Solution & Analysis/i })).toBeInTheDocument();

    // 5. Enter Replay mode and verify fullscreen works identically
    fireEvent.click(screen.getByTestId('academy-replay-challenge-btn'));
    await screen.findByText(/Challenge Replay Active:/i);
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(screen.getByRole('dialog', { name: 'Evidence Explorer' }).parentElement).toBe(document.body);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(document.body.style.overflow).toBe('');
  });

  it('supports Network Device Hardening config section collapse preservation, dark theme opaque background, mobile collapsible sidebar, and unmount cleanup', () => {
    document.documentElement.classList.add('dark');
    setViewportWidth(375);

    const evidence: DynamicEvidenceItem[] = NDH_FIXTURE.pub.evidence;
    expect(evidence.length).toBeGreaterThan(1);

    function MobileDarkHarness() {
      const [activeId, setActiveId] = useState(evidence[0].id);
      const [marked, setMarked] = useState<Record<string, number[]>>({});
      const [bookmarked, setBookmarked] = useState<string[]>([]);
      return (
        <div>
          <EvidenceExplorer
            evidence={evidence}
            activeArtifactId={activeId}
            onSelectArtifact={setActiveId}
            bookmarkedIds={bookmarked}
            onToggleBookmark={(id) =>
              setBookmarked((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
            }
            markedLines={marked}
            onToggleMarkLine={(artifactId, lineNumber) =>
              setMarked((prev) => {
                const cur = prev[artifactId] ?? [];
                const next = cur.includes(lineNumber)
                  ? cur.filter((l) => l !== lineNumber)
                  : [...cur, lineNumber];
                return { ...prev, [artifactId]: next };
              })
            }
          />
          <FloatingWorkspaceActions
            askGemini={{
              open: false,
              onClick: vi.fn(),
            }}
          />
        </div>
      );
    }

    const { container, unmount } = render(<MobileDarkHarness />);

    // Collapse all config sections if the first artifact is a config (or switch to a config artifact)
    const configArtifact = evidence.find((e) => e.formatHint === 'config' || e.category.toLowerCase().includes('config'));
    expect(configArtifact).toBeDefined();

    // On mobile, floating dock is initially visible
    expect(document.querySelector('[data-floating-workspace-actions="true"]')).toBeInTheDocument();

    // Enter fullscreen on mobile (375px)
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    const dialog = screen.getByRole('dialog', { name: 'Evidence Explorer' });
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain('bg-white');
    expect(dialog.className).toContain('dark:bg-slate-950');
    expect(dialog.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(dialog.className).toContain('pb-[env(safe-area-inset-bottom)]');

    // Floating dock hidden on mobile fullscreen
    expect(document.querySelector('[data-floating-workspace-actions="true"]')).toBeNull();

    // Evidence sidebar defaults collapsed on mobile (<1024px)
    const toggleSidebarBtn = within(dialog).getByRole('button', { name: 'Show evidence list' });
    expect(toggleSidebarBtn).toHaveAttribute('aria-expanded', 'false');
    expect(dialog.querySelector('[data-fullscreen-evidence-sidebar="true"]')).toBeNull();

    // Expand sidebar, select config artifact -> sidebar auto-collapses on mobile
    fireEvent.click(toggleSidebarBtn);
    expect(dialog.querySelector('[data-fullscreen-evidence-sidebar="true"]')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('tab', { name: new RegExp(configArtifact!.label, 'i') }));
    expect(dialog.querySelector('[data-fullscreen-evidence-sidebar="true"]')).toBeNull();

    // Collapse all config sections inside fullscreen -> exit fullscreen -> verify collapsed state is preserved
    const collapseAllBtn = within(dialog).queryByRole('button', { name: 'Collapse All Sections' });
    if (collapseAllBtn) {
      fireEvent.click(collapseAllBtn);
      expect(within(dialog).getByRole('button', { name: 'Expand All Sections' })).toBeInTheDocument();
    }

    fireEvent.click(within(dialog).getByRole('button', { name: 'Exit fullscreen view' }));
    if (collapseAllBtn) {
      expect(screen.getByRole('button', { name: 'Expand All Sections' })).toBeInTheDocument();
    }

    // Enter fullscreen again and unmount (simulating route navigation away while fullscreen is open)
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(document.body.style.overflow).toBe('hidden');
    expect((container as HTMLElement & { inert?: boolean }).inert).toBe(true);

    unmount();

    // Cleanup must restore body/html scroll, inert, aria-hidden, and fullscreen attribute
    expect(document.body.style.overflow).toBe('');
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.documentElement.dataset.evidenceFullscreen).toBeUndefined();
    expect((container as HTMLElement & { inert?: boolean }).inert).toBe(false);
    expect(container).not.toHaveAttribute('aria-hidden');
  });

  it('isolates fullscreen cleanly in Dynamic Challenge active, completed review, and replay modes while preserving draft answers and notes', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = (init?.method ?? 'GET').toUpperCase();

      if (url.includes('/api/account/entitlements')) {
        return new Response(
          JSON.stringify({
            authenticated: true,
            tier: 'free',
            status: 'active',
            dailyUsed: 1,
            dailyLimit: 5,
            monthlyUsed: 2,
            monthlyLimit: 30,
            allowedDifficulties: ['Easy', 'Medium', 'Hard', 'Expert'],
            currentPeriodEnd: null,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/stats')) {
        return new Response(
          JSON.stringify({
            challengesAttempted: 2,
            challengesSolved: 1,
            totalPoints: 950,
            averageScorePercent: 63,
          }),
          { status: 200 }
        );
      }
      if (url.includes('/api/dynamic-challenges/library') && method === 'GET' && !url.includes('/review')) {
        return new Response(
          JSON.stringify({
            items: [UNFINISHED_DYNAMIC_SUMMARY, COMPLETED_DYNAMIC_SUMMARY],
            totalFiltered: 2,
            page: 1,
            pageSize: 12,
            totalPages: 1,
            summary: { total: 2, unfinished: 1, completed: 1, favorites: 1, limit: 100 },
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${UNFINISHED_DYNAMIC_SUMMARY.challengeId}/resume`) && method === 'POST') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'sess-dyn-fs-1',
              challengeId: UNFINISHED_DYNAMIC_SUMMARY.challengeId,
              incidentId: UNFINISHED_DYNAMIC_SUMMARY.incidentId,
              title: UNFINISHED_DYNAMIC_SUMMARY.title,
              domain: UNFINISHED_DYNAMIC_SUMMARY.domain,
              difficulty: UNFINISHED_DYNAMIC_SUMMARY.difficulty,
              severity: UNFINISHED_DYNAMIC_SUMMARY.severity,
              briefing: 'Transit router accepted unauthorized prefix announcement.',
              objective: 'Identify the missing RPKI / prefix-list filter.',
              evidence: [
                {
                  id: 'ev-1',
                  label: 'Edge BGP Config',
                  category: 'Config',
                  formatHint: 'config',
                  content: 'router bgp 65010\n neighbor 198.51.100.2 remote-as 65099',
                },
                {
                  id: 'ev-2',
                  label: 'BGP Route Syslog',
                  category: 'Syslog',
                  formatHint: 'syslog',
                  content: '2026-12-15T10:01:00Z EDGE-R1 %BGP-4-PREFIX_LIMIT: Unexpected prefix 203.0.113.0/24',
                },
              ],
              hintsTotal: 2,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 50,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              maxScore: 1500,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
            },
            draftState: {
              answer: 'Missing inbound BGP prefix-list on neighbor 198.51.100.2',
              answerFormat: 'structured',
              structuredAnswer: {
                rootCause: 'Missing inbound BGP prefix-list on neighbor 198.51.100.2',
                supportingEvidence: 'Edge BGP Config lacks prefix-list filter',
                impactAssessment: '',
                containment: '',
                remediation: '',
                verification: '',
              },
              notes: 'Check AS65099 route policy',
              bookmarkedEvidenceIds: [],
              markedLines: {},
            },
            latestEvaluation: null,
            lastSubmittedAnswer: null,
            attemptHistory: [],
            entry: UNFINISHED_DYNAMIC_SUMMARY,
          }),
          { status: 200 }
        );
      }
      if (url.includes(`/api/dynamic-challenges/library/${COMPLETED_DYNAMIC_SUMMARY.challengeId}/review`) && method === 'GET') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'review-sess-fs',
              challengeId: COMPLETED_DYNAMIC_SUMMARY.challengeId,
              incidentId: COMPLETED_DYNAMIC_SUMMARY.incidentId,
              title: COMPLETED_DYNAMIC_SUMMARY.title,
              domain: COMPLETED_DYNAMIC_SUMMARY.domain,
              difficulty: COMPLETED_DYNAMIC_SUMMARY.difficulty,
              severity: COMPLETED_DYNAMIC_SUMMARY.severity,
              briefing: 'AAA fallback allowed unauthenticated login.',
              objective: 'Fix AAA method list.',
              evidence: [
                {
                  id: 'ev-rev-1',
                  label: 'Switch AAA Config',
                  category: 'Config',
                  formatHint: 'config',
                  content: 'aaa authentication login default group tacacs+ none',
                },
              ],
              hintsTotal: 2,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 50,
              expiresAt: COMPLETED_DYNAMIC_SUMMARY.completedAt,
              maxScore: 1000,
              attemptsUsed: 1,
              maxAttempts: 3,
              attemptsRemaining: 2,
              savedToLibrary: true,
            },
            entry: COMPLETED_DYNAMIC_SUMMARY,
            draftState: null,
            latestEvaluation: {
              sessionId: 'review-sess-fs',
              resultStatus: 'correct',
              correct: true,
              scorePercent: 95,
              score: 950,
              pointsAwarded: 950,
              maxScore: 1000,
              hintsUsed: 0,
              hintPenalty: 0,
              feedback: 'Archived solution verified.',
              keyPointsCovered: ['Removed none fallback'],
              keyPointsMissed: [],
              completed: true,
              canRetry: false,
              alreadySubmitted: true,
            },
            lastSubmittedAnswer: 'Replace none with local.',
            attemptHistory: [],
            solutionBreakdown: {
              correctSolution: 'Use local fallback instead of none.',
              stepByStepExplanation: ['Check AAA config.'],
              keyEvidence: ['Switch AAA Config'],
              cybersecurityConcepts: ['AAA'],
              defensiveRecommendations: ['Remove none fallback.'],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes('/replay') && method === 'POST') {
        return new Response(
          JSON.stringify({
            challenge: {
              sessionId: 'replay-sess-fs',
              challengeId: COMPLETED_DYNAMIC_SUMMARY.challengeId,
              incidentId: COMPLETED_DYNAMIC_SUMMARY.incidentId,
              title: COMPLETED_DYNAMIC_SUMMARY.title,
              domain: COMPLETED_DYNAMIC_SUMMARY.domain,
              difficulty: COMPLETED_DYNAMIC_SUMMARY.difficulty,
              severity: COMPLETED_DYNAMIC_SUMMARY.severity,
              briefing: 'AAA fallback allowed unauthenticated login.',
              objective: 'Fix AAA method list.',
              evidence: [
                {
                  id: 'ev-rev-1',
                  label: 'Switch AAA Config',
                  category: 'Config',
                  formatHint: 'config',
                  content: 'aaa authentication login default group tacacs+ none',
                },
              ],
              hintsTotal: 2,
              hintsRevealed: 0,
              revealedHints: [],
              hintPenaltyPerHint: 50,
              expiresAt: new Date(Date.now() + 3600_000).toISOString(),
              maxScore: 1000,
              attemptsUsed: 0,
              maxAttempts: 3,
              attemptsRemaining: 3,
              isReplay: true,
              unrankedPractice: true,
              savedToLibrary: true,
            },
            entry: COMPLETED_DYNAMIC_SUMMARY,
          }),
          { status: 200 }
        );
      }

      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    const { container } = render(
      <AiAssistantProvider>
        <DynamicChallengeWorkspace
          muted={true}
          onToggleMute={vi.fn()}
          onBackHome={vi.fn()}
          onSwitchToCampaign={vi.fn()}
          onRequestSignIn={vi.fn()}
        />
      </AiAssistantProvider>
    );

    // 1. Active Dynamic challenge
    fireEvent.click(await screen.findByRole('button', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Resume$/i }));
    await screen.findByTestId('workspace-left-scroll-pane');

    const rootCauseInput = document.getElementById('structured-rootCause') as HTMLTextAreaElement;
    const dynamicNotesInput = document.getElementById('investigation-notebook-input') as HTMLTextAreaElement;
    expect(rootCauseInput).toHaveValue('Missing inbound BGP prefix-list on neighbor 198.51.100.2');
    expect(dynamicNotesInput).toHaveValue('Check AS65099 route policy');

    // Open fullscreen -> verify isolation & switch artifact
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    const dialog = screen.getByRole('dialog', { name: 'Evidence Explorer' });
    expect(dialog.parentElement).toBe(document.body);
    expect((container as HTMLElement & { inert?: boolean }).inert).toBe(true);
    expect(document.querySelector('[data-floating-workspace-actions="true"]')).toBeNull();

    const fsTabs = within(dialog).getAllByRole('tab');
    fireEvent.click(fsTabs[1]);
    expect(fsTabs[1]).toHaveAttribute('aria-selected', 'true');

    // Exit via Escape -> answer, notes, and selected artifact remain intact
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Evidence Explorer' })).not.toBeInTheDocument();
    expect(document.getElementById('structured-rootCause')).toHaveValue(
      'Missing inbound BGP prefix-list on neighbor 198.51.100.2'
    );
    expect(document.getElementById('investigation-notebook-input')).toHaveValue(
      'Check AS65099 route policy'
    );
    const dynamicInlineTabs = within(
      screen.getByRole('tablist', { name: 'Forensic artifacts' })
    ).getAllByRole('tab');
    expect(dynamicInlineTabs[1]).toHaveAttribute('aria-selected', 'true');
    expect(document.body.style.overflow).toBe('');

    // 2. Completed Investigation Review mode
    fireEvent.click(screen.getByRole('button', { name: 'Challenge details and actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /Challenge Library/i }));
    fireEvent.click(await screen.findByRole('button', { name: /^Review$/i }));
    await screen.findByText(/Completed Investigation Review · Best Score: 95%/i);

    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(screen.getByRole('dialog', { name: 'Evidence Explorer' }).parentElement).toBe(document.body);
    fireEvent.click(screen.getByRole('button', { name: 'Exit fullscreen view' }));
    expect(screen.getByText(/Completed Investigation Review · Best Score: 95%/i)).toBeInTheDocument();

    // 3. Replay mode
    fireEvent.click(screen.getByTestId('dynamic-top-replay-challenge-btn'));
    await screen.findByText(/Unranked Challenge Replay:/i);

    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(screen.getByRole('dialog', { name: 'Evidence Explorer' }).parentElement).toBe(document.body);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.getByText(/Unranked Challenge Replay:/i)).toBeInTheDocument();
    expect(document.body.style.overflow).toBe('');
  });
});
