import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  Bot,
  Check,
  ChevronDown,
  Code2,
  Copy,
  FileText,
  Filter,
  LayoutList,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Table as TableIcon,
  WrapText,
  X,
} from 'lucide-react';
import type { DynamicEvidenceItem, TutorSelectedEvidence } from '../types/game';
import {
  getFormatDisplayLabel,
  parseEvidenceArtifact,
  type LogSeverityLevel,
} from '../utils/evidenceParser';
import { acquireEvidenceFullscreen } from '../utils/evidenceFullscreen';
import { soundFX } from '../utils/sound';
import {
  ConfigRenderer,
  FirewallRenderer,
  GenericTableRenderer,
  JsonRenderer,
  PcapRenderer,
  RawEvidenceRenderer,
  SyslogRenderer,
  YamlRenderer,
  type EvidenceFontSize,
} from './evidence/EvidenceRenderers';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function isNarrowFullscreenViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 1023px)').matches) {
    return true;
  }
  return window.innerWidth < 1024;
}

interface EvidenceExplorerProps {
  evidence: DynamicEvidenceItem[];
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  bookmarkedIds: string[];
  onToggleBookmark: (id: string) => void;
  markedLines: Record<string, number[]>;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  expanded?: boolean;
  onToggleExpanded?: () => void;
  onAskGeminiAboutEvidence?: (evidence: TutorSelectedEvidence) => void;
  focusTarget?: { artifactId: string; lineNumber?: number; nonce: number } | null;
}

type ViewMode = 'formatted' | 'raw';
type SortOrder = 'original' | 'asc' | 'desc';

export function EvidenceExplorer({
  evidence,
  activeArtifactId,
  onSelectArtifact,
  bookmarkedIds,
  onToggleBookmark,
  markedLines,
  onToggleMarkLine,
  expanded = false,
  onToggleExpanded,
  onAskGeminiAboutEvidence,
  focusTarget,
}: EvidenceExplorerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [showMarkedOnly, setShowMarkedOnly] = useState(false);
  const [showBookmarkedOnly, setShowBookmarkedOnly] = useState(false);
  const [viewModeByArtifact, setViewModeByArtifact] = useState<Record<string, ViewMode>>({});
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [fontSize, setFontSize] = useState<EvidenceFontSize>(14);
  const [wordWrap, setWordWrap] = useState(true);
  const [isCompactViewport, setIsCompactViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 767px)').matches
      : false
  );
  const [layoutOverride, setLayoutOverride] = useState<'auto' | 'cards' | 'table'>('auto');

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = (e: MediaQueryListEvent) => setIsCompactViewport(e.matches);
    setIsCompactViewport(mq.matches);
    mq.addEventListener?.('change', onChange);
    return () => mq.removeEventListener?.('change', onChange);
  }, []);

  const effectiveCardMode =
    layoutOverride === 'cards'
      ? true
      : layoutOverride === 'table'
        ? false
        : isCompactViewport;

  // Field-specific filters & sorting
  const [hostnameFilter, setHostnameFilter] = useState('');
  const [severityFilter, setSeverityFilter] = useState<LogSeverityLevel | ''>('');
  const [facilityFilter, setFacilityFilter] = useState('');
  const [protocolFilter, setProtocolFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [hostEndpointFilter, setHostEndpointFilter] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('original');

  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [showMobileArtifacts, setShowMobileArtifacts] = useState(false);
  const [showFullscreenSidebar, setShowFullscreenSidebar] = useState(true);
  const [showArtifactMenu, setShowArtifactMenu] = useState(false);
  const [sectionStateByArtifact, setSectionStateByArtifact] = useState<
    Record<string, Record<string, boolean>>
  >({});
  const [citationHighlight, setCitationHighlight] = useState<{
    artifactId: string;
    lineNumber: number;
  } | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const railScrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollPositions = useRef<Record<string, { top: number; left: number }>>({});
  const savedRailScrollTopRef = useRef<number>(0);
  const artifactMenuRef = useRef<HTMLDivElement | null>(null);
  const fullscreenSectionRef = useRef<HTMLElement | null>(null);
  const openFullscreenButtonRef = useRef<HTMLButtonElement | null>(null);
  const exitFullscreenButtonRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const savedPageScrollRef = useRef<{ x: number; y: number } | null>(null);
  const restoreFocusOnExitRef = useRef<boolean>(true);
  const activeArtifactIdRef = useRef<string | null>(null);
  const showArtifactMenuRef = useRef<boolean>(false);
  showArtifactMenuRef.current = showArtifactMenu;

  useEffect(() => {
    if (!showArtifactMenu) return;
    const handleOutside = (event: MouseEvent) => {
      if (artifactMenuRef.current && !artifactMenuRef.current.contains(event.target as Node)) {
        setShowArtifactMenu(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowArtifactMenu(false);
    };
    document.addEventListener('mousedown', handleOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [showArtifactMenu]);

  const visibleArtifacts = useMemo(() => {
    if (!showBookmarkedOnly) return evidence;
    return evidence.filter((item) => bookmarkedIds.includes(item.id));
  }, [evidence, showBookmarkedOnly, bookmarkedIds]);

  const activeArtifact = useMemo(() => {
    if (evidence.length === 0) return null;
    const found = evidence.find((item) => item.id === activeArtifactId);
    if (found) return found;
    return visibleArtifacts[0] ?? evidence[0];
  }, [evidence, visibleArtifacts, activeArtifactId]);

  activeArtifactIdRef.current = activeArtifact?.id ?? null;

  const parsedEvidence = useMemo(
    () => (activeArtifact ? parseEvidenceArtifact(activeArtifact) : null),
    [activeArtifact]
  );

  const supportsFormatted = parsedEvidence !== null && parsedEvidence.format !== 'raw';

  const activeViewMode: ViewMode = useMemo(() => {
    if (!activeArtifact || !supportsFormatted) return 'raw';
    return viewModeByArtifact[activeArtifact.id] ?? 'formatted';
  }, [activeArtifact, supportsFormatted, viewModeByArtifact]);

  const setActiveViewMode = useCallback(
    (next: ViewMode) => {
      if (!activeArtifact) return;
      setViewModeByArtifact((prev) => ({ ...prev, [activeArtifact.id]: next }));
    },
    [activeArtifact]
  );

  const captureCurrentScroll = useCallback(() => {
    const id = activeArtifactIdRef.current;
    if (id && scrollContainerRef.current) {
      savedScrollPositions.current[id] = {
        top: scrollContainerRef.current.scrollTop,
        left: scrollContainerRef.current.scrollLeft,
      };
    }
    if (railScrollRef.current) {
      savedRailScrollTopRef.current = railScrollRef.current.scrollTop;
    }
  }, []);

  const enterFullscreen = useCallback(() => {
    captureCurrentScroll();
    if (typeof window !== 'undefined') {
      savedPageScrollRef.current = { x: window.scrollX || 0, y: window.scrollY || 0 };
    }
    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
      previouslyFocusedRef.current = document.activeElement;
    }
    restoreFocusOnExitRef.current = true;
    setShowArtifactMenu(false);
    setShowMobileArtifacts(false);
    setShowFullscreenSidebar(!isNarrowFullscreenViewport());
    setIsFullscreen(true);
  }, [captureCurrentScroll]);

  const exitFullscreen = useCallback(
    (options?: { restoreFocus?: boolean }) => {
      captureCurrentScroll();
      restoreFocusOnExitRef.current = options?.restoreFocus ?? true;
      setShowArtifactMenu(false);
      setIsFullscreen(false);
    },
    [captureCurrentScroll]
  );

  const activeSectionState = activeArtifact ? sectionStateByArtifact[activeArtifact.id] : undefined;
  const handleActiveSectionStateChange = useCallback(
    (next: Record<string, boolean>) => {
      const id = activeArtifactIdRef.current;
      if (!id) return;
      setSectionStateByArtifact((prev) => ({ ...prev, [id]: next }));
    },
    []
  );

  // Reset per-artifact field filters when switching artifacts (bookmarks & markedLines are preserved)
  useEffect(() => {
    setHostnameFilter('');
    setSeverityFilter('');
    setFacilityFilter('');
    setProtocolFilter('');
    setActionFilter('');
    setHostEndpointFilter('');
    setSortOrder('original');
    setActiveMatchIndex(0);
    setShowMarkedOnly(false);
  }, [activeArtifact?.id]);

  // Restore evidence surface & artifact rail scroll positions across artifact switches and fullscreen transitions
  useLayoutEffect(() => {
    const id = activeArtifact?.id;
    if (id && scrollContainerRef.current) {
      const saved = savedScrollPositions.current[id] ?? { top: 0, left: 0 };
      scrollContainerRef.current.scrollTop = saved.top;
      scrollContainerRef.current.scrollLeft = saved.left;
    }
    if (railScrollRef.current) {
      railScrollRef.current.scrollTop = savedRailScrollTopRef.current;
    }
  }, [activeArtifact?.id, isFullscreen]);

  // Focus & scroll to an artifact/line when triggered from an Ask Gemini citation
  useEffect(() => {
    if (!focusTarget) return;
    const exists = evidence.some((item) => item.id === focusTarget.artifactId);
    if (!exists) return;

    setShowBookmarkedOnly(false);
    setSearchQuery('');
    setShowMarkedOnly(false);
    setHostnameFilter('');
    setSeverityFilter('');
    setFacilityFilter('');
    setProtocolFilter('');
    setActionFilter('');
    setHostEndpointFilter('');
    setSortOrder('original');

    if (activeArtifactId !== focusTarget.artifactId) {
      onSelectArtifact(focusTarget.artifactId);
    }

    if (focusTarget.lineNumber && focusTarget.lineNumber >= 1) {
      const targetLine = focusTarget.lineNumber;
      setCitationHighlight({ artifactId: focusTarget.artifactId, lineNumber: targetLine });
      const raf = window.requestAnimationFrame(() => {
        const el = scrollContainerRef.current?.querySelector<HTMLElement>(
          `[data-evidence-line="${targetLine}"]`
        );
        el?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
      });
      return () => window.cancelAnimationFrame(raf);
    } else {
      setCitationHighlight(null);
    }
  }, [focusTarget?.nonce, focusTarget?.artifactId, focusTarget?.lineNumber, evidence, activeArtifactId, onSelectArtifact]);

  // Fullscreen viewport isolation: lock background scroll, hide/inert sibling trees, trap focus, handle Escape, and restore cleanly on exit/unmount
  useEffect(() => {
    if (!isFullscreen || typeof document === 'undefined' || typeof window === 'undefined') return;

    const releaseFullscreenLock = acquireEvidenceFullscreen();
    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyPaddingRight = body.style.paddingRight;

    const scrollbarWidth = Math.max(0, window.innerWidth - html.clientWidth);
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    if (scrollbarWidth > 0) {
      body.style.paddingRight = `${scrollbarWidth}px`;
    }

    const portalNode = fullscreenSectionRef.current;
    const skippedTags = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT']);
    const modifiedSiblings: Array<{
      el: HTMLElement;
      prevAriaHidden: string | null;
      prevInert: boolean;
    }> = [];

    for (const child of Array.from(body.children)) {
      if (!(child instanceof HTMLElement)) continue;
      if (child === portalNode) continue;
      if (skippedTags.has(child.tagName)) continue;

      const prevAriaHidden = child.getAttribute('aria-hidden');
      const prevInert = Boolean((child as HTMLElement & { inert?: boolean }).inert);
      modifiedSiblings.push({ el: child, prevAriaHidden, prevInert });
      child.setAttribute('aria-hidden', 'true');
      (child as HTMLElement & { inert?: boolean }).inert = true;
    }

    const focusTargetEl = exitFullscreenButtonRef.current ?? portalNode;
    focusTargetEl?.focus?.({ preventScroll: true });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (showArtifactMenuRef.current) {
          setShowArtifactMenu(false);
          return;
        }
        exitFullscreen();
        return;
      }

      if (e.key === 'Tab' && fullscreenSectionRef.current) {
        const focusables = Array.from(
          fullscreenSectionRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.tabIndex !== -1 && !el.hasAttribute('disabled'));

        if (focusables.length === 0) {
          e.preventDefault();
          fullscreenSectionRef.current.focus({ preventScroll: true });
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement as HTMLElement | null;

        if (e.shiftKey) {
          if (!active || active === first || !fullscreenSectionRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !fullscreenSectionRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);

    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      releaseFullscreenLock();

      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.paddingRight = prevBodyPaddingRight;

      for (const { el, prevAriaHidden, prevInert } of modifiedSiblings) {
        if (prevAriaHidden === null) {
          el.removeAttribute('aria-hidden');
        } else {
          el.setAttribute('aria-hidden', prevAriaHidden);
        }
        (el as HTMLElement & { inert?: boolean }).inert = prevInert;
      }

      const savedScroll = savedPageScrollRef.current;
      if (savedScroll) {
        try {
          window.scrollTo({
            left: savedScroll.x,
            top: savedScroll.y,
            behavior: 'instant' as ScrollBehavior,
          });
        } catch {
          try {
            window.scrollTo(savedScroll.x, savedScroll.y);
          } catch {
            // scrollTo may be unimplemented in test environments
          }
        }
      }

      if (restoreFocusOnExitRef.current) {
        const restoreEl = openFullscreenButtonRef.current ?? previouslyFocusedRef.current;
        if (restoreEl && restoreEl.isConnected) {
          window.requestAnimationFrame(() => {
            if (restoreEl.isConnected) {
              restoreEl.focus({ preventScroll: true });
            }
          });
        }
      }
    };
  }, [isFullscreen, exitFullscreen]);

  const rawLines = useMemo(
    () => (activeArtifact ? activeArtifact.content.split(/\r?\n/) : []),
    [activeArtifact]
  );

  const activeMarkedSet = useMemo(() => {
    if (!activeArtifact) return new Set<number>();
    return new Set<number>(markedLines[activeArtifact.id] ?? []);
  }, [activeArtifact, markedLines]);

  const qLower = searchQuery.trim().toLowerCase();

  // Filtered datasets per view mode
  const filteredRawLines = useMemo(
    () =>
      rawLines
        .map((content, idx) => ({
          lineNumber: idx + 1,
          content,
          isMarked: activeMarkedSet.has(idx + 1),
        }))
        .filter((entry) => {
          if (showMarkedOnly && !entry.isMarked) return false;
          if (qLower && !entry.content.toLowerCase().includes(qLower)) return false;
          return true;
        }),
    [rawLines, qLower, showMarkedOnly, activeMarkedSet]
  );

  const filteredSyslogEntries = useMemo(() => {
    if (!parsedEvidence || parsedEvidence.format !== 'syslog') return [];
    const filtered = parsedEvidence.entries.filter((entry) => {
      if (showMarkedOnly && !activeMarkedSet.has(entry.lineNumber)) return false;
      if (hostnameFilter && entry.hostname !== hostnameFilter) return false;
      if (severityFilter && entry.severity !== severityFilter) return false;
      if (facilityFilter && entry.facility !== facilityFilter) return false;
      if (qLower && !entry.raw.toLowerCase().includes(qLower)) return false;
      return true;
    });

    if (sortOrder === 'original') return filtered;
    return [...filtered].sort((a, b) => {
      const aMs = a.timestampMs ?? a.lineNumber;
      const bMs = b.timestampMs ?? b.lineNumber;
      return sortOrder === 'asc' ? aMs - bMs : bMs - aMs;
    });
  }, [
    parsedEvidence,
    showMarkedOnly,
    activeMarkedSet,
    hostnameFilter,
    severityFilter,
    facilityFilter,
    qLower,
    sortOrder,
  ]);

  const filteredFirewallRules = useMemo(() => {
    if (!parsedEvidence || parsedEvidence.format !== 'firewall') return [];
    // Always preserve original rule order (first-match semantics)
    return parsedEvidence.rules.filter((rule) => {
      if (showMarkedOnly && !activeMarkedSet.has(rule.lineNumber)) return false;
      if (actionFilter && rule.actionRaw !== actionFilter) return false;
      if (protocolFilter && rule.protocol !== protocolFilter) return false;
      if (qLower && !rule.raw.toLowerCase().includes(qLower)) return false;
      return true;
    });
  }, [parsedEvidence, showMarkedOnly, activeMarkedSet, actionFilter, protocolFilter, qLower]);

  const filteredPackets = useMemo(() => {
    if (!parsedEvidence || parsedEvidence.format !== 'pcap') return [];
    return parsedEvidence.packets.filter((pkt) => {
      if (showMarkedOnly && !activeMarkedSet.has(pkt.lineNumber)) return false;
      if (protocolFilter && pkt.protocol !== protocolFilter) return false;
      if (
        hostEndpointFilter &&
        pkt.source !== hostEndpointFilter &&
        pkt.destination !== hostEndpointFilter
      ) {
        return false;
      }
      if (qLower && !pkt.raw.toLowerCase().includes(qLower)) return false;
      return true;
    });
  }, [parsedEvidence, showMarkedOnly, activeMarkedSet, protocolFilter, hostEndpointFilter, qLower]);

  const filteredTableRows = useMemo(() => {
    if (!parsedEvidence || parsedEvidence.format !== 'table') return [];
    return parsedEvidence.rows.filter((row) => {
      if (showMarkedOnly && !activeMarkedSet.has(row.lineNumber)) return false;
      if (qLower && !row.raw.toLowerCase().includes(qLower)) return false;
      return true;
    });
  }, [parsedEvidence, showMarkedOnly, activeMarkedSet, qLower]);

  // Search match line numbers for Prev / Next match navigation
  const matchingLines = useMemo<number[]>(() => {
    if (!qLower || !parsedEvidence) return [];
    if (activeViewMode === 'raw' || parsedEvidence.format === 'raw') {
      return filteredRawLines.map((l) => l.lineNumber);
    }
    switch (parsedEvidence.format) {
      case 'syslog':
        return filteredSyslogEntries.map((e) => e.lineNumber);
      case 'firewall':
        return filteredFirewallRules.map((r) => r.lineNumber);
      case 'pcap':
        return filteredPackets.map((p) => p.lineNumber);
      case 'table':
        return filteredTableRows.map((r) => r.lineNumber);
      case 'config':
        return parsedEvidence.sections
          .flatMap((s) => s.lines)
          .filter(
            (l) =>
              (!showMarkedOnly || activeMarkedSet.has(l.lineNumber)) &&
              l.raw.toLowerCase().includes(qLower)
          )
          .map((l) => l.lineNumber);
      case 'yaml':
      case 'json':
        return rawLines
          .map((raw, i) => ({ raw, lineNumber: i + 1 }))
          .filter((l) => l.raw.toLowerCase().includes(qLower))
          .map((l) => l.lineNumber);
    }
  }, [
    qLower,
    parsedEvidence,
    activeViewMode,
    filteredRawLines,
    filteredSyslogEntries,
    filteredFirewallRules,
    filteredPackets,
    filteredTableRows,
    showMarkedOnly,
    activeMarkedSet,
    rawLines,
  ]);

  useEffect(() => {
    setActiveMatchIndex(0);
  }, [searchQuery, activeViewMode, activeArtifact?.id]);

  const clampedMatchIndex =
    matchingLines.length > 0 ? activeMatchIndex % matchingLines.length : 0;
  const activeMatchLine =
    matchingLines.length > 0 ? matchingLines[clampedMatchIndex] : null;

  const navigateMatch = useCallback(
    (direction: 'next' | 'prev') => {
      if (matchingLines.length === 0) return;
      soundFX.click();
      setActiveMatchIndex((prev) => {
        const nextIdx =
          direction === 'next'
            ? (prev + 1) % matchingLines.length
            : (prev - 1 + matchingLines.length) % matchingLines.length;
        const targetLine = matchingLines[nextIdx];
        window.requestAnimationFrame(() => {
          const el = scrollContainerRef.current?.querySelector<HTMLElement>(
            `[data-evidence-line="${targetLine}"]`
          );
          el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        });
        return nextIdx;
      });
    },
    [matchingLines]
  );

  const handleCopyText = useCallback(async (key: string, text: string) => {
    soundFX.click();
    try {
      await navigator.clipboard?.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be unavailable in restricted frames
    }
  }, []);

  const handleAskAboutLine = useCallback(
    (lineNumber: number, lineText: string) => {
      if (!activeArtifact || !onAskGeminiAboutEvidence) return;
      if (isFullscreen) {
        exitFullscreen({ restoreFocus: false });
      }
      const start = Math.max(0, lineNumber - 2);
      const end = Math.min(rawLines.length, lineNumber + 1);
      const windowExcerpt = rawLines.slice(start, end).join('\n').trim() || lineText;
      onAskGeminiAboutEvidence({
        artifactId: activeArtifact.id,
        label: activeArtifact.label,
        category: activeArtifact.category,
        formatHint: activeArtifact.formatHint,
        lineNumber,
        excerpt: windowExcerpt.slice(0, 1200),
      });
    },
    [activeArtifact, exitFullscreen, isFullscreen, onAskGeminiAboutEvidence, rawLines]
  );

  const activeDrawerFilterCount = [
    showMarkedOnly,
    showBookmarkedOnly,
    Boolean(hostnameFilter),
    Boolean(severityFilter),
    Boolean(facilityFilter),
    Boolean(protocolFilter),
    Boolean(actionFilter),
    Boolean(hostEndpointFilter),
    sortOrder !== 'original',
  ].filter(Boolean).length;

  const hasActiveFilters = Boolean(searchQuery.trim() || activeDrawerFilterCount > 0);

  const handleResetFilters = () => {
    soundFX.click();
    setSearchQuery('');
    setShowMarkedOnly(false);
    setShowBookmarkedOnly(false);
    setHostnameFilter('');
    setSeverityFilter('');
    setFacilityFilter('');
    setProtocolFilter('');
    setActionFilter('');
    setHostEndpointFilter('');
    setSortOrder('original');
    setActiveMatchIndex(0);
  };

  if (evidence.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-6 text-sm text-slate-600 dark:text-slate-400 shadow-xs dark:shadow-none">
        No forensic artifacts available for this scenario.
      </div>
    );
  }

  const totalMarkedAcrossAll = Object.values(markedLines).reduce(
    (sum, list) => sum + list.length,
    0
  );

  const isTabularFormat =
    activeViewMode === 'formatted' &&
    parsedEvidence !== null &&
    (parsedEvidence.format === 'syslog' ||
      parsedEvidence.format === 'firewall' ||
      parsedEvidence.format === 'pcap' ||
      parsedEvidence.format === 'table');

  const countSummary = (() => {
    if (!parsedEvidence || activeViewMode === 'raw') {
      return `${filteredRawLines.length} / ${rawLines.length} lines`;
    }
    switch (parsedEvidence.format) {
      case 'syslog':
        return `${filteredSyslogEntries.length} / ${parsedEvidence.entries.length} events`;
      case 'firewall':
        return `${filteredFirewallRules.length} / ${parsedEvidence.rules.length} rules`;
      case 'pcap':
        return `${filteredPackets.length} / ${parsedEvidence.packets.length} packets`;
      case 'table':
        return `${filteredTableRows.length} / ${parsedEvidence.rows.length} rows`;
      case 'config':
        return `${parsedEvidence.sections.length} sections · ${rawLines.length} lines`;
      case 'json':
        return `${rawLines.length} lines`;
      case 'yaml':
        return `${rawLines.length} lines`;
      case 'raw':
        return `${filteredRawLines.length} / ${rawLines.length} lines`;
    }
  })();

  const formatLabel = parsedEvidence ? getFormatDisplayLabel(parsedEvidence) : 'Plain Text';
  const isActiveBookmarked = activeArtifact ? bookmarkedIds.includes(activeArtifact.id) : false;
  const activeArtifactIndex = activeArtifact
    ? Math.max(0, evidence.findIndex((item) => item.id === activeArtifact.id))
    : 0;
  const showDesktopRail = evidence.length > 1;

  const explorerShellClass = isFullscreen
    ? 'fixed inset-0 z-[100] br-fullscreen-viewport w-screen bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col overflow-hidden isolate pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]'
    : 'bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl overflow-hidden flex flex-col shadow-xs dark:shadow-none';

  const viewerMaxHeightClass = isFullscreen
    ? 'flex-1 min-h-0'
    : expanded
      ? 'max-h-[66vh] lg:max-h-[calc(100vh-16rem)] min-h-[360px]'
      : 'max-h-[62vh] min-h-[320px]';

  const renderArtifactItem = (item: DynamicEvidenceItem, closeDrawerOnSelect: boolean) => {
    const isSelected = activeArtifact?.id === item.id;
    const isBookmarked = bookmarkedIds.includes(item.id);
    const flaggedCount = (markedLines[item.id] ?? []).length;

    return (
      <button
        key={item.id}
        type="button"
        role="tab"
        aria-selected={isSelected}
        onClick={() => {
          soundFX.click();
          captureCurrentScroll();
          onSelectArtifact(item.id);
          if (closeDrawerOnSelect) {
            setShowMobileArtifacts(false);
          }
          if (isFullscreen && isNarrowFullscreenViewport()) {
            setShowFullscreenSidebar(false);
          }
        }}
        className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg transition-colors flex items-start justify-between gap-2 ${
          isSelected
            ? 'bg-sky-50 dark:bg-sky-500/15 text-sky-950 dark:text-slate-50 ring-1 ring-inset ring-sky-300 dark:ring-sky-500/40'
            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-950 dark:hover:text-slate-100'
        }`}
      >
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
            <span className="text-xs font-semibold truncate">{item.label}</span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span className="truncate">{item.category}</span>
            {item.sourceDevice && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate text-slate-700 dark:text-slate-300">{item.sourceDevice}</span>
              </>
            )}
            {flaggedCount > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-amber-700 dark:text-amber-300 tabular-nums">{flaggedCount} marked</span>
              </>
            )}
          </div>
        </div>
        {isBookmarked && (
          <Bookmark className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 fill-amber-500 dark:fill-amber-400 shrink-0 mt-0.5" />
        )}
      </button>
    );
  };

  const explorerNode = (
    <section
      ref={fullscreenSectionRef}
      tabIndex={isFullscreen ? -1 : undefined}
      aria-label="Evidence Explorer"
      role={isFullscreen ? 'dialog' : 'region'}
      aria-modal={isFullscreen ? true : undefined}
      data-evidence-fullscreen-dialog={isFullscreen ? 'true' : undefined}
      className={explorerShellClass}
    >
      {/* Dedicated Fullscreen Header Bar with Collapsible Sidebar Toggle & Pinned Top-Right Exit Button */}
      {isFullscreen && (
        <div className="px-3 sm:px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            {evidence.length > 1 && (
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowFullscreenSidebar((v) => !v);
                }}
                aria-label={showFullscreenSidebar ? 'Hide evidence list' : 'Show evidence list'}
                aria-expanded={showFullscreenSidebar}
                title={showFullscreenSidebar ? 'Hide evidence list' : 'Show evidence list'}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[40px] min-w-[40px] text-xs font-medium rounded-lg border transition-colors shrink-0 ${
                  showFullscreenSidebar
                    ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-800 dark:text-sky-200'
                    : 'bg-white dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200'
                }`}
              >
                {showFullscreenSidebar ? (
                  <PanelLeftClose className="w-4 h-4 shrink-0" />
                ) : (
                  <PanelLeftOpen className="w-4 h-4 shrink-0" />
                )}
                <span className="hidden sm:inline">
                  Evidence ({activeArtifactIndex + 1}/{evidence.length})
                </span>
              </button>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {activeArtifact?.label ?? 'Evidence Viewer'}
                </h2>
              </div>
            </div>
          </div>

          <button
            ref={exitFullscreenButtonRef}
            type="button"
            onClick={() => {
              soundFX.click();
              exitFullscreen();
            }}
            aria-label="Exit fullscreen view"
            title="Exit fullscreen (Esc)"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[40px] text-xs font-semibold rounded-lg border bg-sky-50 dark:bg-sky-500/20 border-sky-300 dark:border-sky-500/60 text-sky-900 dark:text-sky-100 hover:bg-sky-100 dark:hover:bg-sky-500/30 transition-colors shrink-0 cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5 shrink-0" />
            <span>Exit Fullscreen</span>
          </button>
        </div>
      )}

      {/* Essential Single-Tier Toolbar */}
      <div
        className={`px-3 py-2.5 border-b border-slate-200 dark:border-slate-800/90 space-y-2 shrink-0 ${
          isFullscreen ? 'bg-slate-50 dark:bg-slate-950' : 'bg-slate-50 dark:bg-slate-950/80'
        }`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {/* Mobile Artifact Selector Trigger (inline mode only; fullscreen uses dedicated collapsible sidebar) */}
          {!isFullscreen && evidence.length > 1 && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setShowMobileArtifacts((v) => !v);
                setShowSettingsDrawer(false);
              }}
              aria-label="Select evidence artifact"
              aria-expanded={showMobileArtifacts}
              className={`md:hidden inline-flex items-center justify-between gap-2 px-3 py-2 min-h-[44px] w-full text-xs font-semibold rounded-lg border transition-colors ${
                showMobileArtifacts
                  ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-900 dark:text-sky-100'
                  : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-900 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-700'
              }`}
            >
              <span className="inline-flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="truncate">{activeArtifact?.label ?? 'Select artifact'}</span>
              </span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                <span>
                  {activeArtifactIndex + 1}/{evidence.length}
                </span>
                <ChevronDown
                  className={`w-4 h-4 transition-transform ${showMobileArtifacts ? 'rotate-180' : ''}`}
                />
              </span>
            </button>
          )}

          {/* Search Input */}
          <div className="relative flex-1 min-w-[160px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && matchingLines.length > 0) {
                  e.preventDefault();
                  navigateMatch(e.shiftKey ? 'prev' : 'next');
                }
              }}
              placeholder="Search evidence..."
              aria-label="Search evidence lines"
              className="w-full pl-8 pr-8 py-2 min-h-[44px] sm:min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-sky-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 p-1.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Inline Match Navigator (only shown while searching) */}
          {searchQuery.trim() && (
            <div className="inline-flex items-center gap-0.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg px-1.5 min-h-[44px] sm:min-h-[38px] shrink-0">
              <span className="text-[11px] font-mono text-slate-700 dark:text-slate-300 tabular-nums px-1.5">
                {matchingLines.length > 0
                  ? `${clampedMatchIndex + 1} / ${matchingLines.length} matches`
                  : '0 matches'}
              </span>
              <button
                type="button"
                onClick={() => navigateMatch('prev')}
                disabled={matchingLines.length === 0}
                aria-label="Previous search match"
                className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white disabled:opacity-40"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => navigateMatch('next')}
                disabled={matchingLines.length === 0}
                aria-label="Next search match"
                className="p-1.5 rounded text-slate-600 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white disabled:opacity-40"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Filters & View Settings Drawer Button */}
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setShowSettingsDrawer((v) => !v);
              setShowMobileArtifacts(false);
            }}
            aria-label="Filters and display settings"
            aria-expanded={showSettingsDrawer}
            title="Filters & display settings"
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-0 text-xs font-medium rounded-lg border transition-colors shrink-0 ${
              showSettingsDrawer || activeDrawerFilterCount > 0
                ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-800 dark:text-sky-200'
                : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Filters</span>
            {activeDrawerFilterCount > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-sky-700 dark:text-sky-300">
                ({activeDrawerFilterCount})
              </span>
            )}
          </button>

          {/* Artifact Actions Overflow Menu (Bookmark, Copy, Ask Gemini) */}
          {activeArtifact && (
            <div ref={artifactMenuRef} className="relative shrink-0">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowArtifactMenu((v) => !v);
                }}
                aria-label="Artifact actions"
                aria-haspopup="menu"
                aria-expanded={showArtifactMenu}
                title="Artifact actions"
                className={`inline-flex items-center justify-center p-2 min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] rounded-lg border transition-colors ${
                  showArtifactMenu || isActiveBookmarked
                    ? 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100'
                    : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {showArtifactMenu && (
                <div
                  role="menu"
                  aria-label="Artifact actions menu"
                  className="absolute right-0 mt-1.5 w-52 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-xl dark:shadow-2xl py-1.5 z-30"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      soundFX.click();
                      onToggleBookmark(activeArtifact.id);
                      setShowArtifactMenu(false);
                    }}
                    className="w-full text-left px-3.5 py-2.5 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    <Bookmark
                      className={`w-3.5 h-3.5 ${isActiveBookmarked ? 'text-amber-500 dark:text-amber-400 fill-amber-500 dark:fill-amber-400' : 'text-slate-500 dark:text-slate-400'}`}
                    />
                    {isActiveBookmarked ? 'Remove Bookmark' : 'Bookmark Artifact'}
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      void handleCopyText(`artifact-${activeArtifact.id}`, activeArtifact.content);
                      setShowArtifactMenu(false);
                    }}
                    className="w-full text-left px-3.5 py-2.5 min-h-[40px] text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5"
                  >
                    {copiedKey === `artifact-${activeArtifact.id}` ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Copied Raw Content
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
                        Copy Artifact
                      </>
                    )}
                  </button>
                  {onAskGeminiAboutEvidence && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        soundFX.click();
                        setShowArtifactMenu(false);
                        if (isFullscreen) {
                          exitFullscreen({ restoreFocus: false });
                        }
                        onAskGeminiAboutEvidence({
                          artifactId: activeArtifact.id,
                          label: activeArtifact.label,
                          category: activeArtifact.category,
                          formatHint: activeArtifact.formatHint,
                          excerpt: activeArtifact.content.slice(0, 1200),
                        });
                      }}
                      className="w-full text-left px-3.5 py-2.5 min-h-[40px] text-xs font-medium text-sky-700 dark:text-sky-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-2.5 border-t border-slate-200 dark:border-slate-800 mt-1 pt-2.5"
                    >
                      <Bot className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                      Ask AI Assistant about artifact
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Optional Desktop Split/Expand toggle */}
          {onToggleExpanded && !isFullscreen && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onToggleExpanded();
              }}
              aria-label={expanded ? 'Collapse evidence workspace' : 'Expand evidence workspace'}
              title={expanded ? 'Show side panel' : 'Expand evidence full width'}
              className="hidden lg:inline-flex items-center justify-center p-2 min-h-[38px] min-w-[38px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 rounded-lg transition-colors shrink-0"
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}

          {/* Fullscreen Button (shown inline; fullscreen mode pins Exit Fullscreen in the top-right header) */}
          {!isFullscreen && (
            <button
              ref={openFullscreenButtonRef}
              type="button"
              onClick={() => {
                soundFX.click();
                enterFullscreen();
              }}
              aria-label="Open fullscreen view"
              title="Open fullscreen view"
              className="inline-flex items-center justify-center gap-1.5 px-2.5 py-2 min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-0 text-xs font-medium rounded-lg border transition-colors shrink-0 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Fullscreen</span>
            </button>
          )}
        </div>

        {/* Mobile Expandable Artifact Selector Panel (inline mode only) */}
        {!isFullscreen && showMobileArtifacts && evidence.length > 1 && (
          <div
            role="tablist"
            aria-label="Forensic artifacts mobile selector"
            className="md:hidden pt-2 border-t border-slate-200 dark:border-slate-800/80 space-y-1 max-h-[260px] overflow-y-auto"
          >
            {visibleArtifacts.length === 0 ? (
              <div className="p-3 text-center text-xs text-slate-500 dark:text-slate-400">
                No bookmarked artifacts yet.
              </div>
            ) : (
              visibleArtifacts.map((item) => renderArtifactItem(item, true))
            )}
          </div>
        )}

        {/* Expandable Settings & Filters Drawer */}
        {showSettingsDrawer && activeArtifact && parsedEvidence && (
          <div
            aria-label="Evidence display and filter settings"
            className="pt-2.5 border-t border-slate-200 dark:border-slate-800/80 space-y-3"
          >
            {/* Display Controls Row */}
            <div className="flex flex-wrap items-center gap-2">
              {supportsFormatted && (
                <div
                  role="group"
                  aria-label="Evidence viewing mode"
                  className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg"
                >
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveViewMode('formatted');
                    }}
                    aria-pressed={activeViewMode === 'formatted'}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeViewMode === 'formatted'
                        ? 'bg-white dark:bg-sky-500/20 text-sky-800 dark:text-sky-200 shadow-xs dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
                    }`}
                  >
                    <TableIcon className="w-3.5 h-3.5" />
                    Formatted View
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveViewMode('raw');
                    }}
                    aria-pressed={activeViewMode === 'raw'}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeViewMode === 'raw'
                        ? 'bg-white dark:bg-sky-500/20 text-sky-800 dark:text-sky-200 shadow-xs dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
                    }`}
                  >
                    <Code2 className="w-3.5 h-3.5" />
                    Raw View
                  </button>
                </div>
              )}

              <div
                role="group"
                aria-label="Evidence font size"
                className="inline-flex items-center bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg p-0.5"
              >
                {([14, 15, 16] as EvidenceFontSize[]).map((size) => (
                  <button
                    key={size}
                    type="button"
                    onClick={() => setFontSize(size)}
                    aria-pressed={fontSize === size}
                    aria-label={`Set font size to ${size}px`}
                    className={`px-2 py-1 min-h-[34px] text-[11px] font-mono rounded-md transition-colors ${
                      fontSize === size
                        ? 'bg-white dark:bg-slate-700 text-slate-950 dark:text-white shadow-xs dark:shadow-none'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {size}px
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setWordWrap((w) => !w)}
                aria-pressed={wordWrap}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  wordWrap
                    ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-800 dark:text-sky-200'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100'
                }`}
              >
                <WrapText className="w-3.5 h-3.5" />
                Wrap
              </button>

              {isTabularFormat && (
                <button
                  type="button"
                  onClick={() => setLayoutOverride(effectiveCardMode ? 'table' : 'cards')}
                  aria-pressed={effectiveCardMode}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    effectiveCardMode
                      ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-800 dark:text-sky-200'
                      : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100'
                  }`}
                >
                  <LayoutList className="w-3.5 h-3.5" />
                  {effectiveCardMode ? 'Table Layout' : 'Card Layout'}
                </button>
              )}
            </div>

            {/* Filter & Sort Controls Row */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowMarkedOnly((v) => !v);
                }}
                aria-pressed={showMarkedOnly}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showMarkedOnly
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                Marked ({activeMarkedSet.size})
              </button>

              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setShowBookmarkedOnly((v) => !v);
                }}
                aria-pressed={showBookmarkedOnly}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showBookmarkedOnly
                    ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100'
                }`}
              >
                <Bookmark className="w-3.5 h-3.5" />
                Bookmarked ({bookmarkedIds.length})
              </button>

              {/* Syslog-specific filters & chronological sort */}
              {activeViewMode === 'formatted' && parsedEvidence.format === 'syslog' && (
                <>
                  {parsedEvidence.hostnames.length > 0 && (
                    <select
                      aria-label="Filter by hostname"
                      value={hostnameFilter}
                      onChange={(e) => setHostnameFilter(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Hostnames</option>
                      {parsedEvidence.hostnames.map((host) => (
                        <option key={host} value={host}>
                          {host}
                        </option>
                      ))}
                    </select>
                  )}

                  {parsedEvidence.severities.length > 0 && (
                    <select
                      aria-label="Filter by severity"
                      value={severityFilter}
                      onChange={(e) =>
                        setSeverityFilter(e.target.value as LogSeverityLevel | '')
                      }
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Severities</option>
                      {parsedEvidence.severities.map((sev) => (
                        <option key={sev} value={sev}>
                          {sev.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  )}

                  {parsedEvidence.facilities.length > 1 && (
                    <select
                      aria-label="Filter by facility"
                      value={facilityFilter}
                      onChange={(e) => setFacilityFilter(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Facilities</option>
                      {parsedEvidence.facilities.map((fac) => (
                        <option key={fac} value={fac}>
                          {fac}
                        </option>
                      ))}
                    </select>
                  )}

                  {parsedEvidence.columns.hasTimestamp && (
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setSortOrder((prev) =>
                          prev === 'original' ? 'asc' : prev === 'asc' ? 'desc' : 'original'
                        );
                      }}
                      aria-label="Sort logs chronologically"
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        sortOrder !== 'original'
                          ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-300 dark:border-sky-500/50 text-sky-800 dark:text-sky-200'
                          : 'bg-white dark:bg-slate-900 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100'
                      }`}
                    >
                      <ArrowUpDown className="w-3.5 h-3.5" />
                      {sortOrder === 'original'
                        ? 'Order: Original'
                        : sortOrder === 'asc'
                          ? 'Time: Oldest First'
                          : 'Time: Newest First'}
                    </button>
                  )}
                </>
              )}

              {/* Firewall-specific filters */}
              {activeViewMode === 'formatted' && parsedEvidence.format === 'firewall' && (
                <>
                  {parsedEvidence.actions.length > 1 && (
                    <select
                      aria-label="Filter by firewall action"
                      value={actionFilter}
                      onChange={(e) => setActionFilter(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Actions</option>
                      {parsedEvidence.actions.map((act) => (
                        <option key={act} value={act}>
                          {act}
                        </option>
                      ))}
                    </select>
                  )}
                  {parsedEvidence.protocols.length > 0 && (
                    <select
                      aria-label="Filter by protocol"
                      value={protocolFilter}
                      onChange={(e) => setProtocolFilter(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Protocols</option>
                      {parsedEvidence.protocols.map((proto) => (
                        <option key={proto} value={proto}>
                          {proto}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}

              {/* Packet capture-specific filters */}
              {activeViewMode === 'formatted' && parsedEvidence.format === 'pcap' && (
                <>
                  {parsedEvidence.protocols.length > 0 && (
                    <select
                      aria-label="Filter by protocol"
                      value={protocolFilter}
                      onChange={(e) => setProtocolFilter(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200"
                    >
                      <option value="">All Protocols</option>
                      {parsedEvidence.protocols.map((proto) => (
                        <option key={proto} value={proto}>
                          {proto}
                        </option>
                      ))}
                    </select>
                  )}
                  {parsedEvidence.hosts.length > 0 && (
                    <select
                      aria-label="Filter by endpoint host"
                      value={hostEndpointFilter}
                      onChange={(e) => setHostEndpointFilter(e.target.value)}
                      className="px-2.5 py-1.5 min-h-[38px] bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-800 rounded-lg text-xs text-slate-800 dark:text-slate-200 max-w-[200px]"
                    >
                      <option value="">All Endpoints</option>
                      {parsedEvidence.hosts.map((host) => (
                        <option key={host} value={host}>
                          {host}
                        </option>
                      ))}
                    </select>
                  )}
                </>
              )}

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={handleResetFilters}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset Filters
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Main Content Area: Artifact Rail / Fullscreen Collapsible Sidebar + Spacious Active Viewer */}
      <div className={`relative flex flex-1 min-w-0 ${isFullscreen ? 'min-h-0 overflow-hidden' : ''}`}>
        {/* Artifact Rail: collapsible across all viewports in fullscreen, desktop rail inline */}
        {showDesktopRail && (!isFullscreen || showFullscreenSidebar) && (
          <>
            {isFullscreen && (
              <div
                aria-hidden="true"
                onClick={() => setShowFullscreenSidebar(false)}
                className="lg:hidden absolute inset-0 z-10 bg-slate-950/50"
              />
            )}
            <div
              ref={railScrollRef}
              role="tablist"
              aria-label="Forensic artifacts"
              data-fullscreen-evidence-sidebar={isFullscreen ? 'true' : undefined}
              onScroll={(e) => {
                savedRailScrollTopRef.current = e.currentTarget.scrollTop;
              }}
              className={
                isFullscreen
                  ? 'max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-20 max-lg:w-72 max-lg:max-w-[85vw] max-lg:shadow-2xl lg:relative lg:w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 p-2 space-y-1 overflow-y-auto overscroll-contain h-full'
                  : 'hidden md:block md:w-56 lg:w-60 shrink-0 border-r border-slate-200 dark:border-slate-800/90 bg-slate-50/80 dark:bg-slate-950/50 p-2 space-y-1 overflow-y-auto overscroll-y-contain max-h-[66vh] lg:max-h-[calc(100vh-13.75rem)]'
              }
            >
              {visibleArtifacts.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500 dark:text-slate-400">
                  No bookmarked artifacts yet.
                </div>
              ) : (
                visibleArtifacts.map((item) => renderArtifactItem(item, false))
              )}
            </div>
          </>
        )}

        {/* Active Artifact Detail Viewer */}
        {activeArtifact && parsedEvidence && (
          <div className={`flex-1 flex flex-col min-w-0 ${isFullscreen ? 'min-h-0 h-full' : ''}`}>
            {/* Compact Single-Line Artifact Context Strip */}
            <div
              className={`px-3.5 py-2 border-b border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0 ${
                isFullscreen ? 'bg-slate-50 dark:bg-slate-900' : 'bg-slate-50/70 dark:bg-slate-900/40'
              }`}
            >
              <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">{activeArtifact.label}</span>
                <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                <span className="font-mono text-slate-600 dark:text-slate-400">{activeArtifact.category}</span>
                {activeArtifact.sourceDevice && (
                  <>
                    <span aria-hidden="true" className="text-slate-400 dark:text-slate-600 hidden sm:inline">·</span>
                    <span className="font-mono text-slate-700 dark:text-slate-300 hidden sm:inline">
                      {activeArtifact.sourceDevice}
                    </span>
                  </>
                )}
                {activeArtifact.timezone && (
                  <>
                    <span aria-hidden="true" className="text-slate-400 dark:text-slate-600 hidden lg:inline">·</span>
                    <span className="font-mono text-slate-600 dark:text-slate-400 hidden lg:inline">
                      {activeArtifact.timezone}
                    </span>
                  </>
                )}
                <span aria-hidden="true" className="text-slate-400 dark:text-slate-600 hidden xl:inline">·</span>
                <span className="text-slate-600 dark:text-slate-400 hidden xl:inline">{formatLabel}</span>
              </div>

              <div className="flex items-center gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                {totalMarkedAcrossAll > 0 && (
                  <span className="text-amber-700 dark:text-amber-300">
                    {totalMarkedAcrossAll} marked
                  </span>
                )}
                {isActiveBookmarked && (
                  <Bookmark
                    aria-label="Artifact bookmarked"
                    className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400 fill-amber-500 dark:fill-amber-400"
                  />
                )}
                <span>{countSummary}</span>
                {hasActiveFilters && !showSettingsDrawer && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-sans font-medium"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>

            {/* Evidence Viewer Surface (vertical & horizontal scroll position preserved per artifact) */}
            <div
              ref={scrollContainerRef}
              data-evidence-scroll-surface="true"
              onScroll={(e) => {
                if (activeArtifact) {
                  savedScrollPositions.current[activeArtifact.id] = {
                    top: e.currentTarget.scrollTop,
                    left: e.currentTarget.scrollLeft,
                  };
                }
              }}
              className={`bg-white dark:bg-slate-950 overflow-x-auto overflow-y-auto overscroll-contain ${viewerMaxHeightClass}`}
            >
              {activeViewMode === 'raw' || parsedEvidence.format === 'raw' ? (
                <RawEvidenceRenderer
                  artifactId={activeArtifact.id}
                  lines={filteredRawLines}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                />
              ) : parsedEvidence.format === 'syslog' ? (
                <SyslogRenderer
                  artifactId={activeArtifact.id}
                  data={parsedEvidence}
                  entries={filteredSyslogEntries}
                  markedSet={activeMarkedSet}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  cardMode={effectiveCardMode}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                  sectionState={activeSectionState}
                  onSectionStateChange={handleActiveSectionStateChange}
                />
              ) : parsedEvidence.format === 'config' ? (
                <ConfigRenderer
                  artifactId={activeArtifact.id}
                  data={parsedEvidence}
                  markedSet={activeMarkedSet}
                  showMarkedOnly={showMarkedOnly}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                  sectionState={activeSectionState}
                  onSectionStateChange={handleActiveSectionStateChange}
                />
              ) : parsedEvidence.format === 'firewall' ? (
                <FirewallRenderer
                  artifactId={activeArtifact.id}
                  data={parsedEvidence}
                  rules={filteredFirewallRules}
                  markedSet={activeMarkedSet}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  cardMode={effectiveCardMode}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                />
              ) : parsedEvidence.format === 'pcap' ? (
                <PcapRenderer
                  artifactId={activeArtifact.id}
                  packets={filteredPackets}
                  markedSet={activeMarkedSet}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  cardMode={effectiveCardMode}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                  sectionState={activeSectionState}
                  onSectionStateChange={handleActiveSectionStateChange}
                />
              ) : parsedEvidence.format === 'json' ? (
                <JsonRenderer
                  data={parsedEvidence}
                  searchQuery={searchQuery}
                  fontSize={fontSize}
                  sectionState={activeSectionState}
                  onSectionStateChange={handleActiveSectionStateChange}
                />
              ) : parsedEvidence.format === 'yaml' ? (
                <YamlRenderer
                  artifactId={activeArtifact.id}
                  data={parsedEvidence}
                  markedSet={activeMarkedSet}
                  showMarkedOnly={showMarkedOnly}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                  sectionState={activeSectionState}
                  onSectionStateChange={handleActiveSectionStateChange}
                />
              ) : (
                <GenericTableRenderer
                  artifactId={activeArtifact.id}
                  headers={parsedEvidence.headers}
                  rows={filteredTableRows}
                  markedSet={activeMarkedSet}
                  searchQuery={searchQuery}
                  activeMatchLine={
                    activeMatchLine ??
                    (citationHighlight?.artifactId === activeArtifact.id
                      ? citationHighlight.lineNumber
                      : null)
                  }
                  fontSize={fontSize}
                  wordWrap={wordWrap}
                  cardMode={effectiveCardMode}
                  copiedKey={copiedKey}
                  onToggleMarkLine={onToggleMarkLine}
                  onCopyText={handleCopyText}
                  onAskAboutLine={onAskGeminiAboutEvidence ? handleAskAboutLine : undefined}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );

  if (isFullscreen && typeof document !== 'undefined' && document.body) {
    return (
      <>
        <div
          data-evidence-fullscreen-placeholder="true"
          aria-hidden="true"
          className="min-h-[320px] rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/40"
        />
        {createPortal(explorerNode, document.body)}
      </>
    );
  }

  return explorerNode;
}
