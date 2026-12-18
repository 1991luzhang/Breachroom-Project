import { useState, type ReactNode } from 'react';
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Flag,
} from 'lucide-react';
import type {
  ConfigLine,
  LogSeverityLevel,
  ParsedConfigData,
  ParsedFirewallData,
  ParsedGenericTableData,
  ParsedJsonData,
  ParsedPcapData,
  ParsedSyslogData,
  ParsedYamlData,
  YamlNode,
} from '../../utils/evidenceParser';
import { soundFX } from '../../utils/sound';

export type EvidenceFontSize = 14 | 15 | 16;

export const FONT_SIZE_CLASS: Record<EvidenceFontSize, string> = {
  14: 'text-[14px] leading-[1.65]',
  15: 'text-[15px] leading-[1.68]',
  16: 'text-[16px] leading-[1.7]',
};

export function renderSearchHighlighted(
  text: string,
  query: string,
  isActiveLine = false
): ReactNode {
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
        className={
          isActiveLine
            ? 'bg-amber-300 dark:bg-amber-400/90 text-slate-950 rounded-xs px-0.5 font-semibold'
            : 'bg-sky-200/80 dark:bg-sky-400/30 text-sky-950 dark:text-sky-100 rounded-xs px-0.5'
        }
      >
        {part}
      </mark>
    ) : (
      <span key={`tx-${idx}`}>{part}</span>
    )
  );
}

export function getSeverityTextClass(severity: LogSeverityLevel | null): string {
  switch (severity) {
    case 'emergency':
    case 'alert':
    case 'critical':
      return 'text-rose-700 dark:text-rose-300 font-semibold';
    case 'error':
      return 'text-red-700 dark:text-red-300 font-medium';
    case 'warning':
      return 'text-amber-700 dark:text-amber-300 font-medium';
    case 'notice':
      return 'text-sky-700 dark:text-sky-300';
    case 'info':
      return 'text-slate-700 dark:text-slate-300';
    case 'debug':
      return 'text-slate-500 dark:text-slate-400';
    default:
      return 'text-slate-500 dark:text-slate-400';
  }
}

export function getFirewallActionClass(action: 'permit' | 'deny' | 'other'): string {
  if (action === 'permit') return 'text-emerald-700 dark:text-emerald-300 font-semibold';
  if (action === 'deny') return 'text-rose-700 dark:text-rose-300 font-semibold';
  return 'text-slate-800 dark:text-slate-200 font-medium';
}

interface SharedRowActionsProps {
  artifactId: string;
  lineNumber: number;
  rawText: string;
  isMarked: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
}

function LineActionButtons({
  artifactId,
  lineNumber,
  rawText,
  isMarked,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
}: SharedRowActionsProps) {
  const copyKey = `line-${artifactId}-${lineNumber}`;
  const isCopied = copiedKey === copyKey;
  return (
    <div className="inline-flex items-center gap-0.5 shrink-0">
      <button
        type="button"
        onClick={() => {
          soundFX.click();
          onToggleMarkLine(artifactId, lineNumber);
        }}
        aria-label={isMarked ? `Unmark line ${lineNumber}` : `Mark line ${lineNumber} suspicious`}
        aria-pressed={isMarked}
        title={isMarked ? 'Remove mark' : 'Mark line'}
        className={`p-1.5 rounded transition-colors ${
          isMarked
            ? 'text-amber-600 dark:text-amber-400 hover:text-amber-700 dark:hover:text-amber-300'
            : 'text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
        }`}
      >
        <Flag className={`w-3.5 h-3.5 ${isMarked ? 'fill-amber-500/30 dark:fill-amber-400/40' : ''}`} />
      </button>
      <button
        type="button"
        onClick={() => onCopyText(copyKey, rawText)}
        aria-label={`Copy line ${lineNumber}`}
        title={`Copy line ${lineNumber}`}
        className="p-1.5 rounded text-slate-400 dark:text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 transition-colors"
      >
        {isCopied ? (
          <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
        ) : (
          <Copy className="w-3.5 h-3.5" />
        )}
      </button>
      {onAskAboutLine && (
        <button
          type="button"
          onClick={() => {
            soundFX.click();
            onAskAboutLine(lineNumber, rawText);
          }}
          aria-label={`Ask AI Assistant about line ${lineNumber}`}
          title={`Ask AI Assistant about line ${lineNumber}`}
          className="p-1.5 rounded text-slate-400 dark:text-slate-500 hover:text-sky-700 dark:hover:text-sky-300 transition-colors"
        >
          <Bot className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. Syslog & Security Log Renderer (Desktop Table + Mobile Expandable Cards)
// ---------------------------------------------------------------------------
interface SyslogRendererProps {
  artifactId: string;
  data: ParsedSyslogData;
  entries: ParsedSyslogData['entries'];
  markedSet: Set<number>;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  cardMode: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
  sectionState?: Record<string, boolean>;
  onSectionStateChange?: (next: Record<string, boolean>) => void;
}

export function SyslogRenderer({
  artifactId,
  data,
  entries,
  markedSet,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  cardMode,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
  sectionState,
  onSectionStateChange,
}: SyslogRendererProps) {
  const [internalExpandedIds, setInternalExpandedIds] = useState<Record<string, boolean>>({});
  const expandedIds = sectionState ?? internalExpandedIds;
  const toggleRow = (id: string) => {
    const next = { ...expandedIds, [id]: !expandedIds[id] };
    if (onSectionStateChange) {
      onSectionStateChange(next);
    } else {
      setInternalExpandedIds(next);
    }
  };

  if (entries.length === 0) {
    return (
      <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        No log entries match the active filters.
      </div>
    );
  }

  const fontCls = FONT_SIZE_CLASS[fontSize];
  const { hasTimestamp, hasHostname, hasSeverity, hasFacility, hasEventType } = data.columns;

  const renderCards = () => (
    <div className={`divide-y divide-slate-200 dark:divide-slate-800/80 font-mono ${fontCls}`}>
      {entries.map((entry, idx) => {
        const isMarked = markedSet.has(entry.lineNumber);
        const isActiveMatch = activeMatchLine === entry.lineNumber;
        const isLongOrMultiline = entry.continuationLines.length > 0 || entry.message.length > 140;
        const isExpanded = Boolean(expandedIds[entry.id]);

        return (
          <div
            key={entry.id}
            data-evidence-line={entry.lineNumber}
            className={`px-4 py-3 transition-colors ${
              isActiveMatch
                ? 'bg-sky-100/80 dark:bg-sky-500/15'
                : isMarked
                  ? 'bg-amber-50 dark:bg-amber-500/10'
                  : idx % 2 === 1
                    ? 'bg-slate-50/80 dark:bg-slate-900/40'
                    : 'bg-white dark:bg-slate-950'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400 min-w-0">
                <span className="tabular-nums text-slate-500">L{entry.lineNumber}</span>
                {entry.timestamp && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-700 dark:text-slate-300 tabular-nums">
                      {renderSearchHighlighted(entry.timestamp, searchQuery, isActiveMatch)}
                    </span>
                  </>
                )}
                {entry.severity && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className={getSeverityTextClass(entry.severity)}>
                      {entry.severityRaw || entry.severity.toUpperCase()}
                    </span>
                  </>
                )}
                {entry.hostname && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-800 dark:text-slate-200">
                      {renderSearchHighlighted(entry.hostname, searchQuery, isActiveMatch)}
                    </span>
                  </>
                )}
                {entry.facility && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-600 dark:text-slate-400">{entry.facility}</span>
                  </>
                )}
                {entry.eventType && entry.eventType !== entry.facility && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-700 dark:text-slate-300">{entry.eventType}</span>
                  </>
                )}
              </div>

              <LineActionButtons
                artifactId={artifactId}
                lineNumber={entry.lineNumber}
                rawText={entry.raw}
                isMarked={isMarked}
                copiedKey={copiedKey}
                onToggleMarkLine={onToggleMarkLine}
                onCopyText={onCopyText}
                onAskAboutLine={onAskAboutLine}
              />
            </div>

            <div
              className={`mt-2 text-slate-900 dark:text-slate-100 ${
                wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
              }`}
            >
              {isLongOrMultiline && !isExpanded
                ? renderSearchHighlighted(
                    entry.message.length > 180
                      ? `${entry.message.slice(0, 180)}…`
                      : entry.message,
                    searchQuery,
                    isActiveMatch
                  )
                : renderSearchHighlighted(entry.message, searchQuery, isActiveMatch)}
            </div>

            {isLongOrMultiline && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={() => toggleRow(entry.id)}
                  aria-expanded={isExpanded}
                  className="inline-flex items-center gap-1 text-xs font-sans font-medium text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 min-h-[32px]"
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  {isExpanded
                    ? 'Hide details'
                    : entry.continuationLines.length > 0
                      ? `Expand multiline entry (+${entry.continuationLines.length} lines)`
                      : 'Expand full message'}
                </button>
                {isExpanded && entry.continuationLines.length > 0 && (
                  <pre className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words overflow-x-auto">
                    {renderSearchHighlighted(
                      entry.continuationLines.join('\n'),
                      searchQuery,
                      isActiveMatch
                    )}
                  </pre>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  if (cardMode) {
    return renderCards();
  }

  return (
    <table className={`w-full text-left border-collapse font-mono ${fontCls}`}>
          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700/80 text-xs font-sans text-slate-700 dark:text-slate-300">
            <tr>
              <th className="py-2.5 px-3 w-20 text-left font-medium text-slate-600 dark:text-slate-400">Actions</th>
              <th className="py-2.5 px-2.5 w-12 text-right font-medium text-slate-600 dark:text-slate-400">Line</th>
              {hasTimestamp && <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Timestamp</th>}
              {hasHostname && <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Hostname</th>}
              {hasSeverity && <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Severity</th>}
              {hasFacility && <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Facility</th>}
              {hasEventType && <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Event Type</th>}
              <th className="py-2.5 px-3.5 font-medium">Message</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {entries.map((entry, idx) => {
              const isMarked = markedSet.has(entry.lineNumber);
              const isActiveMatch = activeMatchLine === entry.lineNumber;
              const isExpandable = entry.continuationLines.length > 0 || entry.message.length > 150;
              const isExpanded = Boolean(expandedIds[entry.id]);

              return (
                <tr
                  key={entry.id}
                  data-evidence-line={entry.lineNumber}
                  className={`align-top transition-colors ${
                    isActiveMatch
                      ? 'bg-sky-100/80 dark:bg-sky-500/15 text-slate-950 dark:text-slate-50'
                      : isMarked
                        ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-50'
                        : idx % 2 === 1
                          ? 'bg-slate-50/70 dark:bg-slate-900/45 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                          : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <td className="py-2 px-2.5 whitespace-nowrap">
                    <LineActionButtons
                      artifactId={artifactId}
                      lineNumber={entry.lineNumber}
                      rawText={entry.raw}
                      isMarked={isMarked}
                      copiedKey={copiedKey}
                      onToggleMarkLine={onToggleMarkLine}
                      onCopyText={onCopyText}
                      onAskAboutLine={onAskAboutLine}
                    />
                  </td>
                  <td className="py-2.5 px-2.5 text-right text-slate-500 tabular-nums select-none whitespace-nowrap">
                    {entry.lineNumber}
                  </td>
                  {hasTimestamp && (
                    <td className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                      {entry.timestamp
                        ? renderSearchHighlighted(entry.timestamp, searchQuery, isActiveMatch)
                        : '—'}
                    </td>
                  )}
                  {hasHostname && (
                    <td className="py-2.5 px-3.5 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                      {entry.hostname
                        ? renderSearchHighlighted(entry.hostname, searchQuery, isActiveMatch)
                        : '—'}
                    </td>
                  )}
                  {hasSeverity && (
                    <td className={`py-2.5 px-3.5 whitespace-nowrap ${getSeverityTextClass(entry.severity)}`}>
                      {entry.severityRaw || (entry.severity ? entry.severity.toUpperCase() : '—')}
                    </td>
                  )}
                  {hasFacility && (
                    <td className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {entry.facility
                        ? renderSearchHighlighted(entry.facility, searchQuery, isActiveMatch)
                        : '—'}
                    </td>
                  )}
                  {hasEventType && (
                    <td className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300 whitespace-nowrap">
                      {entry.eventType
                        ? renderSearchHighlighted(entry.eventType, searchQuery, isActiveMatch)
                        : '—'}
                    </td>
                  )}
                  <td className="py-2.5 px-3.5 min-w-[280px]">
                    <div className="flex items-start gap-2">
                      {isExpandable && (
                        <button
                          type="button"
                          onClick={() => toggleRow(entry.id)}
                          aria-expanded={isExpanded}
                          aria-label={isExpanded ? `Collapse row ${entry.lineNumber}` : `Expand row ${entry.lineNumber}`}
                          className="mt-0.5 p-0.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
                        >
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      <div className="min-w-0 flex-1">
                        <div
                          className={
                            wordWrap
                              ? 'whitespace-pre-wrap break-words'
                              : isExpanded
                                ? 'whitespace-pre-wrap break-words'
                                : 'whitespace-pre'
                          }
                        >
                          {isExpandable && !isExpanded && entry.message.length > 150
                            ? renderSearchHighlighted(
                                `${entry.message.slice(0, 150)}…`,
                                searchQuery,
                                isActiveMatch
                              )
                            : renderSearchHighlighted(entry.message, searchQuery, isActiveMatch)}
                        </div>
                        {entry.continuationLines.length > 0 && !isExpanded && (
                          <button
                            type="button"
                            onClick={() => toggleRow(entry.id)}
                            className="mt-1 text-xs font-sans text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300"
                          >
                            +{entry.continuationLines.length} continuation{' '}
                            {entry.continuationLines.length === 1 ? 'line' : 'lines'}
                          </button>
                        )}
                        {isExpanded && entry.continuationLines.length > 0 && (
                          <pre className="mt-2 p-2.5 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
                            {renderSearchHighlighted(
                              entry.continuationLines.join('\n'),
                              searchQuery,
                              isActiveMatch
                            )}
                          </pre>
                        )}
                      </div>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------
// 2. Network Device Configuration Renderer (Vendor Syntax + Collapsible Sections)
// ---------------------------------------------------------------------------
function renderConfigLineSyntax(
  line: ConfigLine,
  searchQuery: string,
  isActiveMatch: boolean
): ReactNode {
  if (searchQuery.trim()) {
    return renderSearchHighlighted(line.raw || ' ', searchQuery, isActiveMatch);
  }
  if (line.isBlank) return ' ';
  if (line.isComment) {
    return <span className="text-slate-500 italic">{line.raw}</span>;
  }

  const leadingSpaces = line.raw.slice(0, line.indent);
  const body = line.raw.slice(line.indent);

  // Subtle vendor-aware styling that preserves whole command phrases intact
  if (/^(?:interface|router|ip\s+access-list|ipv6\s+access-list|line\s+|vlan\s+|policy-map|class-map|object-group|table\s+|chain\s+)\b/i.test(body)) {
    return (
      <>
        {leadingSpaces}
        <span className="text-sky-700 dark:text-sky-300 font-medium">{body}</span>
      </>
    );
  }

  if (/^(?:no\s+|shutdown\b)/i.test(body)) {
    return (
      <>
        {leadingSpaces}
        <span className="text-amber-700 dark:text-amber-300/90">{body}</span>
      </>
    );
  }

  if (/^(?:permit\b|\d+\s+permit\b|accept\b)/i.test(body)) {
    return (
      <>
        {leadingSpaces}
        <span className="text-emerald-700 dark:text-emerald-300">{body}</span>
      </>
    );
  }

  if (/^(?:deny\b|\d+\s+deny\b|drop\b|reject\b)/i.test(body)) {
    return (
      <>
        {leadingSpaces}
        <span className="text-rose-700 dark:text-rose-300">{body}</span>
      </>
    );
  }

  if (/^(?:aaa\b|tacacs|radius|snmp-server|ntp\b|logging\b|crypto\b|username\b|enable\b|hostname\b|ip\s+route\b|set\s+)/i.test(body)) {
    return (
      <>
        {leadingSpaces}
        <span className="text-slate-900 dark:text-slate-100">{body}</span>
      </>
    );
  }

  return (
    <>
      {leadingSpaces}
      <span className="text-slate-800 dark:text-slate-200">{body}</span>
    </>
  );
}

interface ConfigRendererProps {
  artifactId: string;
  data: ParsedConfigData;
  markedSet: Set<number>;
  showMarkedOnly: boolean;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
  sectionState?: Record<string, boolean>;
  onSectionStateChange?: (next: Record<string, boolean>) => void;
}

export function ConfigRenderer({
  artifactId,
  data,
  markedSet,
  showMarkedOnly,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
  sectionState,
  onSectionStateChange,
}: ConfigRendererProps) {
  const [internalCollapsedSections, setInternalCollapsedSections] = useState<Record<string, boolean>>({});
  const collapsedSections = sectionState ?? internalCollapsedSections;
  const setCollapsedSections = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>)
  ) => {
    const next = typeof updater === 'function' ? updater(collapsedSections) : updater;
    if (onSectionStateChange) {
      onSectionStateChange(next);
    } else {
      setInternalCollapsedSections(next);
    }
  };
  const q = searchQuery.trim().toLowerCase();
  const fontCls = FONT_SIZE_CLASS[fontSize];

  const filteredSections = data.sections
    .map((sec) => {
      const visibleLines = sec.lines.filter((line) => {
        if (showMarkedOnly && !markedSet.has(line.lineNumber)) return false;
        if (q && !line.raw.toLowerCase().includes(q)) return false;
        return true;
      });
      return { ...sec, visibleLines };
    })
    .filter((sec) => sec.visibleLines.length > 0);

  if (filteredSections.length === 0) {
    return (
      <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        No configuration lines match the active filters.
      </div>
    );
  }

  const allCollapsed = filteredSections.every((s) => collapsedSections[s.id]);

  return (
    <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
      {/* Section controls strip */}
      <div className="px-4 py-2 bg-slate-100 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-slate-400">
        <span>
          {data.vendor} · {filteredSections.length}{' '}
          {filteredSections.length === 1 ? 'section' : 'sections'}
        </span>
        <button
          type="button"
          onClick={() => {
            soundFX.click();
            if (allCollapsed) {
              setCollapsedSections({});
            } else {
              const next: Record<string, boolean> = {};
              for (const sec of filteredSections) next[sec.id] = true;
              setCollapsedSections(next);
            }
          }}
          className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium transition-colors"
        >
          {allCollapsed ? 'Expand All Sections' : 'Collapse All Sections'}
        </button>
      </div>

      {filteredSections.map((sec) => {
        const isCollapsed = Boolean(collapsedSections[sec.id]) && !q && !showMarkedOnly;
        const sectionRaw = sec.lines.map((l) => l.raw).join('\n');
        const sectionCopyKey = `sec-${sec.id}`;

        return (
          <div key={sec.id} className="bg-white dark:bg-slate-950">
            <div className="px-4 py-2 bg-slate-100/90 dark:bg-slate-900/55 border-b border-slate-200 dark:border-slate-800/70 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  setCollapsedSections((prev) => ({ ...prev, [sec.id]: !prev[sec.id] }))
                }
                aria-expanded={!isCollapsed}
                className="flex items-center gap-2 text-left min-w-0 flex-1 py-0.5 text-slate-800 dark:text-slate-200 hover:text-slate-950 dark:hover:text-white"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                )}
                <span className="text-xs font-semibold truncate">{sec.title}</span>
                <span className="text-xs text-slate-500 font-mono shrink-0">
                  · {sec.category} · L{sec.startLine}–{sec.endLine}
                </span>
              </button>

              <button
                type="button"
                onClick={() => onCopyText(sectionCopyKey, sectionRaw)}
                aria-label={`Copy section ${sec.title}`}
                className="inline-flex items-center gap-1 px-2 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100 rounded transition-colors shrink-0"
              >
                {copiedKey === sectionCopyKey ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Section
                  </>
                )}
              </button>
            </div>

            {!isCollapsed && (
              <div className={`divide-y divide-slate-100 dark:divide-slate-900/60 font-mono ${fontCls}`}>
                {sec.visibleLines.map((line) => {
                  const isMarked = markedSet.has(line.lineNumber);
                  const isActiveMatch = activeMatchLine === line.lineNumber;
                  return (
                    <div
                      key={`cfg-${artifactId}-${line.lineNumber}`}
                      data-evidence-line={line.lineNumber}
                      className={`flex items-start gap-2.5 px-3 py-1 transition-colors ${
                        isActiveMatch
                          ? 'bg-sky-100/80 dark:bg-sky-500/15'
                          : isMarked
                            ? 'bg-amber-50 dark:bg-amber-500/10'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
                      }`}
                    >
                      <LineActionButtons
                        artifactId={artifactId}
                        lineNumber={line.lineNumber}
                        rawText={line.raw}
                        isMarked={isMarked}
                        copiedKey={copiedKey}
                        onToggleMarkLine={onToggleMarkLine}
                        onCopyText={onCopyText}
                        onAskAboutLine={onAskAboutLine}
                      />
                      <span className="w-9 text-right text-slate-500 select-none shrink-0 tabular-nums pt-0.5">
                        {line.lineNumber}
                      </span>
                      <span
                        className={`flex-1 min-w-0 pt-0.5 ${
                          wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
                        }`}
                      >
                        {renderConfigLineSyntax(line, searchQuery, isActiveMatch)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Firewall Rules & ACL Table Renderer (Preserves Strict Rule Order)
// ---------------------------------------------------------------------------
interface FirewallRendererProps {
  artifactId: string;
  data: ParsedFirewallData;
  rules: ParsedFirewallData['rules'];
  markedSet: Set<number>;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  cardMode: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
}

export function FirewallRenderer({
  artifactId,
  data,
  rules,
  markedSet,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  cardMode,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
}: FirewallRendererProps) {
  const fontCls = FONT_SIZE_CLASS[fontSize];

  const renderContextBanner = () =>
    data.contextLines.length > 0 ? (
      <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800/80 font-mono text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
        {data.contextLines.map((ctx) => (
          <div key={`fw-ctx-${ctx.lineNumber}`} className="flex gap-2">
            <span className="text-slate-500 tabular-nums select-none">L{ctx.lineNumber}</span>
            <span className="whitespace-pre-wrap break-words">{ctx.raw}</span>
          </div>
        ))}
      </div>
    ) : null;

  if (rules.length === 0) {
    return (
      <>
        {renderContextBanner()}
        <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
          No firewall rules match the active filters.
        </div>
      </>
    );
  }

  const renderCards = () => (
    <div className={`divide-y divide-slate-200 dark:divide-slate-800/80 font-mono ${fontCls}`}>
      {rules.map((rule, idx) => {
        const isMarked = markedSet.has(rule.lineNumber);
        const isActiveMatch = activeMatchLine === rule.lineNumber;
        return (
          <div
            key={rule.id}
            data-evidence-line={rule.lineNumber}
            className={`px-4 py-3 ${
              isActiveMatch
                ? 'bg-sky-100/80 dark:bg-sky-500/15'
                : isMarked
                  ? 'bg-amber-50 dark:bg-amber-500/10'
                  : idx % 2 === 1
                    ? 'bg-slate-50/80 dark:bg-slate-900/40'
                    : 'bg-white dark:bg-slate-950'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                <span className="text-slate-500 tabular-nums">
                  {rule.sequence ? `Seq ${rule.sequence}` : `Rule #${idx + 1}`}
                </span>
                <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                <span className={getFirewallActionClass(rule.action)}>
                  {renderSearchHighlighted(rule.actionRaw, searchQuery, isActiveMatch)}
                </span>
                {rule.protocol && (
                  <>
                    <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                    <span className="text-slate-700 dark:text-slate-300">
                      {renderSearchHighlighted(rule.protocol, searchQuery, isActiveMatch)}
                    </span>
                  </>
                )}
              </div>
              <LineActionButtons
                artifactId={artifactId}
                lineNumber={rule.lineNumber}
                rawText={rule.raw}
                isMarked={isMarked}
                copiedKey={copiedKey}
                onToggleMarkLine={onToggleMarkLine}
                onCopyText={onCopyText}
                onAskAboutLine={onAskAboutLine}
              />
            </div>

            <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-slate-900 dark:text-slate-100">
              <div>
                <span className="text-xs font-sans text-slate-500 dark:text-slate-400 mr-1.5">Source:</span>
                <span>{rule.source ? renderSearchHighlighted(rule.source, searchQuery, isActiveMatch) : '—'}</span>
              </div>
              <div>
                <span className="text-xs font-sans text-slate-500 dark:text-slate-400 mr-1.5">Destination:</span>
                <span>{rule.destination ? renderSearchHighlighted(rule.destination, searchQuery, isActiveMatch) : '—'}</span>
              </div>
              {rule.port && (
                <div>
                  <span className="text-xs font-sans text-slate-500 dark:text-slate-400 mr-1.5">Port:</span>
                  <span>{renderSearchHighlighted(rule.port, searchQuery, isActiveMatch)}</span>
                </div>
              )}
              {rule.details && (
                <div className="sm:col-span-2 text-slate-700 dark:text-slate-300">
                  <span className="text-xs font-sans text-slate-500 dark:text-slate-400 mr-1.5">Options:</span>
                  <span>{renderSearchHighlighted(rule.details, searchQuery, isActiveMatch)}</span>
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <>
      {renderContextBanner()}
      {cardMode ? (
        renderCards()
      ) : (
        <table className={`w-full text-left border-collapse font-mono ${fontCls}`}>
              <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700/80 text-xs font-sans text-slate-700 dark:text-slate-300">
                <tr>
                  <th className="py-2.5 px-3 w-20 font-medium text-slate-600 dark:text-slate-400">Actions</th>
                  <th className="py-2.5 px-2.5 w-16 text-right font-medium text-slate-600 dark:text-slate-400">Seq</th>
                  <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Action</th>
                  <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Protocol</th>
                  <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Source</th>
                  <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Destination</th>
                  <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Port</th>
                  <th className="py-2.5 px-3.5 font-medium">Options / Match</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
                {rules.map((rule, idx) => {
                  const isMarked = markedSet.has(rule.lineNumber);
                  const isActiveMatch = activeMatchLine === rule.lineNumber;
                  return (
                    <tr
                      key={rule.id}
                      data-evidence-line={rule.lineNumber}
                      className={`align-top transition-colors ${
                        isActiveMatch
                          ? 'bg-sky-100/80 dark:bg-sky-500/15 text-slate-950 dark:text-slate-50'
                          : isMarked
                            ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-50'
                            : idx % 2 === 1
                              ? 'bg-slate-50/70 dark:bg-slate-900/45 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                              : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <td className="py-2 px-2.5 whitespace-nowrap">
                        <LineActionButtons
                          artifactId={artifactId}
                          lineNumber={rule.lineNumber}
                          rawText={rule.raw}
                          isMarked={isMarked}
                          copiedKey={copiedKey}
                          onToggleMarkLine={onToggleMarkLine}
                          onCopyText={onCopyText}
                          onAskAboutLine={onAskAboutLine}
                        />
                      </td>
                      <td className="py-2.5 px-2.5 text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                        {rule.sequence ?? String(idx + 1)}
                      </td>
                      <td className={`py-2.5 px-3.5 whitespace-nowrap ${getFirewallActionClass(rule.action)}`}>
                        {renderSearchHighlighted(rule.actionRaw, searchQuery, isActiveMatch)}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {rule.protocol
                          ? renderSearchHighlighted(rule.protocol, searchQuery, isActiveMatch)
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {rule.source
                          ? renderSearchHighlighted(rule.source, searchQuery, isActiveMatch)
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {rule.destination
                          ? renderSearchHighlighted(rule.destination, searchQuery, isActiveMatch)
                          : '—'}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-800 dark:text-slate-200 whitespace-nowrap">
                        {rule.port
                          ? renderSearchHighlighted(rule.port, searchQuery, isActiveMatch)
                          : '—'}
                      </td>
                      <td
                        className={`py-2.5 px-3.5 text-slate-700 dark:text-slate-300 ${
                          wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-nowrap'
                        }`}
                      >
                        {rule.details
                          ? renderSearchHighlighted(rule.details, searchQuery, isActiveMatch)
                          : '—'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
        </table>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// 4. Packet Capture & Network Flows Renderer (Expandable Packet Inspection)
// ---------------------------------------------------------------------------
interface PcapRendererProps {
  artifactId: string;
  packets: ParsedPcapData['packets'];
  markedSet: Set<number>;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  cardMode: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
  sectionState?: Record<string, boolean>;
  onSectionStateChange?: (next: Record<string, boolean>) => void;
}

export function PcapRenderer({
  artifactId,
  packets,
  markedSet,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  cardMode,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
  sectionState,
  onSectionStateChange,
}: PcapRendererProps) {
  const [internalExpandedPkts, setInternalExpandedPkts] = useState<Record<string, boolean>>({});
  const expandedPkts = sectionState ?? internalExpandedPkts;
  const togglePacket = (id: string) => {
    const next = { ...expandedPkts, [id]: !expandedPkts[id] };
    if (onSectionStateChange) {
      onSectionStateChange(next);
    } else {
      setInternalExpandedPkts(next);
    }
  };

  if (packets.length === 0) {
    return (
      <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        No packets match the active filters.
      </div>
    );
  }

  const fontCls = FONT_SIZE_CLASS[fontSize];

  const renderCards = () => (
    <div className={`divide-y divide-slate-200 dark:divide-slate-800/80 font-mono ${fontCls}`}>
      {packets.map((pkt, idx) => {
        const isMarked = markedSet.has(pkt.lineNumber);
        const isActiveMatch = activeMatchLine === pkt.lineNumber;
        const isExpanded = Boolean(expandedPkts[pkt.id]);

        return (
          <div
            key={pkt.id}
            data-evidence-line={pkt.lineNumber}
            className={`px-4 py-3 ${
              isActiveMatch
                ? 'bg-sky-100/80 dark:bg-sky-500/15'
                : isMarked
                  ? 'bg-amber-50 dark:bg-amber-500/10'
                  : idx % 2 === 1
                    ? 'bg-slate-50/80 dark:bg-slate-900/40'
                    : 'bg-white dark:bg-slate-950'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
                <span className="text-slate-800 dark:text-slate-300 font-semibold tabular-nums">
                  #{pkt.packetNumber ?? idx + 1}
                </span>
                {pkt.timestamp && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{pkt.timestamp}</span>
                  </>
                )}
                {pkt.protocol && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-sky-700 dark:text-sky-300 font-medium">{pkt.protocol}</span>
                  </>
                )}
                {pkt.length && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">{pkt.length} B</span>
                  </>
                )}
              </div>
              <LineActionButtons
                artifactId={artifactId}
                lineNumber={pkt.lineNumber}
                rawText={pkt.raw}
                isMarked={isMarked}
                copiedKey={copiedKey}
                onToggleMarkLine={onToggleMarkLine}
                onCopyText={onCopyText}
                onAskAboutLine={onAskAboutLine}
              />
            </div>

            <div className="mt-1.5 text-slate-900 dark:text-slate-100 break-words">
              <span>{pkt.source ? renderSearchHighlighted(pkt.source, searchQuery, isActiveMatch) : '—'}</span>
              <span className="text-slate-400 dark:text-slate-500 mx-2">→</span>
              <span>{pkt.destination ? renderSearchHighlighted(pkt.destination, searchQuery, isActiveMatch) : '—'}</span>
            </div>

            {pkt.info && (
              <div className="mt-1.5 text-slate-700 dark:text-slate-300 whitespace-pre-wrap break-words">
                {renderSearchHighlighted(pkt.info, searchQuery, isActiveMatch)}
              </div>
            )}

            <button
              type="button"
              onClick={() => togglePacket(pkt.id)}
              aria-expanded={isExpanded}
              className="mt-2 inline-flex items-center gap-1 text-xs font-sans font-medium text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 min-h-[32px]"
            >
              {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              {isExpanded ? 'Hide packet details' : 'Inspect packet details'}
            </button>

            {isExpanded && (
              <div className="mt-2 p-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-800 dark:text-slate-200 space-y-1.5">
                {pkt.details.length > 0 && (
                  <>
                    <div className="text-slate-600 dark:text-slate-400 font-sans">Payload / Continuation:</div>
                    <pre className="whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                      {renderSearchHighlighted(pkt.details.join('\n'), searchQuery, isActiveMatch)}
                    </pre>
                  </>
                )}
                <div className="text-slate-600 dark:text-slate-400 font-sans">Original capture header (Line {pkt.lineNumber}):</div>
                <pre className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300">
                  {renderSearchHighlighted(pkt.raw.split('\n')[0], searchQuery, isActiveMatch)}
                </pre>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  if (cardMode) {
    return renderCards();
  }

  return (
    <table className={`w-full text-left border-collapse font-mono ${fontCls}`}>
          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700/80 text-xs font-sans text-slate-700 dark:text-slate-300">
            <tr>
              <th className="py-2.5 px-3 w-24 font-medium text-slate-600 dark:text-slate-400">Actions</th>
              <th className="py-2.5 px-2.5 w-14 text-right font-medium text-slate-600 dark:text-slate-400">No.</th>
              <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Timestamp</th>
              <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Source</th>
              <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Destination</th>
              <th className="py-2.5 px-3.5 font-medium whitespace-nowrap">Protocol</th>
              <th className="py-2.5 px-3 w-20 text-right font-medium whitespace-nowrap">Length</th>
              <th className="py-2.5 px-3.5 font-medium">Information</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {packets.map((pkt, idx) => {
              const isMarked = markedSet.has(pkt.lineNumber);
              const isActiveMatch = activeMatchLine === pkt.lineNumber;
              const isExpanded = Boolean(expandedPkts[pkt.id]);
              const rowBg = isActiveMatch
                ? 'bg-sky-100/80 dark:bg-sky-500/15 text-slate-950 dark:text-slate-50'
                : isMarked
                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-50'
                  : idx % 2 === 1
                    ? 'bg-slate-50/70 dark:bg-slate-900/45 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                    : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50';

              return (
                <tr key={pkt.id} data-evidence-line={pkt.lineNumber} className={`align-top transition-colors ${rowBg}`}>
                  <td className="py-2 px-2.5 whitespace-nowrap">
                    <div className="inline-flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => togglePacket(pkt.id)}
                        aria-expanded={isExpanded}
                        aria-label={isExpanded ? `Collapse packet ${pkt.packetNumber ?? idx + 1}` : `Expand packet ${pkt.packetNumber ?? idx + 1}`}
                        className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5" />
                        )}
                      </button>
                      <LineActionButtons
                        artifactId={artifactId}
                        lineNumber={pkt.lineNumber}
                        rawText={pkt.raw}
                        isMarked={isMarked}
                        copiedKey={copiedKey}
                        onToggleMarkLine={onToggleMarkLine}
                        onCopyText={onCopyText}
                        onAskAboutLine={onAskAboutLine}
                      />
                    </div>
                  </td>
                  <td className="py-2.5 px-2.5 text-right text-slate-500 dark:text-slate-400 tabular-nums whitespace-nowrap">
                    {pkt.packetNumber ?? String(idx + 1)}
                  </td>
                  <td className="py-2.5 px-3.5 text-slate-700 dark:text-slate-300 whitespace-nowrap tabular-nums">
                    {pkt.timestamp
                      ? renderSearchHighlighted(pkt.timestamp, searchQuery, isActiveMatch)
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3.5 text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {pkt.source
                      ? renderSearchHighlighted(pkt.source, searchQuery, isActiveMatch)
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3.5 text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {pkt.destination
                      ? renderSearchHighlighted(pkt.destination, searchQuery, isActiveMatch)
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3.5 text-sky-700 dark:text-sky-300 font-medium whitespace-nowrap">
                    {pkt.protocol
                      ? renderSearchHighlighted(pkt.protocol, searchQuery, isActiveMatch)
                      : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                    {pkt.length ?? '—'}
                  </td>
                  <td className="py-2.5 px-3.5 min-w-[260px]">
                    <div className={wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'}>
                      {renderSearchHighlighted(pkt.info || '—', searchQuery, isActiveMatch)}
                    </div>
                    {isExpanded && (
                      <div className="mt-2.5 p-3 rounded-md bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs space-y-1.5">
                        {pkt.details.length > 0 && (
                          <>
                            <div className="text-slate-600 dark:text-slate-400 font-sans">Payload / Continuation:</div>
                            <pre className="whitespace-pre-wrap break-words text-slate-800 dark:text-slate-200">
                              {renderSearchHighlighted(pkt.details.join('\n'), searchQuery, isActiveMatch)}
                            </pre>
                          </>
                        )}
                        <div className="text-slate-600 dark:text-slate-400 font-sans">Original capture header (Line {pkt.lineNumber}):</div>
                        <pre className="whitespace-pre-wrap break-words text-slate-700 dark:text-slate-300">
                          {renderSearchHighlighted(pkt.raw.split('\n')[0], searchQuery, isActiveMatch)}
                        </pre>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
  );
}

// ---------------------------------------------------------------------------
// 5. JSON & HTTP+JSON Collapsible Syntax-Highlighted Tree Renderer
// ---------------------------------------------------------------------------
interface JsonNodeViewProps {
  name: string | null;
  value: unknown;
  path: string;
  depth: number;
  collapsedMap: Record<string, boolean>;
  onTogglePath: (path: string) => void;
  searchQuery: string;
}

function JsonNodeView({
  name,
  value,
  path,
  depth,
  collapsedMap,
  onTogglePath,
  searchQuery,
}: JsonNodeViewProps) {
  const isArray = Array.isArray(value);
  const isObject = typeof value === 'object' && value !== null && !isArray;
  const isExpandable = isArray || isObject;

  if (!isExpandable) {
    let valueEl: ReactNode;
    if (typeof value === 'string') {
      valueEl = (
        <span className="text-emerald-700 dark:text-emerald-300 break-words">
          &quot;{renderSearchHighlighted(value, searchQuery)}&quot;
        </span>
      );
    } else if (typeof value === 'number') {
      valueEl = (
        <span className="text-amber-700 dark:text-amber-300 tabular-nums">
          {renderSearchHighlighted(String(value), searchQuery)}
        </span>
      );
    } else if (typeof value === 'boolean') {
      valueEl = (
        <span className="text-sky-700 dark:text-sky-300">
          {renderSearchHighlighted(String(value), searchQuery)}
        </span>
      );
    } else {
      valueEl = <span className="text-slate-500 dark:text-slate-400 italic">null</span>;
    }

    return (
      <div style={{ paddingLeft: `${depth * 18}px` }} className="py-0.5 whitespace-pre-wrap break-words">
        {name !== null && (
          <>
            <span className="text-sky-800 dark:text-sky-200">&quot;{renderSearchHighlighted(name, searchQuery)}&quot;</span>
            <span className="text-slate-500">: </span>
          </>
        )}
        {valueEl}
      </div>
    );
  }

  const entries = isArray
    ? (value as unknown[]).map((v, i) => [String(i), v] as const)
    : Object.entries(value as Record<string, unknown>);
  const isCollapsed = Boolean(collapsedMap[path]) && !searchQuery.trim();
  const openBracket = isArray ? '[' : '{';
  const closeBracket = isArray ? ']' : '}';

  return (
    <div>
      <div style={{ paddingLeft: `${depth * 18}px` }} className="py-0.5 flex items-center gap-1">
        <button
          type="button"
          onClick={() => onTogglePath(path)}
          aria-expanded={!isCollapsed}
          aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${name ?? 'root'}`}
          className="p-0.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
        >
          {isCollapsed ? (
            <ChevronRight className="w-3.5 h-3.5" />
          ) : (
            <ChevronDown className="w-3.5 h-3.5" />
          )}
        </button>
        {name !== null && (
          <>
            <span className="text-sky-800 dark:text-sky-200">&quot;{renderSearchHighlighted(name, searchQuery)}&quot;</span>
            <span className="text-slate-500 mr-1">:</span>
          </>
        )}
        <span className="text-slate-600 dark:text-slate-400">
          {openBracket}
          {isCollapsed && (
            <span className="text-slate-500 mx-1">
              {entries.length} {isArray ? (entries.length === 1 ? 'item' : 'items') : (entries.length === 1 ? 'key' : 'keys')}
            </span>
          )}
          {isCollapsed ? closeBracket : ''}
        </span>
      </div>

      {!isCollapsed && (
        <>
          {entries.map(([k, childVal]) => (
            <JsonNodeView
              key={`${path}.${k}`}
              name={isArray ? null : k}
              value={childVal}
              path={`${path}.${k}`}
              depth={depth + 1}
              collapsedMap={collapsedMap}
              onTogglePath={onTogglePath}
              searchQuery={searchQuery}
            />
          ))}
          <div style={{ paddingLeft: `${depth * 18 + 20}px` }} className="py-0.5 text-slate-600 dark:text-slate-400">
            {closeBracket}
          </div>
        </>
      )}
    </div>
  );
}

interface JsonRendererProps {
  data: ParsedJsonData;
  searchQuery: string;
  fontSize: EvidenceFontSize;
  sectionState?: Record<string, boolean>;
  onSectionStateChange?: (next: Record<string, boolean>) => void;
}

export function JsonRenderer({
  data,
  searchQuery,
  fontSize,
  sectionState,
  onSectionStateChange,
}: JsonRendererProps) {
  const [internalCollapsedMap, setInternalCollapsedMap] = useState<Record<string, boolean>>({});
  const collapsedMap = sectionState ?? internalCollapsedMap;
  const fontCls = FONT_SIZE_CLASS[fontSize];

  const updateCollapsedMap = (next: Record<string, boolean>) => {
    if (onSectionStateChange) {
      onSectionStateChange(next);
    } else {
      setInternalCollapsedMap(next);
    }
  };

  const togglePath = (path: string) =>
    updateCollapsedMap({ ...collapsedMap, [path]: !collapsedMap[path] });

  return (
    <div className="bg-white dark:bg-slate-950">
      {data.httpStatusLine && (
        <div className="px-4 py-3 bg-slate-100 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 font-mono text-xs space-y-1">
          <div className="text-sky-700 dark:text-sky-300 font-semibold">
            {renderSearchHighlighted(data.httpStatusLine, searchQuery)}
          </div>
          {data.httpHeaders.map((h, i) => (
            <div key={`hdr-${i}`} className="text-slate-700 dark:text-slate-300">
              <span className="text-slate-500 dark:text-slate-400">{h.key}:</span>{' '}
              <span>{renderSearchHighlighted(h.value, searchQuery)}</span>
            </div>
          ))}
        </div>
      )}

      <div className="px-4 py-2 bg-slate-50 dark:bg-slate-900/40 border-b border-slate-200 dark:border-slate-800/70 flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
        <span>Formatted JSON Tree</span>
        <button
          type="button"
          onClick={() => updateCollapsedMap({})}
          className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium"
        >
          Expand All
        </button>
      </div>

      <div className={`p-4 font-mono ${fontCls} text-slate-900 dark:text-slate-100`}>
        <JsonNodeView
          name={null}
          value={data.parsed}
          path="root"
          depth={0}
          collapsedMap={collapsedMap}
          onTogglePath={togglePath}
          searchQuery={searchQuery}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 6. YAML Collapsible Hierarchy Renderer
// ---------------------------------------------------------------------------
interface YamlTreeProps {
  artifactId: string;
  data: ParsedYamlData;
  markedSet: Set<number>;
  showMarkedOnly: boolean;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
  sectionState?: Record<string, boolean>;
  onSectionStateChange?: (next: Record<string, boolean>) => void;
}

export function YamlRenderer({
  artifactId,
  data,
  markedSet,
  showMarkedOnly,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
  sectionState,
  onSectionStateChange,
}: YamlTreeProps) {
  const [internalCollapsedIds, setInternalCollapsedIds] = useState<Record<string, boolean>>({});
  const collapsedIds = sectionState ?? internalCollapsedIds;
  const setCollapsedIds = (
    updater:
      | Record<string, boolean>
      | ((prev: Record<string, boolean>) => Record<string, boolean>)
  ) => {
    const next = typeof updater === 'function' ? updater(collapsedIds) : updater;
    if (onSectionStateChange) {
      onSectionStateChange(next);
    } else {
      setInternalCollapsedIds(next);
    }
  };
  const q = searchQuery.trim().toLowerCase();
  const fontCls = FONT_SIZE_CLASS[fontSize];

  const nodeMatches = (node: YamlNode): boolean => {
    const selfOk =
      (!showMarkedOnly || markedSet.has(node.lineNumber)) &&
      (!q || node.raw.toLowerCase().includes(q));
    if (selfOk) return true;
    return node.children.some(nodeMatches);
  };

  const renderNode = (node: YamlNode): ReactNode => {
    if (!nodeMatches(node)) return null;
    const hasChildren = node.children.length > 0;
    const isCollapsed = Boolean(collapsedIds[node.id]) && !q && !showMarkedOnly;
    const isMarked = markedSet.has(node.lineNumber);
    const isActiveMatch = activeMatchLine === node.lineNumber;

    return (
      <div key={node.id}>
        <div
          data-evidence-line={node.lineNumber}
          className={`flex items-start gap-2 px-3 py-1 transition-colors ${
            isActiveMatch
              ? 'bg-sky-100/80 dark:bg-sky-500/15'
              : isMarked
                ? 'bg-amber-50 dark:bg-amber-500/10'
                : 'hover:bg-slate-50 dark:hover:bg-slate-900/60'
          }`}
        >
          <LineActionButtons
            artifactId={artifactId}
            lineNumber={node.lineNumber}
            rawText={node.raw}
            isMarked={isMarked}
            copiedKey={copiedKey}
            onToggleMarkLine={onToggleMarkLine}
            onCopyText={onCopyText}
            onAskAboutLine={onAskAboutLine}
          />
          <span className="w-9 text-right text-slate-500 select-none shrink-0 tabular-nums pt-0.5">
            {node.lineNumber}
          </span>
          <div
            style={{ paddingLeft: `${node.indent * 8}px` }}
            className={`flex-1 min-w-0 flex items-start gap-1 pt-0.5 ${
              wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
            }`}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={() =>
                  setCollapsedIds((prev) => ({ ...prev, [node.id]: !prev[node.id] }))
                }
                aria-expanded={!isCollapsed}
                aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${node.key ?? `line ${node.lineNumber}`}`}
                className="mt-0.5 p-0.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 shrink-0"
              >
                {isCollapsed ? (
                  <ChevronRight className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              <span className="w-4 shrink-0" />
            )}

            <span className="min-w-0">
              {node.isComment ? (
                <span className="text-slate-500 italic">
                  {renderSearchHighlighted(node.value ?? node.raw, searchQuery, isActiveMatch)}
                </span>
              ) : node.key !== null ? (
                <>
                  {node.isListItem && <span className="text-slate-500">- </span>}
                  <span className="text-sky-700 dark:text-sky-300">
                    {renderSearchHighlighted(node.key, searchQuery, isActiveMatch)}
                  </span>
                  <span className="text-slate-500">:</span>
                  {node.value !== null && (
                    <span className="text-emerald-700 dark:text-emerald-300">
                      {' '}
                      {renderSearchHighlighted(node.value, searchQuery, isActiveMatch)}
                    </span>
                  )}
                  {isCollapsed && (
                    <span className="text-slate-500 text-xs ml-2">
                      ({node.children.length} nested)
                    </span>
                  )}
                </>
              ) : (
                <span className="text-slate-800 dark:text-slate-200">
                  {node.isListItem && <span className="text-slate-500">- </span>}
                  {renderSearchHighlighted(node.value ?? node.raw, searchQuery, isActiveMatch)}
                </span>
              )}
            </span>
          </div>
        </div>
        {hasChildren && !isCollapsed && node.children.map(renderNode)}
      </div>
    );
  };

  const rendered = data.nodes.map(renderNode).filter(Boolean);
  if (rendered.length === 0) {
    return (
      <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        No YAML lines match the active filters.
      </div>
    );
  }

  return <div className={`divide-y divide-slate-100 dark:divide-slate-900/50 font-mono ${fontCls}`}>{rendered}</div>;
}

// ---------------------------------------------------------------------------
// 7. Generic Structured Table Renderer (CSV / Pipe / TSV / Key=Value)
// ---------------------------------------------------------------------------
interface GenericTableRendererProps {
  artifactId: string;
  headers: string[];
  rows: ParsedGenericTableData['rows'];
  markedSet: Set<number>;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  cardMode: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
}

export function GenericTableRenderer({
  artifactId,
  headers,
  rows,
  markedSet,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  cardMode,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
}: GenericTableRendererProps) {
  const fontCls = FONT_SIZE_CLASS[fontSize];

  if (rows.length === 0) {
    return (
      <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        No rows match the active filters.
      </div>
    );
  }

  const renderCards = () => (
    <div className={`divide-y divide-slate-200 dark:divide-slate-800/80 font-mono ${fontCls}`}>
      {rows.map((row, idx) => {
        const isMarked = markedSet.has(row.lineNumber);
        const isActiveMatch = activeMatchLine === row.lineNumber;
        return (
          <div
            key={row.id}
            data-evidence-line={row.lineNumber}
            className={`px-4 py-3 ${
              isActiveMatch
                ? 'bg-sky-100/80 dark:bg-sky-500/15'
                : isMarked
                  ? 'bg-amber-50 dark:bg-amber-500/10'
                  : idx % 2 === 1
                    ? 'bg-slate-50/80 dark:bg-slate-900/40'
                    : 'bg-white dark:bg-slate-950'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-2">
              <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">Line {row.lineNumber}</span>
              <LineActionButtons
                artifactId={artifactId}
                lineNumber={row.lineNumber}
                rawText={row.raw}
                isMarked={isMarked}
                copiedKey={copiedKey}
                onToggleMarkLine={onToggleMarkLine}
                onCopyText={onCopyText}
                onAskAboutLine={onAskAboutLine}
              />
            </div>
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5">
              {headers.map((header, cIdx) => (
                <div key={`${row.id}-${cIdx}`} className="min-w-0">
                  <dt className="text-xs font-sans text-slate-500 dark:text-slate-400">{header}</dt>
                  <dd className="text-slate-900 dark:text-slate-100 break-words">
                    {renderSearchHighlighted(row.cells[cIdx] || '—', searchQuery, isActiveMatch)}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        );
      })}
    </div>
  );

  if (cardMode) {
    return renderCards();
  }

  return (
    <table className={`w-full text-left border-collapse font-mono ${fontCls}`}>
          <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-900 border-b border-slate-200 dark:border-slate-700/80 text-xs font-sans text-slate-700 dark:text-slate-300">
            <tr>
              <th className="py-2.5 px-3 w-20 font-medium text-slate-600 dark:text-slate-400">Actions</th>
              <th className="py-2.5 px-2.5 w-12 text-right font-medium text-slate-600 dark:text-slate-400">Line</th>
              {headers.map((header, idx) => (
                <th key={`th-${idx}-${header}`} className="py-2.5 px-3.5 font-medium whitespace-nowrap">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
            {rows.map((row, idx) => {
              const isMarked = markedSet.has(row.lineNumber);
              const isActiveMatch = activeMatchLine === row.lineNumber;
              return (
                <tr
                  key={row.id}
                  data-evidence-line={row.lineNumber}
                  className={`align-top transition-colors ${
                    isActiveMatch
                      ? 'bg-sky-100/80 dark:bg-sky-500/15 text-slate-950 dark:text-slate-50'
                      : isMarked
                        ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-50'
                        : idx % 2 === 1
                          ? 'bg-slate-50/70 dark:bg-slate-900/45 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                          : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <td className="py-2 px-2.5 whitespace-nowrap">
                    <LineActionButtons
                      artifactId={artifactId}
                      lineNumber={row.lineNumber}
                      rawText={row.raw}
                      isMarked={isMarked}
                      copiedKey={copiedKey}
                      onToggleMarkLine={onToggleMarkLine}
                      onCopyText={onCopyText}
                      onAskAboutLine={onAskAboutLine}
                    />
                  </td>
                  <td className="py-2.5 px-2.5 text-right text-slate-500 tabular-nums select-none">
                    {row.lineNumber}
                  </td>
                  {row.cells.map((cell, cIdx) => (
                    <td
                      key={`cell-${row.lineNumber}-${cIdx}`}
                      className={`py-2.5 px-3.5 ${
                        wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-nowrap'
                      }`}
                    >
                      {renderSearchHighlighted(cell || '—', searchQuery, isActiveMatch)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
    </table>
  );
}

// ---------------------------------------------------------------------------
// 8. Raw Exact-Fidelity Evidence Viewer (Zero Mutation)
// ---------------------------------------------------------------------------
interface RawEvidenceRendererProps {
  artifactId: string;
  lines: Array<{ lineNumber: number; content: string; isMarked: boolean }>;
  searchQuery: string;
  activeMatchLine: number | null;
  fontSize: EvidenceFontSize;
  wordWrap: boolean;
  copiedKey: string | null;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onCopyText: (key: string, text: string) => void;
  onAskAboutLine?: (lineNumber: number, lineText: string) => void;
}

export function RawEvidenceRenderer({
  artifactId,
  lines,
  searchQuery,
  activeMatchLine,
  fontSize,
  wordWrap,
  copiedKey,
  onToggleMarkLine,
  onCopyText,
  onAskAboutLine,
}: RawEvidenceRendererProps) {
  const fontCls = FONT_SIZE_CLASS[fontSize];

  if (lines.length === 0) {
    return (
      <div className="py-10 px-6 text-center text-sm text-slate-500 dark:text-slate-400">
        No lines match the active filters.
      </div>
    );
  }

  return (
    <div className={`divide-y divide-slate-100 dark:divide-slate-900/60 font-mono ${fontCls}`}>
      {lines.map((entry, idx) => {
        const isActiveMatch = activeMatchLine === entry.lineNumber;
        return (
          <div
            key={`raw-${artifactId}-${entry.lineNumber}`}
            data-evidence-line={entry.lineNumber}
            className={`flex items-start gap-2.5 px-3 py-1.5 transition-colors ${
              isActiveMatch
                ? 'bg-sky-100/80 dark:bg-sky-500/15 text-slate-950 dark:text-slate-50'
                : entry.isMarked
                  ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-950 dark:text-amber-50'
                  : idx % 2 === 1
                    ? 'bg-slate-50/70 dark:bg-slate-900/30 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/45'
                    : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 hover:bg-sky-50/60 dark:hover:bg-slate-800/45'
            }`}
          >
            <LineActionButtons
              artifactId={artifactId}
              lineNumber={entry.lineNumber}
              rawText={entry.content}
              isMarked={entry.isMarked}
              copiedKey={copiedKey}
              onToggleMarkLine={onToggleMarkLine}
              onCopyText={onCopyText}
              onAskAboutLine={onAskAboutLine}
            />
            <span className="w-9 text-right text-slate-500 select-none shrink-0 tabular-nums pt-0.5">
              {entry.lineNumber}
            </span>
            <span
              className={`flex-1 min-w-0 pt-0.5 ${
                wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre'
              }`}
            >
              {renderSearchHighlighted(entry.content || ' ', searchQuery, isActiveMatch)}
            </span>
          </div>
        );
      })}
    </div>
  );
}
