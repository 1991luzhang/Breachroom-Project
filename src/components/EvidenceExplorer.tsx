import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  FileText,
  Filter,
  Flag,
  Maximize2,
  Minimize2,
  Search,
  Table as TableIcon,
  X,
} from 'lucide-react';
import type { DynamicEvidenceItem } from '../types/game';
import { soundFX } from '../utils/sound';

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
}

interface ParsedTableData {
  headers: string[];
  rows: Array<{ lineNumber: number; cells: string[]; raw: string }>;
}

function tryParseStructuredTable(lines: string[]): ParsedTableData | null {
  const nonEmpty = lines
    .map((raw, idx) => ({ raw, trimmed: raw.trim(), lineNumber: idx + 1 }))
    .filter((entry) => entry.trimmed.length > 0);
  if (nonEmpty.length < 3) return null;

  // Check pipe-delimited or tab-delimited or CSV-delimited rows
  for (const delimiter of ['|', '\t', ',']) {
    const splitCounts = nonEmpty.map((entry) =>
      entry.trimmed
        .split(delimiter)
        .map((c) => c.trim())
        .filter((c, i, arr) => !(delimiter === '|' && (i === 0 || i === arr.length - 1) && c === ''))
    );
    const colCount = splitCounts[0].length;
    if (colCount >= 3 && colCount <= 8) {
      const consistent = splitCounts.filter((cols) => cols.length === colCount).length;
      if (consistent / splitCounts.length >= 0.8) {
        const headers = splitCounts[0];
        const rows = nonEmpty.slice(1).map((entry, idx) => ({
          lineNumber: entry.lineNumber,
          cells:
            splitCounts[idx + 1].length === colCount
              ? splitCounts[idx + 1]
              : [...splitCounts[idx + 1], ...Array(Math.max(0, colCount - splitCounts[idx + 1].length)).fill('')].slice(0, colCount),
          raw: entry.raw,
        }));
        if (rows.length >= 2) {
          return { headers, rows };
        }
      }
    }
  }

  // Check key=value structured log entries (e.g., syslog/CEF/firewall logs)
  const kvRegex = /\b([a-zA-Z_][a-zA-Z0-9_.-]{1,20})=([^\s"']+|"[^"]*"|'[^']*')/g;
  const parsedMaps = nonEmpty.map((entry) => {
    const pairs: Record<string, string> = {};
    let m: RegExpExecArray | null;
    kvRegex.lastIndex = 0;
    while ((m = kvRegex.exec(entry.trimmed)) !== null) {
      pairs[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
    return { lineNumber: entry.lineNumber, raw: entry.raw, pairs };
  });
  const kvLines = parsedMaps.filter((item) => Object.keys(item.pairs).length >= 3);
  if (kvLines.length >= 3 && kvLines.length / nonEmpty.length >= 0.7) {
    const keyFreq = new Map<string, number>();
    for (const item of kvLines) {
      for (const key of Object.keys(item.pairs)) {
        keyFreq.set(key, (keyFreq.get(key) ?? 0) + 1);
      }
    }
    const headers = Array.from(keyFreq.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([k]) => k);
    if (headers.length >= 3) {
      return {
        headers,
        rows: kvLines.map((item) => ({
          lineNumber: item.lineNumber,
          cells: headers.map((h) => item.pairs[h] ?? '—'),
          raw: item.raw,
        })),
      };
    }
  }

  return null;
}

function renderHighlightedText(text: string, query: string) {
  const trimmed = query.trim();
  if (!trimmed) return text;
  const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const regex = new RegExp(`(${escaped})`, 'gi');
  const parts = text.split(regex);
  if (parts.length === 1) return text;

  return parts.map((part, idx) =>
    part.toLowerCase() === trimmed.toLowerCase() ? (
      <mark
        key={`hl-${idx}`}
        className="bg-sky-500/30 text-sky-100 rounded-xs px-0.5"
      >
        {part}
      </mark>
    ) : (
      <span key={`tx-${idx}`}>{part}</span>
    )
  );
}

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
}: EvidenceExplorerProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [showMarkedOnly, setShowMarkedOnly] = useState(false);
  const [showBookmarkedOnly, setShowBookmarkedOnly] = useState(false);
  const [viewMode, setViewMode] = useState<'raw' | 'table'>('raw');
  const [copiedId, setCopiedId] = useState<string | null>(null);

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

  useEffect(() => {
    setViewMode('raw');
    setShowMarkedOnly(false);
  }, [activeArtifact?.id]);

  const lines = useMemo(
    () => (activeArtifact ? activeArtifact.content.split(/\r?\n/) : []),
    [activeArtifact]
  );

  const parsedTable = useMemo(() => tryParseStructuredTable(lines), [lines]);

  const activeMarkedSet = useMemo(() => {
    if (!activeArtifact) return new Set<number>();
    return new Set<number>(markedLines[activeArtifact.id] ?? []);
  }, [activeArtifact, markedLines]);

  const filteredLines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return lines
      .map((content, idx) => ({
        lineNumber: idx + 1,
        content,
        isMarked: activeMarkedSet.has(idx + 1),
      }))
      .filter((entry) => {
        if (showMarkedOnly && !entry.isMarked) return false;
        if (q && !entry.content.toLowerCase().includes(q)) return false;
        return true;
      });
  }, [lines, searchQuery, showMarkedOnly, activeMarkedSet]);

  const filteredTableRows = useMemo(() => {
    if (!parsedTable) return [];
    const q = searchQuery.trim().toLowerCase();
    return parsedTable.rows.filter((row) => {
      if (showMarkedOnly && !activeMarkedSet.has(row.lineNumber)) return false;
      if (q && !row.raw.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [parsedTable, searchQuery, showMarkedOnly, activeMarkedSet]);

  const handleCopy = async () => {
    if (!activeArtifact) return;
    soundFX.click();
    try {
      await navigator.clipboard?.writeText(activeArtifact.content);
      setCopiedId(activeArtifact.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === activeArtifact.id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard may be unavailable in restricted frames
    }
  };

  if (evidence.length === 0) {
    return (
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-6 text-xs text-slate-400">
        No forensic artifacts available for this scenario.
      </div>
    );
  }

  const totalMarkedAcrossAll = Object.values(markedLines).reduce(
    (sum, list) => sum + list.length,
    0
  );

  return (
    <section
      aria-label="Evidence Explorer"
      className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden flex flex-col"
    >
      {/* Top explorer header */}
      <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-950/60">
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
                {totalMarkedAcrossAll} flagged {totalMarkedAcrossAll === 1 ? 'line' : 'lines'}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setShowBookmarkedOnly((v) => !v);
            }}
            aria-pressed={showBookmarkedOnly}
            className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              showBookmarkedOnly
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-slate-100'
            }`}
          >
            <Bookmark className="w-3.5 h-3.5" />
            Bookmarked ({bookmarkedIds.length})
          </button>

          {onToggleExpanded && (
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                onToggleExpanded();
              }}
              aria-label={expanded ? 'Collapse evidence workspace' : 'Expand evidence workspace'}
              className="hidden lg:inline-flex items-center gap-1.5 px-3 py-2 min-h-[36px] text-xs font-medium bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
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
        </div>
      </div>

      {/* Main split: artifact selector + active viewer */}
      <div className="grid grid-cols-1 md:grid-cols-12 min-w-0">
        {/* Artifact list */}
        <div
          role="tablist"
          aria-label="Forensic artifacts"
          className="md:col-span-4 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-950/40 p-2.5 space-y-1.5 max-h-[260px] md:max-h-[560px] overflow-y-auto"
        >
          {visibleArtifacts.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">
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
                      ? 'bg-sky-500/15 border-sky-500/60 text-slate-100'
                      : 'bg-slate-900/50 border-slate-800/80 text-slate-300 hover:bg-slate-900 hover:text-slate-100'
                  }`}
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5">
                      <FileText className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="text-xs font-semibold truncate">{item.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-slate-400">
                      <span className="truncate">{item.category}</span>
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

        {/* Active artifact detail viewer */}
        {activeArtifact && (
          <div className="md:col-span-8 flex flex-col min-w-0">
            {/* Artifact metadata & action bar */}
            <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-slate-100 truncate">
                  {activeArtifact.label}
                </h3>
                <p className="text-xs font-mono text-slate-400">
                  {activeArtifact.category} · {lines.length} {lines.length === 1 ? 'line' : 'lines'} · Click any line flag to mark suspicious entries
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {parsedTable && (
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setViewMode((m) => (m === 'raw' ? 'table' : 'raw'));
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                      viewMode === 'table'
                        ? 'bg-sky-500/15 border-sky-500/60 text-sky-300'
                        : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-slate-100'
                    }`}
                  >
                    <TableIcon className="w-3.5 h-3.5" />
                    {viewMode === 'table' ? 'Raw Log' : 'Table View'}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    onToggleBookmark(activeArtifact.id);
                  }}
                  aria-pressed={bookmarkedIds.includes(activeArtifact.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    bookmarkedIds.includes(activeArtifact.id)
                      ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-slate-100'
                  }`}
                >
                  <Bookmark
                    className={`w-3.5 h-3.5 ${
                      bookmarkedIds.includes(activeArtifact.id) ? 'fill-amber-400' : ''
                    }`}
                  />
                  {bookmarkedIds.includes(activeArtifact.id) ? 'Bookmarked' : 'Bookmark'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void handleCopy();
                  }}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] text-xs font-medium bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedId === activeArtifact.id ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      Copy
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Search & filter controls */}
            <div className="px-4 py-2.5 border-b border-slate-800/80 bg-slate-950/30 flex flex-wrap items-center gap-2.5">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search lines, IPs, ports, or indicators..."
                  aria-label="Search evidence lines"
                  className="w-full pl-8 pr-8 py-1.5 min-h-[36px] bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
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
                    : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-slate-100'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                Marked ({activeMarkedSet.size})
              </button>

              <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                {viewMode === 'table' && parsedTable
                  ? `${filteredTableRows.length} / ${parsedTable.rows.length} rows`
                  : `${filteredLines.length} / ${lines.length} lines`}
              </span>
            </div>

            {/* Viewer surface (strict horizontal overflow containment) */}
            <div className="bg-slate-950 overflow-x-auto max-h-[440px] overflow-y-auto">
              {viewMode === 'table' && parsedTable ? (
                <table className="w-full text-left border-collapse text-xs font-mono">
                  <thead className="sticky top-0 bg-slate-900 border-b border-slate-800 text-slate-300">
                    <tr>
                      <th className="py-2 px-2.5 w-10 text-center text-slate-500">Flag</th>
                      <th className="py-2 px-2 w-10 text-right text-slate-500">#</th>
                      {parsedTable.headers.map((header, idx) => (
                        <th key={`th-${idx}-${header}`} className="py-2 px-3 font-semibold whitespace-nowrap">
                          {header}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-900">
                    {filteredTableRows.length === 0 ? (
                      <tr>
                        <td
                          colSpan={parsedTable.headers.length + 2}
                          className="py-6 px-4 text-center text-slate-500"
                        >
                          No rows match the current filter.
                        </td>
                      </tr>
                    ) : (
                      filteredTableRows.map((row) => {
                        const isMarked = activeMarkedSet.has(row.lineNumber);
                        return (
                          <tr
                            key={`row-${row.lineNumber}`}
                            className={
                              isMarked
                                ? 'bg-amber-500/10 text-amber-100'
                                : 'text-slate-200 hover:bg-slate-900/60'
                            }
                          >
                            <td className="py-1.5 px-2 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  soundFX.click();
                                  onToggleMarkLine(activeArtifact.id, row.lineNumber);
                                }}
                                aria-label={
                                  isMarked
                                    ? `Unmark line ${row.lineNumber}`
                                    : `Mark line ${row.lineNumber} suspicious`
                                }
                                aria-pressed={isMarked}
                                className={`p-1.5 rounded transition-colors ${
                                  isMarked
                                    ? 'text-amber-400 hover:text-amber-300'
                                    : 'text-slate-600 hover:text-slate-300'
                                }`}
                              >
                                <Flag className={`w-3.5 h-3.5 ${isMarked ? 'fill-amber-400/40' : ''}`} />
                              </button>
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-500 tabular-nums select-none">
                              {row.lineNumber}
                            </td>
                            {row.cells.map((cell, cIdx) => (
                              <td key={`cell-${row.lineNumber}-${cIdx}`} className="py-1.5 px-3 whitespace-nowrap">
                                {renderHighlightedText(cell, searchQuery)}
                              </td>
                            ))}
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              ) : (
                <div className="divide-y divide-slate-900/60 font-mono text-xs">
                  {filteredLines.length === 0 ? (
                    <div className="py-8 px-4 text-center text-slate-500">
                      No lines match the current filter.
                    </div>
                  ) : (
                    filteredLines.map((entry) => (
                      <div
                        key={`line-${activeArtifact.id}-${entry.lineNumber}`}
                        className={`flex items-start gap-2 px-2.5 py-1 leading-relaxed transition-colors ${
                          entry.isMarked
                            ? 'bg-amber-500/10 text-amber-100'
                            : 'text-slate-200 hover:bg-slate-900/50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            soundFX.click();
                            onToggleMarkLine(activeArtifact.id, entry.lineNumber);
                          }}
                          aria-label={
                            entry.isMarked
                              ? `Unmark line ${entry.lineNumber}`
                              : `Mark line ${entry.lineNumber} suspicious`
                          }
                          aria-pressed={entry.isMarked}
                          title={entry.isMarked ? 'Remove suspicious mark' : 'Mark line suspicious'}
                          className={`mt-0.5 p-1 rounded shrink-0 transition-colors ${
                            entry.isMarked
                              ? 'text-amber-400 hover:text-amber-300'
                              : 'text-slate-600 hover:text-slate-300'
                          }`}
                        >
                          <Flag className={`w-3 h-3 ${entry.isMarked ? 'fill-amber-400/40' : ''}`} />
                        </button>
                        <span className="w-8 text-right text-slate-600 select-none shrink-0 tabular-nums">
                          {entry.lineNumber}
                        </span>
                        <span className="whitespace-pre-wrap break-all flex-1 min-w-0">
                          {renderHighlightedText(entry.content || ' ', searchQuery)}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
