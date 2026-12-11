import type { DynamicEvidenceItem } from '../types/game';

export type DetectedEvidenceFormat =
  | 'syslog'
  | 'config'
  | 'firewall'
  | 'pcap'
  | 'json'
  | 'yaml'
  | 'table'
  | 'raw';

export type LogSeverityLevel =
  | 'emergency'
  | 'alert'
  | 'critical'
  | 'error'
  | 'warning'
  | 'notice'
  | 'info'
  | 'debug';

export interface SyslogEntry {
  id: string;
  lineNumber: number;
  endLineNumber: number;
  timestamp: string | null;
  timestampMs: number | null;
  hostname: string | null;
  severity: LogSeverityLevel | null;
  severityRaw: string | null;
  facility: string | null;
  eventType: string | null;
  message: string;
  continuationLines: string[];
  raw: string;
}

export interface ParsedSyslogData {
  format: 'syslog';
  entries: SyslogEntry[];
  columns: {
    hasTimestamp: boolean;
    hasHostname: boolean;
    hasSeverity: boolean;
    hasFacility: boolean;
    hasEventType: boolean;
  };
  hostnames: string[];
  severities: LogSeverityLevel[];
  facilities: string[];
}

export interface ConfigLine {
  lineNumber: number;
  raw: string;
  indent: number;
  isComment: boolean;
  isBlank: boolean;
}

export interface ConfigSection {
  id: string;
  title: string;
  category: string;
  startLine: number;
  endLine: number;
  lines: ConfigLine[];
}

export interface ParsedConfigData {
  format: 'config';
  vendor: string;
  sections: ConfigSection[];
  totalLines: number;
}

export interface FirewallRuleEntry {
  id: string;
  lineNumber: number;
  sequence: string | null;
  action: 'permit' | 'deny' | 'other';
  actionRaw: string;
  protocol: string | null;
  source: string | null;
  destination: string | null;
  port: string | null;
  details: string | null;
  raw: string;
}

export interface ParsedFirewallData {
  format: 'firewall';
  contextLines: Array<{ lineNumber: number; raw: string }>;
  rules: FirewallRuleEntry[];
  protocols: string[];
  actions: string[];
}

export interface PacketEntry {
  id: string;
  lineNumber: number;
  endLineNumber: number;
  packetNumber: string | null;
  timestamp: string | null;
  source: string | null;
  destination: string | null;
  protocol: string | null;
  length: string | null;
  info: string;
  details: string[];
  raw: string;
}

export interface ParsedPcapData {
  format: 'pcap';
  packets: PacketEntry[];
  protocols: string[];
  hosts: string[];
}

export interface ParsedJsonData {
  format: 'json';
  httpStatusLine: string | null;
  httpHeaders: Array<{ key: string; value: string }>;
  parsed: unknown;
  prettyText: string;
}

export interface YamlNode {
  id: string;
  lineNumber: number;
  indent: number;
  key: string | null;
  value: string | null;
  isListItem: boolean;
  isComment: boolean;
  raw: string;
  children: YamlNode[];
}

export interface ParsedYamlData {
  format: 'yaml';
  nodes: YamlNode[];
  totalLines: number;
}

export interface ParsedGenericTableData {
  format: 'table';
  headers: string[];
  rows: Array<{
    id: string;
    lineNumber: number;
    cells: string[];
    raw: string;
  }>;
}

export interface ParsedRawData {
  format: 'raw';
  lines: Array<{ lineNumber: number; raw: string }>;
}

export type ParsedEvidence =
  | ParsedSyslogData
  | ParsedConfigData
  | ParsedFirewallData
  | ParsedPcapData
  | ParsedJsonData
  | ParsedYamlData
  | ParsedGenericTableData
  | ParsedRawData;

const SYSLOG_SEVERITY_NAMES: LogSeverityLevel[] = [
  'emergency',
  'alert',
  'critical',
  'error',
  'warning',
  'notice',
  'info',
  'debug',
];

const SYSLOG_FACILITY_NAMES: Record<number, string> = {
  0: 'kern',
  1: 'user',
  2: 'mail',
  3: 'daemon',
  4: 'auth',
  5: 'syslog',
  6: 'lpr',
  7: 'news',
  8: 'uucp',
  9: 'cron',
  10: 'authpriv',
  11: 'ftp',
  16: 'local0',
  17: 'local1',
  18: 'local2',
  19: 'local3',
  20: 'local4',
  21: 'local5',
  22: 'local6',
  23: 'local7',
};

export function normalizeSeverity(raw: string | null | undefined): LogSeverityLevel | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;
  if (/^(0|emerg|emergency|panic)$/.test(cleaned)) return 'emergency';
  if (/^(1|alert)$/.test(cleaned)) return 'alert';
  if (/^(2|crit|critical|fatal)$/.test(cleaned)) return 'critical';
  if (/^(3|err|error|severe)$/.test(cleaned)) return 'error';
  if (/^(4|warn|warning)$/.test(cleaned)) return 'warning';
  if (/^(5|notice)$/.test(cleaned)) return 'notice';
  if (/^(6|info|informational)$/.test(cleaned)) return 'info';
  if (/^(7|debug|trace)$/.test(cleaned)) return 'debug';
  return null;
}

function parseTimestampMs(ts: string | null): number | null {
  if (!ts) return null;
  const trimmed = ts.trim();
  const isoMs = Date.parse(trimmed);
  if (!Number.isNaN(isoMs)) return isoMs;

  // RFC 3164: "Nov  4 09:14:22" or "Nov 04 09:14:22.123"
  const bsd = trimmed.match(/^([A-Z][a-z]{2})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?/);
  if (bsd) {
    const parsed = Date.parse(`${bsd[1]} ${bsd[2]}, 2026 ${bsd[3]}:${bsd[4]}:${bsd[5]}Z`);
    if (!Number.isNaN(parsed)) {
      const frac = bsd[6] ? Number(`0.${bsd[6]}`) * 1000 : 0;
      return parsed + Math.round(frac);
    }
  }

  // Time-only HH:MM:SS(.fff)
  const timeOnly = trimmed.match(/^(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/);
  if (timeOnly) {
    const h = Number(timeOnly[1]);
    const m = Number(timeOnly[2]);
    const s = Number(timeOnly[3]);
    const frac = timeOnly[4] ? Number(`0.${timeOnly[4]}`) * 1000 : 0;
    return ((h * 3600 + m * 60 + s) * 1000) + Math.round(frac);
  }

  return null;
}

function splitCsvRow(line: string, delimiter: string): string[] {
  if (delimiter !== ',') {
    return line
      .split(delimiter)
      .map((c) => c.trim())
      .filter((c, i, arr) => !(delimiter === '|' && (i === 0 || i === arr.length - 1) && c === ''));
  }

  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseKeyValuePairs(line: string): Record<string, string> {
  const kvRegex = /\b([a-zA-Z_][a-zA-Z0-9_.-]{1,24})=([^\s"']+|"[^"]*"|'[^']*')/g;
  const pairs: Record<string, string> = {};
  let match: RegExpExecArray | null;
  while ((match = kvRegex.exec(line)) !== null) {
    pairs[match[1]] = match[2].replace(/^["']|["']$/g, '');
  }
  return pairs;
}

function isSeparatorLine(trimmed: string): boolean {
  return /^[-=+|: ]{3,}$/.test(trimmed) && /[-=]/.test(trimmed);
}

// ---------------------------------------------------------------------------
// 1. JSON & HTTP+JSON Parser
// ---------------------------------------------------------------------------
export function tryParseJsonEvidence(content: string): ParsedJsonData | null {
  const trimmed = content.trim();
  if (!trimmed) return null;

  let httpStatusLine: string | null = null;
  const httpHeaders: Array<{ key: string; value: string }> = [];
  let jsonCandidate = trimmed;

  // Support raw HTTP response followed by JSON body
  if (/^HTTP\/\d(?:\.\d)?\s+\d{3}/i.test(trimmed)) {
    const splitIdx = trimmed.search(/\r?\n\r?\n/);
    if (splitIdx === -1) return null;
    const headerBlock = trimmed.slice(0, splitIdx).split(/\r?\n/);
    httpStatusLine = headerBlock[0].trim();
    for (const hLine of headerBlock.slice(1)) {
      const colonIdx = hLine.indexOf(':');
      if (colonIdx > 0) {
        httpHeaders.push({
          key: hLine.slice(0, colonIdx).trim(),
          value: hLine.slice(colonIdx + 1).trim(),
        });
      }
    }
    jsonCandidate = trimmed.slice(splitIdx).trim();
  }

  if (
    (jsonCandidate.startsWith('{') && jsonCandidate.endsWith('}')) ||
    (jsonCandidate.startsWith('[') && jsonCandidate.endsWith(']'))
  ) {
    try {
      const parsed: unknown = JSON.parse(jsonCandidate);
      if (typeof parsed === 'object' && parsed !== null) {
        return {
          format: 'json',
          httpStatusLine,
          httpHeaders,
          parsed,
          prettyText: JSON.stringify(parsed, null, 2),
        };
      }
    } catch {
      // Fall through to NDJSON / JSONL check (e.g., AWS CloudTrail or structured JSON log lines)
    }
  }

  // Support NDJSON / JSONL (2+ lines where every non-empty line is a valid JSON object)
  if (!httpStatusLine) {
    const nonEmptyLines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    if (
      nonEmptyLines.length >= 2 &&
      nonEmptyLines.every((line) => line.startsWith('{') && line.endsWith('}'))
    ) {
      const records: unknown[] = [];
      let allValid = true;
      for (const line of nonEmptyLines) {
        try {
          const obj: unknown = JSON.parse(line);
          if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
            allValid = false;
            break;
          }
          records.push(obj);
        } catch {
          allValid = false;
          break;
        }
      }
      if (allValid && records.length >= 2) {
        return {
          format: 'json',
          httpStatusLine: null,
          httpHeaders: [],
          parsed: records,
          prettyText: JSON.stringify(records, null, 2),
        };
      }
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 2. YAML Parser (indent-aware tree without mutating original strings)
// ---------------------------------------------------------------------------
export function tryParseYamlEvidence(
  content: string,
  hintText: string
): ParsedYamlData | null {
  const lines = content.split(/\r?\n/);
  const nonEmpty = lines.filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'));
  if (nonEmpty.length < 3) return null;

  // Reject Cisco/Junos configs, syslogs, or HTTP headers
  if (/^(?:HTTP\/|interface\s+|router\s+|ip\s+access-list|access-list\s+|aaa\s+)/im.test(content)) {
    return null;
  }
  if (/^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}/m.test(nonEmpty[0])) {
    return null;
  }

  const yamlLineRe = /^\s*(?:-\s+)?([a-zA-Z0-9_.-]+|"[^"]+"|'[^']+')\s*:(?:\s+(.*))?$/;
  const listScalarRe = /^\s*-\s+.+$/;
  let matchedCount = 0;
  let hasIndentation = false;
  let hasK8sOrYamlMarkers = /yaml|yml|manifest|policy|helm|compose|playbook/i.test(hintText);

  for (const line of nonEmpty) {
    const t = line.trim();
    if (t === '---' || t === '...') {
      hasK8sOrYamlMarkers = true;
      matchedCount += 1;
      continue;
    }
    if (/^\s{2,}/.test(line)) hasIndentation = true;
    if (yamlLineRe.test(line) || listScalarRe.test(line)) {
      matchedCount += 1;
    }
  }

  const ratio = matchedCount / nonEmpty.length;
  if (ratio < 0.75) return null;
  if (!hasIndentation && !hasK8sOrYamlMarkers && nonEmpty.length < 5) return null;

  // Build hierarchical tree by indentation
  const roots: YamlNode[] = [];
  const stack: YamlNode[] = [];

  lines.forEach((raw, idx) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const indent = raw.length - raw.trimStart().length;
    const lineNumber = idx + 1;

    if (trimmed.startsWith('#') || trimmed === '---' || trimmed === '...') {
      const commentNode: YamlNode = {
        id: `yaml-${lineNumber}`,
        lineNumber,
        indent,
        key: null,
        value: trimmed,
        isListItem: false,
        isComment: true,
        raw,
        children: [],
      };
      while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
        stack.pop();
      }
      if (stack.length > 0) {
        stack[stack.length - 1].children.push(commentNode);
      } else {
        roots.push(commentNode);
      }
      return;
    }

    const isListItem = trimmed.startsWith('- ') || trimmed === '-';
    const body = isListItem ? trimmed.slice(1).trim() : trimmed;
    const kvMatch = body.match(/^([a-zA-Z0-9_.-]+|"[^"]+"|'[^']+')\s*:(?:\s+(.*))?$/);

    const node: YamlNode = {
      id: `yaml-${lineNumber}`,
      lineNumber,
      indent,
      key: kvMatch ? kvMatch[1] : null,
      value: kvMatch ? (kvMatch[2] !== undefined && kvMatch[2] !== '' ? kvMatch[2] : null) : body,
      isListItem,
      isComment: false,
      raw,
      children: [],
    };

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) {
      stack.pop();
    }
    if (stack.length > 0) {
      stack[stack.length - 1].children.push(node);
    } else {
      roots.push(node);
    }
    stack.push(node);
  });

  if (roots.length === 0) return null;
  return {
    format: 'yaml',
    nodes: roots,
    totalLines: lines.length,
  };
}

// ---------------------------------------------------------------------------
// 3. Firewall Rules & ACL Parser
// ---------------------------------------------------------------------------
function classifyFirewallAction(raw: string): 'permit' | 'deny' | 'other' {
  const lower = raw.trim().toLowerCase();
  if (/^(permit|allow|accept|pass|trust)$/.test(lower)) return 'permit';
  if (/^(deny|drop|reject|block|reset|discard)$/.test(lower)) return 'deny';
  return 'other';
}

function parseCiscoAclLine(line: string, lineNumber: number): FirewallRuleEntry | null {
  const trimmed = line.trim();
  // Named ACL entry: "10 permit tcp 10.0.0.0/24 any eq 443 log" or "permit ip any any"
  // Numbered ACL entry: "access-list 101 permit tcp 10.0.0.0 0.0.0.255 host 192.0.2.10 eq 443"
  const aclMatch = trimmed.match(
    /^(?:(?:access-list\s+\S+\s+(?:extended\s+|standard\s+)?)?|(?:(\d+)\s+))(permit|deny|remark)\s+(.+)$/i
  );
  if (!aclMatch) return null;

  const seq = aclMatch[1] ?? null;
  const actionRaw = aclMatch[2];
  const rest = aclMatch[3].trim();

  if (actionRaw.toLowerCase() === 'remark') {
    return null;
  }

  // Standard ACL: permit/deny <host/src> [wildcard] [log]
  const tokens = rest.split(/\s+/);
  const protoCandidates = new Set([
    'ip',
    'tcp',
    'udp',
    'icmp',
    'icmp6',
    'gre',
    'esp',
    'ahp',
    'ospf',
    'eigrp',
    'any',
    'object-group',
  ]);

  let idx = 0;
  let protocol: string | null = null;
  if (tokens[0] && protoCandidates.has(tokens[0].toLowerCase()) && tokens.length >= 3) {
    protocol = tokens[0].toUpperCase();
    idx = 1;
  }

  const readEndpoint = (): { value: string | null; port: string | null } => {
    if (idx >= tokens.length) return { value: null, port: null };
    const tok = tokens[idx];
    let value: string;
    if (/^(host|object-group|object)$/i.test(tok) && tokens[idx + 1]) {
      value = `${tok} ${tokens[idx + 1]}`;
      idx += 2;
    } else if (
      /^\d+\.\d+\.\d+\.\d+$/.test(tok) &&
      tokens[idx + 1] &&
      /^\d+\.\d+\.\d+\.\d+$/.test(tokens[idx + 1])
    ) {
      value = `${tok} ${tokens[idx + 1]}`;
      idx += 2;
    } else {
      value = tok;
      idx += 1;
    }

    let port: string | null = null;
    if (idx < tokens.length && /^(eq|neq|gt|lt|range)$/i.test(tokens[idx])) {
      const op = tokens[idx];
      if (op.toLowerCase() === 'range' && tokens[idx + 2]) {
        port = `${op} ${tokens[idx + 1]}-${tokens[idx + 2]}`;
        idx += 3;
      } else if (tokens[idx + 1]) {
        port = `${op} ${tokens[idx + 1]}`;
        idx += 2;
      }
    }
    return { value, port };
  };

  const src = readEndpoint();
  const dst = readEndpoint();
  const portParts = [src.port ? `src ${src.port}` : null, dst.port].filter(Boolean);
  const trailing = tokens.slice(idx).join(' ').trim();

  return {
    id: `fw-${lineNumber}`,
    lineNumber,
    sequence: seq,
    action: classifyFirewallAction(actionRaw),
    actionRaw: actionRaw.toUpperCase(),
    protocol,
    source: src.value,
    destination: dst.value,
    port: portParts.length > 0 ? portParts.join(' · ') : null,
    details: trailing || null,
    raw: line,
  };
}

function parseIptablesLine(line: string, lineNumber: number): FirewallRuleEntry | null {
  const trimmed = line.trim();
  if (!/^(?:iptables|ip6tables)?\s*-(?:A|I)\s+/i.test(trimmed)) return null;
  const actionMatch = trimmed.match(/-j\s+(\S+)/);
  if (!actionMatch) return null;
  const chainMatch = trimmed.match(/-(?:A|I)\s+(\S+)/);
  const protoMatch = trimmed.match(/-p\s+(\S+)/);
  const srcMatch = trimmed.match(/-s\s+(\S+)/);
  const dstMatch = trimmed.match(/-d\s+(\S+)/);
  const dportMatch = trimmed.match(/--(?:dport|dports)\s+(\S+)/);
  const sportMatch = trimmed.match(/--(?:sport|sports)\s+(\S+)/);
  const actionRaw = actionMatch[1];

  const ports = [
    sportMatch ? `src ${sportMatch[1]}` : null,
    dportMatch ? dportMatch[1] : null,
  ].filter(Boolean);

  return {
    id: `fw-${lineNumber}`,
    lineNumber,
    sequence: chainMatch ? chainMatch[1] : null,
    action: classifyFirewallAction(actionRaw),
    actionRaw: actionRaw.toUpperCase(),
    protocol: protoMatch ? protoMatch[1].toUpperCase() : null,
    source: srcMatch ? srcMatch[1] : null,
    destination: dstMatch ? dstMatch[1] : null,
    port: ports.length > 0 ? ports.join(' · ') : null,
    details: trimmed.includes('-m state') || trimmed.includes('--ctstate')
      ? (trimmed.match(/--(?:ctstate|state)\s+\S+/)?.[0] ?? null)
      : null,
    raw: line,
  };
}

export function tryParseFirewallEvidence(
  content: string,
  hintText: string
): ParsedFirewallData | null {
  const lines = content.split(/\r?\n/);
  const rules: FirewallRuleEntry[] = [];
  const contextLines: Array<{ lineNumber: number; raw: string }> = [];
  let nonEmptyCount = 0;

  // Check if this is a full device running-config with many non-ACL sections;
  // if so, keep it as 'config' rather than stripping non-ACL lines.
  const hasRichConfigSections =
    /^\s*interface\s+/im.test(content) &&
    (/^\s*router\s+/im.test(content) || /^\s*aaa\s+/im.test(content) || /^\s*hostname\s+/im.test(content));
  if (hasRichConfigSections && !/acl|firewall\s*rule/i.test(hintText)) {
    return null;
  }

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    nonEmptyCount += 1;

    const cisco = parseCiscoAclLine(raw, i + 1);
    if (cisco) {
      rules.push(cisco);
      continue;
    }
    const ipt = parseIptablesLine(raw, i + 1);
    if (ipt) {
      rules.push(ipt);
      continue;
    }
    contextLines.push({ lineNumber: i + 1, raw });
  }

  if (rules.length >= 2 && rules.length / Math.max(1, nonEmptyCount) >= 0.45) {
    return {
      format: 'firewall',
      contextLines,
      rules,
      protocols: Array.from(new Set(rules.map((r) => r.protocol).filter((v): v is string => Boolean(v)))),
      actions: Array.from(new Set(rules.map((r) => r.actionRaw))),
    };
  }

  // Also detect structured delimited firewall policy tables (CSV / Pipe / TSV)
  const generic = tryParseGenericTable(content);
  if (generic && generic.rows.length >= 2) {
    const normalizedHeaders = generic.headers.map((h) => h.toLowerCase());
    const actionIdx = normalizedHeaders.findIndex((h) => /^(action|policy|verdict|disposition)$/.test(h));
    const srcIdx = normalizedHeaders.findIndex((h) => /^(src|source|source_ip|src_ip|from)$/.test(h));
    const dstIdx = normalizedHeaders.findIndex((h) => /^(dst|dest|destination|dest_ip|dst_ip|to)$/.test(h));
    if (actionIdx >= 0 && (srcIdx >= 0 || dstIdx >= 0)) {
      const seqIdx = normalizedHeaders.findIndex((h) => /^(seq|sequence|id|rule|rule_id|#|order|num)$/.test(h));
      const protoIdx = normalizedHeaders.findIndex((h) => /^(proto|protocol|service)$/.test(h));
      const portIdx = normalizedHeaders.findIndex((h) => /^(port|ports|dport|dst_port|dest_port)$/.test(h));
      const usedIdx = new Set([seqIdx, actionIdx, protoIdx, srcIdx, dstIdx, portIdx].filter((n) => n >= 0));

      const tableRules: FirewallRuleEntry[] = generic.rows.map((row) => {
        const actionRaw = row.cells[actionIdx] || '';
        const extraCells = row.cells
          .map((c, idx) => (!usedIdx.has(idx) && c ? `${generic.headers[idx]}: ${c}` : null))
          .filter(Boolean);
        return {
          id: `fw-${row.lineNumber}`,
          lineNumber: row.lineNumber,
          sequence: seqIdx >= 0 ? row.cells[seqIdx] || null : null,
          action: classifyFirewallAction(actionRaw),
          actionRaw: actionRaw.toUpperCase(),
          protocol: protoIdx >= 0 ? row.cells[protoIdx] || null : null,
          source: srcIdx >= 0 ? row.cells[srcIdx] || null : null,
          destination: dstIdx >= 0 ? row.cells[dstIdx] || null : null,
          port: portIdx >= 0 ? row.cells[portIdx] || null : null,
          details: extraCells.length > 0 ? extraCells.join(' · ') : null,
          raw: row.raw,
        };
      });

      return {
        format: 'firewall',
        contextLines: [],
        rules: tableRules,
        protocols: Array.from(
          new Set(tableRules.map((r) => r.protocol).filter((v): v is string => Boolean(v)))
        ),
        actions: Array.from(new Set(tableRules.map((r) => r.actionRaw).filter(Boolean))),
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// 4. Packet Capture & Network Flow Parser
// ---------------------------------------------------------------------------
export function tryParsePcapEvidence(
  content: string,
  hintText: string
): ParsedPcapData | null {
  const lines = content.split(/\r?\n/);

  // Pattern A: tcpdump style
  // 09:14:22.104112 IP 10.10.2.15.51234 > 198.51.100.44.443: Flags [S], seq 123, length 60
  // 2026-11-04 09:14:22.104112 IP 10.10.2.15.51234 > 198.51.100.44.443: ...
  const tcpdumpRe =
    /^((?:\d{4}-\d{2}-\d{2}[T\s])?\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)\s+(IP6?|ARP|ICMP6?|UDP|TCP|DNS|STP|LLDP|VLAN)\s+([^\s:>]+)\s*>\s*([^\s:]+):\s*(.*)$/i;

  // Pattern B: Wireshark/tshark numbered lines
  // 1 0.000000 10.10.1.5 -> 198.51.100.20 TCP 74 52104 -> 443 [SYN] Seq=0 Win=64240
  const tsharkRe =
    /^\s*(\d+)\s+(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?|\d{2}:\d{2}:\d{2}(?:\.\d+)?|\d+\.\d+)\s+(\S+)\s*(?:->|→|>)\s*(\S+)\s+([A-Z0-9/_-]{2,12})\s+(\d+)\s+(.*)$/;

  const packets: PacketEntry[] = [];
  let current: PacketEntry | null = null;
  let nonEmpty = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    nonEmpty += 1;

    const tsMatch = trimmed.match(tsharkRe);
    if (tsMatch) {
      current = {
        id: `pkt-${i + 1}`,
        lineNumber: i + 1,
        endLineNumber: i + 1,
        packetNumber: tsMatch[1],
        timestamp: tsMatch[2],
        source: tsMatch[3],
        destination: tsMatch[4],
        protocol: tsMatch[5],
        length: tsMatch[6],
        info: tsMatch[7].trim(),
        details: [],
        raw,
      };
      packets.push(current);
      continue;
    }

    const tdMatch = trimmed.match(tcpdumpRe);
    if (tdMatch) {
      const info = tdMatch[5].trim();
      const lenMatch = info.match(/\blength\s+(\d+)\b/i);
      const inferredProto =
        /\bFlags\s*\[/i.test(info)
          ? 'TCP'
          : /\bUDP\b/i.test(info)
            ? 'UDP'
            : /\bICMP/i.test(info)
              ? 'ICMP'
              : /\b(?:A\?|AAAA\?|PTR\?|TXT\?|NXDomain|q:)\b/i.test(info)
                ? 'DNS'
                : tdMatch[2].toUpperCase();

      current = {
        id: `pkt-${i + 1}`,
        lineNumber: i + 1,
        endLineNumber: i + 1,
        packetNumber: String(packets.length + 1),
        timestamp: tdMatch[1],
        source: tdMatch[3],
        destination: tdMatch[4],
        protocol: inferredProto,
        length: lenMatch ? lenMatch[1] : null,
        info,
        details: [],
        raw,
      };
      packets.push(current);
      continue;
    }

    // Attach indented payload / hex / continuation lines to the preceding packet
    if (current && (/^\s{2,}/.test(raw) || /^0x[0-9a-f]+:/i.test(trimmed))) {
      current.details.push(raw);
      current.endLineNumber = i + 1;
      current.raw += `\n${raw}`;
    }
  }

  if (packets.length >= 2 && packets.length / Math.max(1, nonEmpty) >= 0.3) {
    const hosts = Array.from(
      new Set(
        packets
          .flatMap((p) => [p.source, p.destination])
          .filter((v): v is string => Boolean(v))
      )
    );
    return {
      format: 'pcap',
      packets,
      protocols: Array.from(
        new Set(packets.map((p) => p.protocol).filter((v): v is string => Boolean(v)))
      ),
      hosts,
    };
  }

  // Pattern C: Delimited packet/flow table (CSV, Pipe, TSV)
  const generic = tryParseGenericTable(content);
  if (generic && generic.rows.length >= 2) {
    const headersLower = generic.headers.map((h) => h.toLowerCase());
    const srcIdx = headersLower.findIndex((h) => /^(src|source|src_ip|source_ip|src_addr)$/.test(h));
    const dstIdx = headersLower.findIndex((h) => /^(dst|dest|destination|dst_ip|dest_ip|dst_addr)$/.test(h));
    const protoIdx = headersLower.findIndex((h) => /^(proto|protocol)$/.test(h));
    const hasPcapSignal =
      /pcap|packet|capture|wireshark|tshark|tcpdump|netflow|flow/i.test(hintText) ||
      headersLower.some((h) => /^(no\.?|pkt|packet|frame|length|len|bytes|flags|info)$/.test(h));

    if (srcIdx >= 0 && dstIdx >= 0 && (protoIdx >= 0 || hasPcapSignal)) {
      const noIdx = headersLower.findIndex((h) => /^(no\.?|#|pkt|packet|frame|id)$/.test(h));
      const timeIdx = headersLower.findIndex((h) => /^(time|timestamp|ts|date)$/.test(h));
      const lenIdx = headersLower.findIndex((h) => /^(len|length|bytes|size)$/.test(h));
      const infoIdx = headersLower.findIndex((h) => /^(info|payload|flags|summary|details|message)$/.test(h));
      const used = new Set([noIdx, timeIdx, srcIdx, dstIdx, protoIdx, lenIdx, infoIdx].filter((n) => n >= 0));

      const tablePackets: PacketEntry[] = generic.rows.map((row) => {
        const extraDetails = row.cells
          .map((cell, idx) => (!used.has(idx) && cell ? `${generic.headers[idx]}: ${cell}` : null))
          .filter((v): v is string => Boolean(v));
        const infoText =
          infoIdx >= 0
            ? row.cells[infoIdx] || ''
            : extraDetails.join(' · ');
        return {
          id: `pkt-${row.lineNumber}`,
          lineNumber: row.lineNumber,
          endLineNumber: row.lineNumber,
          packetNumber: noIdx >= 0 ? row.cells[noIdx] || null : null,
          timestamp: timeIdx >= 0 ? row.cells[timeIdx] || null : null,
          source: row.cells[srcIdx] || null,
          destination: row.cells[dstIdx] || null,
          protocol: protoIdx >= 0 ? row.cells[protoIdx] || null : null,
          length: lenIdx >= 0 ? row.cells[lenIdx] || null : null,
          info: infoText,
          details: infoIdx >= 0 ? extraDetails : [],
          raw: row.raw,
        };
      });

      const hosts = Array.from(
        new Set(
          tablePackets
            .flatMap((p) => [p.source, p.destination])
            .filter((v): v is string => Boolean(v))
        )
      );
      return {
        format: 'pcap',
        packets: tablePackets,
        protocols: Array.from(
          new Set(tablePackets.map((p) => p.protocol).filter((v): v is string => Boolean(v)))
        ),
        hosts,
      };
    }
  }

  // Pattern D: AWS VPC Flow Log v2 space-delimited records
  // e.g. 2 123456789012 eni-0a1b2c3d 10.0.1.15 198.51.100.44 49152 443 6 12 4800 1712912400 1712912460 ACCEPT OK
  const vpcFlowRe =
    /^(\d+)\s+(\d{12}|-)\s+(eni-[a-zA-Z0-9-]+|-)\s+([0-9a-fA-F.:]+|-)\s+([0-9a-fA-F.:]+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(\d+|-)\s+(ACCEPT|REJECT|-)\s+(OK|NODATA|SKIPDATA|-)$/;
  const IANA_PROTO_NAMES: Record<string, string> = {
    '1': 'ICMP',
    '6': 'TCP',
    '17': 'UDP',
    '47': 'GRE',
    '50': 'ESP',
    '58': 'ICMPv6',
  };
  const vpcPackets: PacketEntry[] = [];
  let vpcCandidateLines = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (/^version\s+account-id\s+interface-id\b/i.test(trimmed)) continue;
    vpcCandidateLines += 1;
    const m = trimmed.match(vpcFlowRe);
    if (!m) continue;
    const [, , accountId, eni, srcAddr, dstAddr, srcPort, dstPort, protoNum, pkts, bytes, startEpoch, endEpoch, action, logStatus] = m;
    const proto = IANA_PROTO_NAMES[protoNum] ?? (protoNum === '-' ? null : `IP/${protoNum}`);
    const startSec = Number(startEpoch);
    const tsIso =
      Number.isFinite(startSec) && startSec > 1_000_000_000
        ? new Date(startSec * 1000).toISOString().replace('.000Z', 'Z')
        : startEpoch !== '-'
          ? startEpoch
          : null;
    const srcDisplay = srcAddr !== '-' && srcPort !== '-' ? `${srcAddr}:${srcPort}` : srcAddr !== '-' ? srcAddr : null;
    const dstDisplay = dstAddr !== '-' && dstPort !== '-' ? `${dstAddr}:${dstPort}` : dstAddr !== '-' ? dstAddr : null;
    vpcPackets.push({
      id: `pkt-${i + 1}`,
      lineNumber: i + 1,
      endLineNumber: i + 1,
      packetNumber: String(vpcPackets.length + 1),
      timestamp: tsIso,
      source: srcDisplay,
      destination: dstDisplay,
      protocol: proto,
      length: bytes !== '-' ? bytes : null,
      info: `${action} (${logStatus}) · ${pkts} pkts · ${eni}`,
      details: [
        `Account: ${accountId}`,
        `Interface: ${eni}`,
        `Packets: ${pkts} | Bytes: ${bytes}`,
        `Window: ${startEpoch} -> ${endEpoch}`,
        `Action: ${action} | Log Status: ${logStatus}`,
      ],
      raw,
    });
  }

  if (vpcPackets.length >= 2 && vpcPackets.length / Math.max(1, vpcCandidateLines) >= 0.7) {
    const hosts = Array.from(
      new Set(
        vpcPackets
          .flatMap((p) => [p.source, p.destination])
          .filter((v): v is string => Boolean(v))
      )
    );
    return {
      format: 'pcap',
      packets: vpcPackets,
      protocols: Array.from(
        new Set(vpcPackets.map((p) => p.protocol).filter((v): v is string => Boolean(v)))
      ),
      hosts,
    };
  }

  return null;
}

// ---------------------------------------------------------------------------
// 5. Syslog & Security Log Parser (with multiline continuation preservation)
// ---------------------------------------------------------------------------
interface SingleSyslogParse {
  timestamp: string | null;
  hostname: string | null;
  severity: LogSeverityLevel | null;
  severityRaw: string | null;
  facility: string | null;
  eventType: string | null;
  message: string;
}

function parseSingleSyslogLine(trimmed: string): SingleSyslogParse | null {
  // 1. RFC 5424: <134>1 2026-11-04T09:14:22.123Z edge-fw-01 sshd 1234 ID47 [sd] message
  const rfc5424 = trimmed.match(
    /^<(\d{1,3})>(\d+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(.*)$/
  );
  if (rfc5424) {
    const pri = Number(rfc5424[1]);
    const facilityNum = Math.floor(pri / 8);
    const sevNum = pri % 8;
    const sev = SYSLOG_SEVERITY_NAMES[sevNum] ?? null;
    const facility = SYSLOG_FACILITY_NAMES[facilityNum] ?? `fac${facilityNum}`;
    const timestamp = rfc5424[3] === '-' ? null : rfc5424[3];
    const hostname = rfc5424[4] === '-' ? null : rfc5424[4];
    const appName = rfc5424[5] === '-' ? null : rfc5424[5];
    const msgId = rfc5424[7] === '-' ? null : rfc5424[7];
    const message = rfc5424[8].replace(/^-\s+/, '').trim();
    return {
      timestamp,
      hostname,
      severity: sev,
      severityRaw: sev ? sev.toUpperCase() : null,
      facility,
      eventType: msgId || appName,
      message,
    };
  }

  // 2. Cisco IOS/ASA syslog (optional leading timestamp & host):
  // 2026-11-04T09:14:22Z core-sw-01 %SEC_LOGIN-4-LOGIN_FAILED: Login failed...
  // Nov 04 09:14:22.123: %ASA-4-106023: Deny tcp src...
  const ciscoRe =
    /^(?:<(\d{1,3})>)?(?:(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?|[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+)?(?:([a-zA-Z0-9_.-]+):?\s+)?%([A-Z0-9_]+)-([0-7])-([A-Z0-9_]+):\s*(.*)$/;
  const cisco = trimmed.match(ciscoRe);
  if (cisco) {
    const sevNum = Number(cisco[5]);
    const sev = SYSLOG_SEVERITY_NAMES[sevNum] ?? null;
    const hostCandidate = cisco[3] && !/^\d+$/.test(cisco[3]) ? cisco[3] : null;
    return {
      timestamp: cisco[2] ?? null,
      hostname: hostCandidate,
      severity: sev,
      severityRaw: sev ? `${sev.toUpperCase()} (${sevNum})` : String(sevNum),
      facility: cisco[4],
      eventType: cisco[6],
      message: cisco[7].trim(),
    };
  }

  // 3. ISO-8601 or RFC 3164 syslog line:
  // 2026-11-04T09:14:22Z auth-srv-01 sshd[4821]: Failed password for admin from 198.51.100.12
  // 2026-11-04T09:14:22Z [WARN] auth-srv-01 kernel: ...
  // Nov  4 09:14:22 web-01 nginx[912]: ...
  const stdLog = trimmed.match(
    /^(?:<(\d{1,3})>)?(\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?|[A-Z][a-z]{2}\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?)\s+(.*)$/
  );
  if (stdLog) {
    const pri = stdLog[1] ? Number(stdLog[1]) : null;
    const timestamp = stdLog[2];
    let rest = stdLog[3].trim();

    let severity: LogSeverityLevel | null =
      pri !== null ? (SYSLOG_SEVERITY_NAMES[pri % 8] ?? null) : null;
    let severityRaw: string | null = severity ? severity.toUpperCase() : null;
    let facility: string | null =
      pri !== null ? (SYSLOG_FACILITY_NAMES[Math.floor(pri / 8)] ?? null) : null;
    let hostname: string | null = null;
    let eventType: string | null = null;

    // Leading bracketed or bare severity token: [ERROR], WARN, level=ERROR
    const leadingSev = rest.match(
      /^\[?(EMERG(?:ENCY)?|ALERT|CRIT(?:ICAL)?|FATAL|ERR(?:OR)?|WARN(?:ING)?|NOTICE|INFO(?:RMATIONAL)?|DEBUG)\]?:?\s+(.*)$/i
    );
    if (leadingSev) {
      const normalized = normalizeSeverity(leadingSev[1]);
      if (normalized) {
        severity = normalized;
        severityRaw = leadingSev[1].toUpperCase();
        rest = leadingSev[2].trim();
      }
    }

    // Check key=value fields inside rest
    const kv = parseKeyValuePairs(rest);
    if (Object.keys(kv).length >= 2) {
      hostname = kv.host || kv.hostname || kv.device || kv.node || null;
      const kvSev = kv.severity || kv.level || kv.sev || kv.priority;
      if (kvSev && !severity) {
        severity = normalizeSeverity(kvSev);
        severityRaw = kvSev.toUpperCase();
      }
      facility = kv.facility || kv.service || kv.app || kv.component || facility;
      eventType = kv.event || kv.event_type || kv.eventType || kv.action || kv.type || null;
      const msg = kv.msg || kv.message || rest;
      return {
        timestamp,
        hostname,
        severity,
        severityRaw,
        facility,
        eventType,
        message: msg,
      };
    }

    // Classic syslog "<hostname> <process>[pid]: <message>"
    const hostProc = rest.match(/^([a-zA-Z0-9_.-]+)\s+([a-zA-Z0-9_./-]+)(?:\[\d+\])?:\s*(.*)$/);
    if (hostProc) {
      const firstTokenSev = normalizeSeverity(hostProc[1]);
      if (firstTokenSev && !severity) {
        severity = firstTokenSev;
        severityRaw = hostProc[1].toUpperCase();
        facility = hostProc[2];
      } else {
        hostname = hostProc[1];
        facility = facility ?? hostProc[2];
        eventType = hostProc[2];
      }
      rest = hostProc[3].trim();

      // Check if message starts with explicit severity label
      const msgSev = rest.match(
        /^\[?(EMERG(?:ENCY)?|ALERT|CRIT(?:ICAL)?|FATAL|ERR(?:OR)?|WARN(?:ING)?|NOTICE|INFO|DEBUG)\]?:?\s+(.*)$/i
      );
      if (msgSev && !severity) {
        severity = normalizeSeverity(msgSev[1]);
        severityRaw = msgSev[1].toUpperCase();
        rest = msgSev[2].trim();
      }
    } else {
      // "<hostname> <LEVEL> <message>"
      const hostSev = rest.match(
        /^([a-zA-Z0-9_.-]+)\s+\[?(EMERG(?:ENCY)?|ALERT|CRIT(?:ICAL)?|FATAL|ERR(?:OR)?|WARN(?:ING)?|NOTICE|INFO|DEBUG)\]?:?\s+(.*)$/i
      );
      if (hostSev) {
        hostname = hostSev[1];
        severity = severity ?? normalizeSeverity(hostSev[2]);
        severityRaw = severityRaw ?? hostSev[2].toUpperCase();
        rest = hostSev[3].trim();
      }
    }

    return {
      timestamp,
      hostname,
      severity,
      severityRaw,
      facility,
      eventType,
      message: rest,
    };
  }

  // 4. Pure key=value security log line (without leading timestamp)
  const kvOnly = parseKeyValuePairs(trimmed);
  if (Object.keys(kvOnly).length >= 3) {
    const ts = kvOnly.timestamp || kvOnly.time || kvOnly.ts || null;
    const host = kvOnly.host || kvOnly.hostname || kvOnly.device || null;
    const rawSev = kvOnly.severity || kvOnly.level || kvOnly.sev || null;
    const fac = kvOnly.facility || kvOnly.service || kvOnly.app || null;
    const ev = kvOnly.event || kvOnly.event_type || kvOnly.action || null;
    if (ts || host || rawSev || ev) {
      return {
        timestamp: ts,
        hostname: host,
        severity: normalizeSeverity(rawSev),
        severityRaw: rawSev ? rawSev.toUpperCase() : null,
        facility: fac,
        eventType: ev,
        message: kvOnly.msg || kvOnly.message || trimmed,
      };
    }
  }

  return null;
}

export function tryParseSyslogEvidence(content: string): ParsedSyslogData | null {
  const lines = content.split(/\r?\n/);
  const entries: SyslogEntry[] = [];
  let current: SyslogEntry | null = null;
  let parsedStartCount = 0;
  let nonEmptyCount = 0;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) continue;
    nonEmptyCount += 1;

    const parsed = parseSingleSyslogLine(trimmed);
    if (parsed) {
      parsedStartCount += 1;
      current = {
        id: `log-${i + 1}`,
        lineNumber: i + 1,
        endLineNumber: i + 1,
        timestamp: parsed.timestamp,
        timestampMs: parseTimestampMs(parsed.timestamp),
        hostname: parsed.hostname,
        severity: parsed.severity,
        severityRaw: parsed.severityRaw,
        facility: parsed.facility,
        eventType: parsed.eventType,
        message: parsed.message,
        continuationLines: [],
        raw,
      };
      entries.push(current);
    } else if (current) {
      // Preserve multiline stack traces / continuation entries cleanly
      current.continuationLines.push(raw);
      current.endLineNumber = i + 1;
      current.raw += `\n${raw}`;
    }
  }

  if (parsedStartCount < 2) return null;
  // Ensure majority of non-empty lines were either parsed entries or valid continuations
  const coveredLines = entries.reduce((sum, e) => sum + 1 + e.continuationLines.length, 0);
  if (coveredLines / Math.max(1, nonEmptyCount) < 0.7) return null;

  const hasTimestamp = entries.some((e) => Boolean(e.timestamp));
  const hasHostname = entries.some((e) => Boolean(e.hostname));
  const hasSeverity = entries.some((e) => Boolean(e.severity));
  const hasFacility = entries.some((e) => Boolean(e.facility));
  const hasEventType = entries.some((e) => Boolean(e.eventType));

  // Must have at least 2 structured columns beyond message to justify syslog table view
  const structuredColumnCount = [
    hasTimestamp,
    hasHostname,
    hasSeverity,
    hasFacility,
    hasEventType,
  ].filter(Boolean).length;
  if (structuredColumnCount < 2) return null;

  return {
    format: 'syslog',
    entries,
    columns: {
      hasTimestamp,
      hasHostname,
      hasSeverity,
      hasFacility,
      hasEventType,
    },
    hostnames: Array.from(
      new Set(entries.map((e) => e.hostname).filter((v): v is string => Boolean(v)))
    ).sort(),
    severities: SYSLOG_SEVERITY_NAMES.filter((sev) => entries.some((e) => e.severity === sev)),
    facilities: Array.from(
      new Set(entries.map((e) => e.facility).filter((v): v is string => Boolean(v)))
    ).sort(),
  };
}

// ---------------------------------------------------------------------------
// 6. Network Device Configuration Parser
// ---------------------------------------------------------------------------
function classifyConfigSection(headerLine: string): { title: string; category: string } {
  const lower = headerLine.trim().toLowerCase();
  if (/^(?:interface|set interfaces|interfaces\s*\{)/i.test(lower)) {
    return { title: headerLine.trim(), category: 'Interfaces' };
  }
  if (/^(?:aaa\b|tacacs|radius|username\b|enable\s+|crypto\s+|set system login|set security\s+ike)/i.test(lower)) {
    return { title: 'AAA & Authentication', category: 'AAA' };
  }
  if (/^(?:ip\s+access-list|ipv6\s+access-list|access-list\b|object-group\b|class-map\b|policy-map\b|set firewall|firewall\s*\{|table\s+inet|chain\s+)/i.test(lower)) {
    return { title: headerLine.trim(), category: 'ACLs & Policy' };
  }
  if (/^(?:router\s+|ip\s+route|ipv6\s+route|ip\s+prefix-list|route-map\b|set routing-options|set protocols|protocols\s*\{|routing-options\s*\{)/i.test(lower)) {
    return { title: headerLine.trim(), category: 'Routing' };
  }
  if (/^(?:snmp-server|set snmp|snmp\s*\{)/i.test(lower)) {
    return { title: 'SNMP Configuration', category: 'SNMP' };
  }
  if (/^(?:ntp\b|clock\b|set system ntp)/i.test(lower)) {
    return { title: 'NTP & Time Sync', category: 'NTP' };
  }
  if (/^(?:logging\b|set system syslog|syslog\s*\{)/i.test(lower)) {
    return { title: 'Logging & Syslog', category: 'Logging' };
  }
  if (/^(?:line\s+|vty\b|ip\s+ssh|ssh\b|PermitRootLogin|PasswordAuthentication)/i.test(lower)) {
    return { title: headerLine.trim(), category: 'Management & Lines' };
  }
  if (/^(?:vlan\b|spanning-tree|port-channel)/i.test(lower)) {
    return { title: headerLine.trim(), category: 'Switching & VLANs' };
  }
  return { title: 'System & General', category: 'System' };
}

export function tryParseConfigEvidence(
  content: string,
  hintText: string
): ParsedConfigData | null {
  const lines = content.split(/\r?\n/);
  const nonEmpty = lines.filter((l) => l.trim().length > 0);
  if (nonEmpty.length < 2) return null;

  const ciscoMarkers =
    /^\s*(?:hostname\s+|interface\s+\S+|router\s+(?:bgp|ospf|eigrp|isis|rip)|aaa\s+|ip\s+access-list|access-list\s+\d+|snmp-server\s+|ntp\s+server|logging\s+|line\s+(?:vty|con)|vlan\s+\d+|ip\s+route\s+|switchport\s+|crypto\s+|enable\s+secret|username\s+\S+|service\s+password-encryption|no\s+ip\s+)/im;
  const junosMarkers =
    /^\s*(?:set\s+(?:system|interfaces|protocols|routing-options|firewall|security|snmp)\s+|(?:system|interfaces|protocols|routing-options|firewall|security)\s*\{)/im;
  const linuxConfMarkers =
    /^\s*(?:table\s+inet\s+|chain\s+\w+\s*\{|PermitRootLogin|PasswordAuthentication|PubkeyAuthentication|AllowUsers|ListenAddress|server\s*\{|location\s+\/)/im;

  let markerMatches = 0;
  for (const line of nonEmpty) {
    if (ciscoMarkers.test(line) || junosMarkers.test(line) || linuxConfMarkers.test(line)) {
      markerMatches += 1;
    }
  }

  const hasConfigHint = /config|running-config|startup-config|ios|junos|router|switch|sshd|nginx|nftables/i.test(
    hintText
  );
  if (markerMatches < 2 && !(hasConfigHint && markerMatches >= 1)) {
    return null;
  }

  let vendor = 'Network Device Configuration';
  if (junosMarkers.test(content)) vendor = 'Juniper Junos';
  else if (ciscoMarkers.test(content)) vendor = 'Cisco IOS / IOS-XE / ASA';
  else if (linuxConfMarkers.test(content)) vendor = 'Linux / Service Config';

  // Group into collapsible logical sections while strictly preserving original line order
  const sections: ConfigSection[] = [];
  let braceDepth = 0;

  const startNewSection = (title: string, category: string, lineObj: ConfigLine): ConfigSection => {
    const sec: ConfigSection = {
      id: `cfg-sec-${sections.length + 1}-${lineObj.lineNumber}`,
      title,
      category,
      startLine: lineObj.lineNumber,
      endLine: lineObj.lineNumber,
      lines: [lineObj],
    };
    sections.push(sec);
    return sec;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trim();
    const indent = raw.length - raw.trimStart().length;
    const isComment = trimmed.startsWith('!') || trimmed.startsWith('#');
    const lineObj: ConfigLine = {
      lineNumber: i + 1,
      raw,
      indent,
      isComment,
      isBlank: trimmed.length === 0,
    };
    const currentSection: ConfigSection | undefined = sections[sections.length - 1];

    // Delimiter '!' closes Cisco block if we're in a block section
    if (trimmed === '!') {
      if (currentSection) {
        currentSection.lines.push(lineObj);
        currentSection.endLine = lineObj.lineNumber;
      } else {
        startNewSection('System & General', 'System', lineObj);
      }
      continue;
    }

    const opensBrace = trimmed.endsWith('{');
    const closesBrace = trimmed === '}' || trimmed.startsWith('}');

    if (indent === 0 && braceDepth === 0 && !lineObj.isBlank && !lineObj.isComment) {
      const classified = classifyConfigSection(trimmed);
      const isNamedBlock =
        /^(?:interface|router|ip\s+access-list|ipv6\s+access-list|line\s+|vlan\s+|object-group|policy-map|class-map|table\s+|chain\s+|server\s*\{)/i.test(
          trimmed
        ) || opensBrace;

      if (isNamedBlock) {
        startNewSection(classified.title, classified.category, lineObj);
      } else if (
        currentSection &&
        currentSection.category === classified.category &&
        !/^(?:interface|router|ip\s+access-list|line\s+)/i.test(currentSection.title)
      ) {
        currentSection.lines.push(lineObj);
        currentSection.endLine = lineObj.lineNumber;
      } else {
        startNewSection(classified.title, classified.category, lineObj);
      }
    } else if (currentSection) {
      currentSection.lines.push(lineObj);
      currentSection.endLine = lineObj.lineNumber;
    } else {
      startNewSection('System & General', 'System', lineObj);
    }

    if (opensBrace) braceDepth += 1;
    if (closesBrace) braceDepth = Math.max(0, braceDepth - 1);
  }

  return {
    format: 'config',
    vendor,
    sections,
    totalLines: lines.length,
  };
}

// ---------------------------------------------------------------------------
// 7. Generic Structured Table Parser (CSV / Pipe / TSV / key=value)
// ---------------------------------------------------------------------------
export function tryParseGenericTable(content: string): ParsedGenericTableData | null {
  const lines = content.split(/\r?\n/);
  const nonEmpty = lines
    .map((raw, idx) => ({ raw, trimmed: raw.trim(), lineNumber: idx + 1 }))
    .filter((entry) => entry.trimmed.length > 0 && !isSeparatorLine(entry.trimmed));
  if (nonEmpty.length < 3) return null;

  for (const delimiter of ['|', '\t', ',']) {
    const splitCounts = nonEmpty.map((entry) => splitCsvRow(entry.trimmed, delimiter));
    const colCount = splitCounts[0].length;
    if (colCount >= 3 && colCount <= 10) {
      const consistent = splitCounts.filter((cols) => cols.length === colCount).length;
      if (consistent / splitCounts.length >= 0.8) {
        const headers = splitCounts[0];
        const rows = nonEmpty.slice(1).map((entry, idx) => ({
          id: `tbl-${entry.lineNumber}`,
          lineNumber: entry.lineNumber,
          cells:
            splitCounts[idx + 1].length === colCount
              ? splitCounts[idx + 1]
              : [
                  ...splitCounts[idx + 1],
                  ...Array(Math.max(0, colCount - splitCounts[idx + 1].length)).fill(''),
                ].slice(0, colCount),
          raw: entry.raw,
        }));
        if (rows.length >= 2) {
          return { format: 'table', headers, rows };
        }
      }
    }
  }

  const parsedMaps = nonEmpty.map((entry) => ({
    lineNumber: entry.lineNumber,
    raw: entry.raw,
    pairs: parseKeyValuePairs(entry.trimmed),
  }));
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
      .slice(0, 7)
      .map(([k]) => k);
    if (headers.length >= 3) {
      return {
        format: 'table',
        headers,
        rows: kvLines.map((item) => ({
          id: `tbl-${item.lineNumber}`,
          lineNumber: item.lineNumber,
          cells: headers.map((h) => item.pairs[h] ?? ''),
          raw: item.raw,
        })),
      };
    }
  }

  return null;
}

// ---------------------------------------------------------------------------
// Master Auto-Detector & Dispatcher (100% deterministic, never mutates raw)
// ---------------------------------------------------------------------------
export function parseEvidenceArtifact(artifact: DynamicEvidenceItem): ParsedEvidence {
  const content = artifact.content ?? '';
  const hintText = `${artifact.label} ${artifact.category} ${artifact.formatHint ?? ''}`;

  // 1. JSON / API Response (strict syntax check)
  const jsonParsed = tryParseJsonEvidence(content);
  if (jsonParsed) return jsonParsed;

  // 2. Packet Capture / Network Flows (prioritize when explicit pcap/flow syntax or hint)
  const pcapParsed = tryParsePcapEvidence(content, hintText);
  if (pcapParsed) return pcapParsed;

  // 3. Firewall Rules & ACLs
  const firewallParsed = tryParseFirewallEvidence(content, hintText);
  if (firewallParsed) return firewallParsed;

  // 4. Syslog & Security Logs
  const syslogParsed = tryParseSyslogEvidence(content);
  if (syslogParsed) return syslogParsed;

  // 5. Network Device Configuration
  const configParsed = tryParseConfigEvidence(content, hintText);
  if (configParsed) return configParsed;

  // 6. YAML Configuration / Manifest
  const yamlParsed = tryParseYamlEvidence(content, hintText);
  if (yamlParsed) return yamlParsed;

  // 7. Generic Structured Table (CSV, Pipe, TSV, Key=Value)
  const tableParsed = tryParseGenericTable(content);
  if (tableParsed) return tableParsed;

  // 8. Graceful Raw Text Fallback
  return {
    format: 'raw',
    lines: content.split(/\r?\n/).map((raw, idx) => ({
      lineNumber: idx + 1,
      raw,
    })),
  };
}

export function getFormatDisplayLabel(parsed: ParsedEvidence): string {
  switch (parsed.format) {
    case 'syslog':
      return 'Syslog & Security Telemetry';
    case 'config':
      return parsed.vendor;
    case 'firewall':
      return 'Firewall Rules & ACL';
    case 'pcap':
      return 'Packet Capture & Flows';
    case 'json':
      return parsed.httpStatusLine ? 'HTTP / JSON Response' : 'JSON Telemetry';
    case 'yaml':
      return 'YAML Configuration';
    case 'table':
      return 'Structured Telemetry Table';
    case 'raw':
      return 'Plain Text';
  }
}
