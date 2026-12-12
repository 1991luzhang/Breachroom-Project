import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Bookmark,
  Bot,
  Check,
  Code2,
  Copy,
  FileText,
  Filter,
  LayoutList,
  Maximize2,
  Minimize2,
  RotateCcw,
  Search,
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
  const [citationHighlight, setCitationHighlight] = useState<{
    artifactId: string;
    lineNumber: number;
  } | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollPositions = useRef<Record<string, number>>({});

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

    // Restore saved scroll position for this artifact
    const id = activeArtifact?.id;
    if (id && scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = savedScrollPositions.current[id] ?? 0;
    }
  }, [activeArtifact?.id]);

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

  // Escape key exits fullscreen cleanly
  useEffect(() => {
    if (!isFullscreen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsFullscreen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isFullscreen]);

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
    [activeArtifact, onAskGeminiAboutEvidence, rawLines]
  );

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      showMarkedOnly ||
      hostnameFilter ||
      severityFilter ||
      facilityFilter ||
      protocolFilter ||
      actionFilter ||
      hostEndpointFilter ||
      sortOrder !== 'original'
  );

  const handleResetFilters = () => {
    soundFX.click();
    setSearchQuery('');
    setShowMarkedOnly(false);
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
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-6 text-sm text-slate-400">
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
        return `${rawLines.length} raw lines`;
      case 'yaml':
        return `${rawLines.length} lines`;
      case 'raw':
        return `${filteredRawLines.length} / ${rawLines.length} lines`;
    }
  })();

  const formatLabel = parsedEvidence ? getFormatDisplayLabel(parsedEvidence) : 'Plain Text';
  const isActiveBookmarked = activeArtifact ? bookmarkedIds.includes(activeArtifact.id) : false;

  const explorerShellClass = isFullscreen
    ? 'fixed inset-0 z-50 bg-slate-950 flex flex-col overflow-hidden'
    : 'bg-slate-900/95 border border-slate-800 rounded-xl overflow-hidden flex flex-col';

  const viewerMaxHeightClass = isFullscreen
    ? 'flex-1 min-h-0'
    : expanded
      ? 'max-h-[680px]'
      : 'max-h-[540px]';

  return (
    <section
      aria-label="Evidence Explorer"
      role={isFullscreen ? 'dialog' : 'region'}
      aria-modal={isFullscreen ? true : undefined}
      className={explorerShellClass}
    >
      {/* Top Explorer Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/90 shrink-0">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <h2 className="text-sm font-semibold text-slate-100">Evidence Explorer</h2>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums text-slate-300">
            {evidence.length} {evidence.length === 1 ? 'artifact' : 'artifacts'}
          </span>
          {totalMarkedAcrossAll > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-amber-300">
                {totalMarkedAcrossAll} marked {totalMarkedAcrossAll === 1 ? 'line' : 'lines'}
              </span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setShowBookmarkedOnly((v) => !v);
            }}
            aria-pressed={showBookmarkedOnly}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showBookmarkedOnly
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-slate-100'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            Bookmarked ({bookmarkedIds.length})
          </button>

          {onToggleExpanded && !isFullscreen && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onToggleExpanded();
              }}
              aria-label={expanded ? 'Collapse evidence workspace' : 'Expand evidence workspace'}
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
            >
              {expanded ? (
                <>
                  <Minimize2 className="w-3.5 h-3.5" />
                  Split View
                </>
              ) : (
                <>
                  <Maximize2 className="w-3.5 h-3.5" />
                  Expand
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setIsFullscreen((v) => !v);
            }}
            aria-label={isFullscreen ? 'Exit fullscreen view' : 'Open fullscreen view'}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              isFullscreen
                ? 'bg-sky-500/20 border-sky-500/60 text-sky-200 hover:bg-sky-500/30'
                : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300'
            }`}
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                Exit Fullscreen
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                Fullscreen
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Split: Artifact Selector + Active Viewer */}
      <div
        className={`grid grid-cols-1 md:grid-cols-12 min-w-0 ${
          isFullscreen ? 'flex-1 min-h-0' : ''
        }`}
      >
        {/* Artifact List */}
        <div
          role="tablist"
          aria-label="Forensic artifacts"
          className={`md:col-span-3 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950/60 p-2.5 space-y-1.5 overflow-y-auto ${
            isFullscreen ? 'max-h-[160px] md:max-h-none md:h-full' : 'max-h-[220px] md:max-h-[680px]'
          }`}
        >
          {visibleArtifacts.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-400">
              No bookmarked artifacts yet.
            </div>
          ) : (
            visibleArtifacts.map((item) => {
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
                    onSelectArtifact(item.id);
                  }}
                  className={`w-full text-left px-3 py-2.5 min-h-[44px] rounded-lg border transition-colors flex items-start justify-between gap-2 ${
                    isSelected
                      ? 'bg-sky-500/15 border-sky-500/60 text-slate-50'
                      : 'bg-slate-900/50 border-slate-800/80 text-slate-300 hover:bg-slate-900 hover:text-slate-100'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="text-xs font-semibold truncate">{item.label}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-slate-400">
                      <span className="truncate">{item.category}</span>
                      {item.sourceDevice && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate text-slate-300">{item.sourceDevice}</span>
                        </>
                      )}
                      {flaggedCount > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-300 tabular-nums">
                            {flaggedCount} marked
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  {isBookmarked && (
                    <Bookmark className="w-3.5 h-3.5 text-amber-400 fill-amber-400 shrink-0 mt-0.5" />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Active Artifact Detail Viewer */}
        {activeArtifact && parsedEvidence && (
          <div className={`md:col-span-9 flex flex-col min-w-0 ${isFullscreen ? 'min-h-0 h-full' : ''}`}>
            {/* Artifact Metadata & View Mode Bar */}
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 shrink-0">
              <div className="min-w-0 space-y-0.5">
                <h3 className="text-sm font-semibold text-slate-100 truncate">
                  {activeArtifact.label}
                </h3>
                <p className="text-xs text-slate-400 flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-slate-300">{activeArtifact.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>{formatLabel}</span>
                  {activeArtifact.sourceDevice && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-slate-300">{activeArtifact.sourceDevice}</span>
                    </>
                  )}
                  {activeArtifact.timezone && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">{activeArtifact.timezone}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{rawLines.length} lines</span>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {/* Formatted vs Raw View segmented control */}
                {supportsFormatted && (
                  <div
                    role="group"
                    aria-label="Evidence viewing mode"
                    className="inline-flex items-center p-0.5 bg-slate-950 border border-slate-800 rounded-lg"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        soundFX.click();
                        setActiveViewMode('formatted');
                      }}
                      aria-pressed={activeViewMode === 'formatted'}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        activeViewMode === 'formatted'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-100'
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
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[34px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                        activeViewMode === 'raw'
                          ? 'bg-sky-500/20 text-sky-200'
                          : 'text-slate-400 hover:text-slate-100'
                      }`}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                      Raw View
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onToggleBookmark(activeArtifact.id);
                  }}
                  aria-pressed={isActiveBookmarked}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    isActiveBookmarked
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-slate-100'
                  }`}
                >
                  <Bookmark
                    className={`w-3.5 h-3.5 ${isActiveBookmarked ? 'fill-amber-400' : ''}`}
                  />
                  {isActiveBookmarked ? 'Bookmarked' : 'Bookmark'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handleCopyText(`artifact-${activeArtifact.id}`, activeArtifact.content);
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedKey === `artifact-${activeArtifact.id}` ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy Artifact
                    </>
                  )}
                </button>

                {onAskGeminiAboutEvidence && (
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      onAskGeminiAboutEvidence({
                        artifactId: activeArtifact.id,
                        label: activeArtifact.label,
                        category: activeArtifact.category,
                        formatHint: activeArtifact.formatHint,
                        excerpt: activeArtifact.content.slice(0, 1200),
                      });
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[38px] text-xs font-medium bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-200 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Bot className="w-3.5 h-3.5 text-sky-300" />
                    Ask Gemini
                  </button>
                )}
              </div>
            </div>

            {/* Search, Navigation & Typography Controls Bar */}
            <div className="px-4 py-2.5 border-b border-slate-800/80 bg-slate-950/60 space-y-2 shrink-0">
              <div className="flex flex-wrap items-center gap-2">
                {/* Search with Prev / Next navigation */}
                <div className="relative flex-1 min-w-[200px]">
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
                    placeholder="Search lines, IPs, ports, hostnames, or indicators..."
                    aria-label="Search evidence lines"
                    className="w-full pl-8 pr-8 py-1.5 min-h-[38px] bg-slate-900 border border-slate-700/80 rounded-lg text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-500"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Clear search"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-100 p-1"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {searchQuery.trim() && (
                  <div className="inline-flex items-center gap-1 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 min-h-[38px]">
                    <span className="text-xs font-mono text-slate-300 tabular-nums px-1">
                      {matchingLines.length > 0
                        ? `${clampedMatchIndex + 1} / ${matchingLines.length} matches`
                        : '0 matches'}
                    </span>
                    <button
                      type="button"
                      onClick={() => navigateMatch('prev')}
                      disabled={matchingLines.length === 0}
                      aria-label="Previous search match"
                      className="p-1 rounded text-slate-300 hover:text-white disabled:opacity-40"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateMatch('next')}
                      disabled={matchingLines.length === 0}
                      aria-label="Next search match"
                      className="p-1 rounded text-slate-300 hover:text-white disabled:opacity-40"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {/* Display controls: Font size, Wrap, Table/Cards */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="Evidence font size"
                    className="inline-flex items-center bg-slate-900 border border-slate-800 rounded-lg p-0.5"
                  >
                    {([14, 15, 16] as EvidenceFontSize[]).map((size) => (
                      <button
                        key={size}
                        type="button"
                        onClick={() => setFontSize(size)}
                        aria-pressed={fontSize === size}
                        aria-label={`Set font size to ${size}px`}
                        className={`px-2 py-1 min-h-[32px] text-[11px] font-mono rounded-md transition-colors ${
                          fontSize === size
                            ? 'bg-slate-700 text-white'
                            : 'text-slate-400 hover:text-slate-200'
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
                        ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
                        : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    <WrapText className="w-3.5 h-3.5" />
                    Wrap
                  </button>

                  {isTabularFormat && (
                    <button
                      type="button"
                      onClick={() =>
                        setLayoutOverride(effectiveCardMode ? 'table' : 'cards')
                      }
                      aria-pressed={effectiveCardMode}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                        effectiveCardMode
                          ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
                          : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-slate-100'
                      }`}
                    >
                      <LayoutList className="w-3.5 h-3.5" />
                      {effectiveCardMode ? 'Table Layout' : 'Card Layout'}
                    </button>
                  )}
                </div>
              </div>

              {/* Field Filters, Sort, Marked Toggle & Reset Row */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setShowMarkedOnly((v) => !v);
                  }}
                  aria-pressed={showMarkedOnly}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    showMarkedOnly
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-slate-100'
                  }`}
                >
                  <Filter className="w-3.5 h-3.5" />
                  Marked ({activeMarkedSet.size})
                </button>

                {/* Syslog-specific filters & chronological sort */}
                {activeViewMode === 'formatted' && parsedEvidence.format === 'syslog' && (
                  <>
                    {parsedEvidence.hostnames.length > 0 && (
                      <select
                        aria-label="Filter by hostname"
                        value={hostnameFilter}
                        onChange={(e) => setHostnameFilter(e.target.value)}
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200"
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
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200"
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
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200"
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
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                          sortOrder !== 'original'
                            ? 'bg-sky-500/15 border-sky-500/50 text-sky-200'
                            : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-slate-100'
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
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200"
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
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200"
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
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200"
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
                        className="px-2.5 py-1.5 min-h-[36px] bg-slate-900 border border-slate-800 rounded-lg text-xs text-slate-200 max-w-[200px]"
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
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[36px] text-xs font-medium text-slate-300 hover:text-white bg-slate-900 border border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reset Filters
                  </button>
                )}

                <span className="ml-auto text-xs font-mono text-slate-400 tabular-nums">
                  {countSummary}
                </span>
              </div>
            </div>

            {/* Evidence Viewer Surface (scroll position preserved per artifact) */}
            <div
              ref={scrollContainerRef}
              onScroll={(e) => {
                if (activeArtifact) {
                  savedScrollPositions.current[activeArtifact.id] = e.currentTarget.scrollTop;
                }
              }}
              className={`bg-slate-950 overflow-x-auto overflow-y-auto ${viewerMaxHeightClass}`}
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
                />
              ) : parsedEvidence.format === 'json' ? (
                <JsonRenderer
                  data={parsedEvidence}
                  searchQuery={searchQuery}
                  fontSize={fontSize}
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
}
