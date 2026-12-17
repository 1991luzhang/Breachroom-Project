/**
 * Shared normalization and deterministic evaluation utilities for Campaign Mode.
 * Used identically by both the browser puzzle components and the authoritative
 * backend validator (server/campaignSpecs.ts) to eliminate frontend/backend drift.
 */

const INVISIBLE_CHARS_RE = /[\u200B-\u200D\u2060\uFEFF]/g;

/**
 * Strips invisible Unicode characters, surrounding quotes/brackets, URL scheme/path/port,
 * defanged IOC notation (`hxxps://`, `[.]`), and trailing DNS root dots, returning a
 * canonical lowercase hostname.
 */
export function normalizeCampaignDomain(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let cleaned = raw
    .replace(INVISIBLE_CHARS_RE, '')
    .trim()
    .replace(/^[<"'`(\[]+|[>"'`)\]]+$/g, '')
    .trim();

  if (!cleaned) return '';

  cleaned = cleaned
    .replace(/^hxxp(s?):\/\//i, 'http$1://')
    .replace(/\[\.\]/g, '.');

  if (/^https?:\/\//i.test(cleaned)) {
    try {
      const parsed = new URL(cleaned);
      cleaned = parsed.hostname;
    } catch {
      cleaned = cleaned.replace(/^https?:\/\//i, '');
    }
  } else if (cleaned.includes('/') || cleaned.includes('?') || cleaned.includes('#')) {
    cleaned = cleaned.split(/[/?#]/)[0] ?? '';
  }

  if (cleaned.includes('@')) {
    cleaned = cleaned.slice(cleaned.lastIndexOf('@') + 1);
  }
  cleaned = cleaned.replace(/:\d+$/, '');
  cleaned = cleaned.trim().replace(/\.+$/, '').toLowerCase();

  return cleaned;
}

/**
 * Normalizes a SHA-256 / hex fingerprint or prefix by stripping optional prefixes
 * (`sha256:`, `sha-256:`, `0x`), colons, hyphens, spaces, and invisible characters.
 */
export function normalizeHexFingerprint(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(INVISIBLE_CHARS_RE, '')
    .trim()
    .replace(/^(?:sha-?256\s*[:=]\s*|0x)/i, '')
    .replace(/[:\-\s]/g, '')
    .toLowerCase();
}

/**
 * Normalizes Room 2 shared password input.
 */
export function normalizeCampaignPassword(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(INVISIBLE_CHARS_RE, '').trim().toLowerCase();
}

/**
 * Normalizes Room 4 override key input (e.g., GATE-7492).
 */
export function normalizeOverrideKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(INVISIBLE_CHARS_RE, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/\s+/g, '')
    .toUpperCase();
}

// ============================================================================
// Shared Room 03 IPv4 CIDR & Firewall ACL Evaluation
// ============================================================================

export function ipv4ToUint32(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value;
}

export function ipInCidr(ip: string, cidr: string): boolean {
  const [networkStr, prefixStr] = cidr.trim().split('/');
  const ipNum = ipv4ToUint32(ip);
  const netNum = ipv4ToUint32(networkStr ?? '');
  if (ipNum === null || netNum === null) return false;
  const prefix = prefixStr === undefined ? 32 : Number(prefixStr);
  if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return false;
  if (prefix === 0) return true;
  const mask = (0xffffffff << (32 - prefix)) >>> 0;
  return (ipNum & mask) === (netNum & mask);
}

export interface Room3RuleDef {
  srcCidr: string;
  dstCidr: string;
  protocol: 'TCP' | 'UDP' | 'ANY';
  ports: number[] | null; // null => ANY
}

export interface Room3Probe {
  id: string;
  label: string;
  srcIp: string;
  dstIp: string;
  dstLabel: string;
  protocol: 'TCP' | 'UDP';
  port: number;
  expectedAction: 'ALLOW' | 'DENY';
}

export const ROOM3_RULE_DEFS: Record<string, Room3RuleDef> = {
  'r-any': { srcCidr: '0.0.0.0/0', dstCidr: '0.0.0.0/0', protocol: 'TCP', ports: [22, 23, 3389] },
  'r-https': { srcCidr: '0.0.0.0/0', dstCidr: '10.20.10.0/24', protocol: 'TCP', ports: [443] },
  'r-ssh-vpn': { srcCidr: '10.8.0.0/24', dstCidr: '10.20.30.10/32', protocol: 'TCP', ports: [22] },
  'r-smb': { srcCidr: '0.0.0.0/0', dstCidr: '10.20.40.0/24', protocol: 'TCP', ports: [445] },
  'r-catchall': { srcCidr: '0.0.0.0/0', dstCidr: '0.0.0.0/0', protocol: 'ANY', ports: null },
};

export const ROOM3_PROBES: readonly Room3Probe[] = [
  { id: 'p1', label: 'Customer HTTPS Request', srcIp: '198.51.100.14', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'TCP', port: 443, expectedAction: 'ALLOW' },
  { id: 'p2', label: 'On-Call Admin VPN SSH', srcIp: '10.8.0.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'ALLOW' },
  { id: 'p3', label: 'External Brute-Force SSH', srcIp: '192.0.2.49', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p4', label: 'Adjacent Subnet SSH (Outside /24)', srcIp: '10.8.1.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p5', label: 'External Telnet Scanner', srcIp: '198.51.100.88', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 23, expectedAction: 'DENY' },
  { id: 'p6', label: 'External SMB Probe', srcIp: '203.0.113.55', dstIp: '10.20.40.15', dstLabel: 'Internal', protocol: 'TCP', port: 445, expectedAction: 'DENY' },
  { id: 'p7', label: 'External RDP Sweep', srcIp: '203.0.113.77', dstIp: '10.20.40.15', dstLabel: 'Internal', protocol: 'TCP', port: 3389, expectedAction: 'DENY' },
  { id: 'p8', label: 'Unauthorized UDP/443 Probe', srcIp: '192.0.2.90', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'UDP', port: 443, expectedAction: 'DENY' },
  { id: 'p9', label: 'Admin VPN SSH to Adjacent Host (/32 Boundary)', srcIp: '10.8.0.42', dstIp: '10.20.30.11', dstLabel: 'Mgmt-Peer', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p10', label: 'Public HTTPS to Adjacent Subnet (/24 Boundary)', srcIp: '198.51.100.14', dstIp: '10.20.11.20', dstLabel: 'App-Tier', protocol: 'TCP', port: 443, expectedAction: 'DENY' },
  { id: 'p11', label: 'Unencrypted HTTP to Web-DMZ', srcIp: '198.51.100.14', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'TCP', port: 80, expectedAction: 'DENY' },
  { id: 'p12', label: 'Admin VPN UDP/22 Protocol Mismatch', srcIp: '10.8.0.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'UDP', port: 22, expectedAction: 'DENY' },
  { id: 'p13', label: 'Admin VPN Upper /24 Host SSH', srcIp: '10.8.0.254', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'ALLOW' },
];

export function matchesFirewallRule(def: Room3RuleDef, probe: Room3Probe): boolean {
  const srcMatch = ipInCidr(probe.srcIp, def.srcCidr);
  const dstMatch = ipInCidr(probe.dstIp, def.dstCidr);
  const protoMatch = def.protocol === 'ANY' || def.protocol === probe.protocol;
  const portMatch = def.ports === null || def.ports.includes(probe.port);
  return srcMatch && dstMatch && protoMatch && portMatch;
}

// ============================================================================
// Shared Room 05 Simulated SQL Injection Sandbox & Bypass Evaluator
// ============================================================================

export interface Room5SandboxUser {
  id: number;
  username: string;
  role: string;
  status: 'active' | 'locked';
}

export interface Room5QueryRow {
  id: string | number;
  role: string;
  username?: string;
  status?: string;
  synthetic?: boolean;
}

export type Room5SandboxOutcome =
  | 'bypassed'
  | 'unauthorized_retrieval'
  | 'normal_login'
  | 'denied'
  | 'syntax_error';

export interface Room5SandboxEvaluation {
  bypassed: boolean;
  outcome: Room5SandboxOutcome;
  technique?: 'comment_truncation' | 'boolean_tautology' | 'union_injection' | 'precedence_bypass';
  interpolatedSql: string;
  rows: Room5QueryRow[];
  authenticatedAs: { id: string | number; role: string; username?: string } | null;
  summary: string;
}

export const ROOM5_SANDBOX_USERS: readonly Room5SandboxUser[] = [
  { id: 1, username: 'admin', role: 'admin', status: 'locked' },
  { id: 2, username: 'j.miller', role: 'analyst', status: 'active' },
  { id: 3, username: 's.patel', role: 'engineer', status: 'active' },
  { id: 4, username: 'svc_audit', role: 'auditor', status: 'active' },
];

type SqlTokenType =
  | 'IDENT'
  | 'KEYWORD'
  | 'STRING'
  | 'NUMBER'
  | 'OP'
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'SEMI'
  | 'EOF';

interface SqlToken {
  type: SqlTokenType;
  value: string;
}

const SQL_KEYWORDS = new Set([
  'AND',
  'OR',
  'NOT',
  'TRUE',
  'FALSE',
  'NULL',
  'IS',
  'UNION',
  'ALL',
  'SELECT',
  'FROM',
  'WHERE',
  'LIMIT',
  'ORDER',
  'BY',
  'ASC',
  'DESC',
]);

const VALID_USER_COLUMNS = new Set(['id', 'username', 'role', 'status']);

function tokenizeSqlFragment(
  sql: string
): { tokens: SqlToken[]; hasComment: boolean } | { error: string } {
  const tokens: SqlToken[] = [];
  let hasComment = false;
  let i = 0;

  while (i < sql.length) {
    const ch = sql[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Single-line SQL comments: -- or #
    if ((ch === '-' && sql[i + 1] === '-') || ch === '#') {
      hasComment = true;
      const nl = sql.indexOf('\n', i);
      if (nl === -1) break;
      i = nl + 1;
      continue;
    }

    // Block comment: /* ... */
    if (ch === '/' && sql[i + 1] === '*') {
      hasComment = true;
      const closeIdx = sql.indexOf('*/', i + 2);
      if (closeIdx === -1) {
        return { error: 'SQL syntax error: unterminated block comment (/*).' };
      }
      i = closeIdx + 2;
      continue;
    }

    // Single-quoted SQL string literal ('' escapes a literal quote)
    if (ch === "'") {
      i++;
      let value = '';
      let closed = false;
      while (i < sql.length) {
        if (sql[i] === "'") {
          if (sql[i + 1] === "'") {
            value += "'";
            i += 2;
            continue;
          }
          closed = true;
          i++;
          break;
        }
        value += sql[i];
        i++;
      }
      if (!closed) {
        return { error: 'SQL syntax error: unterminated single-quoted string literal.' };
      }
      tokens.push({ type: 'STRING', value });
      continue;
    }

    // Numeric literal
    if (/\d/.test(ch)) {
      let start = i;
      while (i < sql.length && /\d/.test(sql[i])) i++;
      if (sql[i] === '.' && /\d/.test(sql[i + 1] ?? '')) {
        i++;
        while (i < sql.length && /\d/.test(sql[i])) i++;
      }
      tokens.push({ type: 'NUMBER', value: sql.slice(start, i) });
      continue;
    }

    // Two-character operators
    const two = sql.slice(i, i + 2);
    if (two === '!=' || two === '<>' || two === '<=' || two === '>=' || two === '||') {
      tokens.push({ type: 'OP', value: two });
      i += 2;
      continue;
    }

    // Single-character operators and punctuation
    if (ch === '=' || ch === '<' || ch === '>' || ch === '-') {
      tokens.push({ type: 'OP', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'LPAREN', value: ch });
      i++;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'RPAREN', value: ch });
      i++;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'COMMA', value: ch });
      i++;
      continue;
    }
    if (ch === ';') {
      tokens.push({ type: 'SEMI', value: ch });
      i++;
      continue;
    }

    // Identifiers & keywords
    if (/[A-Za-z_]/.test(ch)) {
      let start = i;
      while (i < sql.length && /[A-Za-z0-9_]/.test(sql[i])) i++;
      const word = sql.slice(start, i);
      const upper = word.toUpperCase();
      if (SQL_KEYWORDS.has(upper)) {
        tokens.push({ type: 'KEYWORD', value: upper });
      } else {
        tokens.push({ type: 'IDENT', value: word });
      }
      continue;
    }

    return { error: `SQL syntax error: unexpected token "${ch}".` };
  }

  tokens.push({ type: 'EOF', value: '' });
  return { tokens, hasComment };
}

type SqlScalar = string | number | boolean | null;

type SqlExpr =
  | { kind: 'literal'; value: SqlScalar }
  | { kind: 'column'; name: 'id' | 'username' | 'role' | 'status' }
  | { kind: 'not'; expr: SqlExpr }
  | { kind: 'logical'; op: 'AND' | 'OR'; left: SqlExpr; right: SqlExpr }
  | { kind: 'compare'; op: '=' | '!=' | '<>' | '<' | '>' | '<=' | '>='; left: SqlExpr; right: SqlExpr }
  | { kind: 'is'; expr: SqlExpr; negated: boolean; target: 'NULL' | 'TRUE' | 'FALSE' };

interface ParsedUnionBranch {
  all: boolean;
  items: SqlExpr[];
  fromTable: string | null;
  whereExpr: SqlExpr | null;
}

interface ParsedQueryTail {
  whereExpr: SqlExpr;
  orderBy: { key: 'id' | 'role' | 'username' | 'status' | 1 | 2; dir: 'ASC' | 'DESC' } | null;
  limit: number | null;
  unions: ParsedUnionBranch[];
}

class SqlParseError extends Error {}

function parseSqlQueryTail(tokens: SqlToken[]): ParsedQueryTail {
  let pos = 0;

  const peek = (): SqlToken => tokens[pos] ?? { type: 'EOF', value: '' };
  const consume = (): SqlToken => tokens[pos++] ?? { type: 'EOF', value: '' };
  const matchKeyword = (kw: string): boolean => {
    const t = peek();
    if (t.type === 'KEYWORD' && t.value === kw) {
      pos++;
      return true;
    }
    return false;
  };

  function parseOr(): SqlExpr {
    let left = parseAnd();
    while (
      (peek().type === 'KEYWORD' && peek().value === 'OR') ||
      (peek().type === 'OP' && peek().value === '||')
    ) {
      consume();
      const right = parseAnd();
      left = { kind: 'logical', op: 'OR', left, right };
    }
    return left;
  }

  function parseAnd(): SqlExpr {
    let left = parseNot();
    while (matchKeyword('AND')) {
      const right = parseNot();
      left = { kind: 'logical', op: 'AND', left, right };
    }
    return left;
  }

  function parseNot(): SqlExpr {
    if (matchKeyword('NOT')) {
      return { kind: 'not', expr: parseNot() };
    }
    return parseComparison();
  }

  function parseComparison(): SqlExpr {
    const left = parsePrimary();
    const next = peek();

    if (
      next.type === 'OP' &&
      (next.value === '=' ||
        next.value === '!=' ||
        next.value === '<>' ||
        next.value === '<' ||
        next.value === '>' ||
        next.value === '<=' ||
        next.value === '>=')
    ) {
      const op = consume().value as '=' | '!=' | '<>' | '<' | '>' | '<=' | '>=';
      const right = parsePrimary();
      return { kind: 'compare', op, left, right };
    }

    if (matchKeyword('IS')) {
      const negated = matchKeyword('NOT');
      const targetTok = consume();
      if (
        targetTok.type !== 'KEYWORD' ||
        (targetTok.value !== 'NULL' && targetTok.value !== 'TRUE' && targetTok.value !== 'FALSE')
      ) {
        throw new SqlParseError('SQL syntax error: expected NULL, TRUE, or FALSE after IS.');
      }
      return { kind: 'is', expr: left, negated, target: targetTok.value };
    }

    return left;
  }

  function parsePrimary(): SqlExpr {
    const t = peek();

    if (t.type === 'LPAREN') {
      consume();
      const inner = parseOr();
      if (peek().type !== 'RPAREN') {
        throw new SqlParseError('SQL syntax error: missing closing parenthesis ")".');
      }
      consume();
      return inner;
    }

    if (t.type === 'STRING') {
      consume();
      return { kind: 'literal', value: t.value };
    }

    if (t.type === 'NUMBER') {
      consume();
      return { kind: 'literal', value: Number(t.value) };
    }

    if (t.type === 'OP' && t.value === '-') {
      consume();
      const num = consume();
      if (num.type !== 'NUMBER') {
        throw new SqlParseError('SQL syntax error: expected number after unary "-".');
      }
      return { kind: 'literal', value: -Number(num.value) };
    }

    if (t.type === 'KEYWORD') {
      if (t.value === 'TRUE') {
        consume();
        return { kind: 'literal', value: true };
      }
      if (t.value === 'FALSE') {
        consume();
        return { kind: 'literal', value: false };
      }
      if (t.value === 'NULL') {
        consume();
        return { kind: 'literal', value: null };
      }
    }

    if (t.type === 'IDENT') {
      consume();
      const lower = t.value.toLowerCase();
      if (!VALID_USER_COLUMNS.has(lower)) {
        throw new SqlParseError(`SQL error: unknown column "${t.value}".`);
      }
      return { kind: 'column', name: lower as 'id' | 'username' | 'role' | 'status' };
    }

    throw new SqlParseError(
      t.type === 'EOF'
        ? 'SQL syntax error: unexpected end of expression.'
        : `SQL syntax error: unexpected token "${t.value}".`
    );
  }

  const whereExpr = parseOr();

  let orderBy: ParsedQueryTail['orderBy'] = null;
  let limit: number | null = null;
  const unions: ParsedUnionBranch[] = [];

  while (matchKeyword('UNION')) {
    const all = matchKeyword('ALL');
    if (!matchKeyword('SELECT')) {
      throw new SqlParseError('SQL syntax error: expected SELECT after UNION.');
    }
    const items: SqlExpr[] = [parsePrimary()];
    while (peek().type === 'COMMA') {
      consume();
      items.push(parsePrimary());
    }
    if (items.length !== 2) {
      throw new SqlParseError(
        `SQL error: UNION SELECT column count mismatch — expected 2 columns (id, role), got ${items.length}.`
      );
    }

    let fromTable: string | null = null;
    let unionWhere: SqlExpr | null = null;
    if (matchKeyword('FROM')) {
      const tbl = consume();
      if (tbl.type !== 'IDENT') {
        throw new SqlParseError('SQL syntax error: expected table name after FROM.');
      }
      if (tbl.value.toLowerCase() !== 'users') {
        throw new SqlParseError(`SQL error: table "${tbl.value}" does not exist.`);
      }
      fromTable = 'users';
      if (matchKeyword('WHERE')) {
        unionWhere = parseOr();
      }
    }

    unions.push({ all, items, fromTable, whereExpr: unionWhere });
  }

  if (matchKeyword('ORDER')) {
    if (!matchKeyword('BY')) {
      throw new SqlParseError('SQL syntax error: expected BY after ORDER.');
    }
    const keyTok = consume();
    let key: 'id' | 'role' | 'username' | 'status' | 1 | 2;
    if (keyTok.type === 'NUMBER' && (keyTok.value === '1' || keyTok.value === '2')) {
      key = Number(keyTok.value) as 1 | 2;
    } else if (keyTok.type === 'IDENT' && VALID_USER_COLUMNS.has(keyTok.value.toLowerCase())) {
      key = keyTok.value.toLowerCase() as 'id' | 'role' | 'username' | 'status';
    } else {
      throw new SqlParseError(`SQL error: invalid ORDER BY target "${keyTok.value}".`);
    }
    let dir: 'ASC' | 'DESC' = 'ASC';
    if (matchKeyword('DESC')) dir = 'DESC';
    else matchKeyword('ASC');
    orderBy = { key, dir };
  }

  if (matchKeyword('LIMIT')) {
    const limTok = consume();
    if (limTok.type !== 'NUMBER' || !Number.isInteger(Number(limTok.value)) || Number(limTok.value) < 0) {
      throw new SqlParseError('SQL syntax error: LIMIT requires a non-negative integer.');
    }
    limit = Number(limTok.value);
  }

  if (peek().type === 'SEMI') {
    consume();
    if (peek().type !== 'EOF') {
      throw new SqlParseError('SQL error: stacked / multi-statement queries are not permitted.');
    }
  }

  if (peek().type !== 'EOF') {
    throw new SqlParseError(`SQL syntax error: unexpected token "${peek().value}".`);
  }

  return { whereExpr, orderBy, limit, unions };
}

function toSqlTruth(val: SqlScalar): boolean | null {
  if (val === null) return null;
  if (typeof val === 'boolean') return val;
  if (typeof val === 'number') return val !== 0;
  if (typeof val === 'string') {
    return /^-?\d+(?:\.\d+)?$/.test(val.trim()) ? Number(val.trim()) !== 0 : false;
  }
  return false;
}

function compareSqlValues(
  op: '=' | '!=' | '<>' | '<' | '>' | '<=' | '>=',
  left: SqlScalar,
  right: SqlScalar
): boolean | null {
  // ISO/IEC 9075 SQL three-valued logic: comparing any value against NULL yields UNKNOWN (null)
  if (left === null || right === null) return null;

  let a: string | number | boolean = left;
  let b: string | number | boolean = right;

  if (typeof a === 'number' && typeof b === 'string' && /^-?\d+(?:\.\d+)?$/.test(b.trim())) {
    b = Number(b.trim());
  } else if (typeof b === 'number' && typeof a === 'string' && /^-?\d+(?:\.\d+)?$/.test(a.trim())) {
    a = Number(a.trim());
  }

  if (typeof a !== typeof b) {
    return op === '!=' || op === '<>';
  }

  switch (op) {
    case '=':
      return a === b;
    case '!=':
    case '<>':
      return a !== b;
    case '<':
      return a < b;
    case '>':
      return a > b;
    case '<=':
      return a <= b;
    case '>=':
      return a >= b;
  }
}

function evalSqlExpr(expr: SqlExpr, row: Room5SandboxUser | null): SqlScalar {
  switch (expr.kind) {
    case 'literal':
      return expr.value;
    case 'column':
      if (!row) {
        throw new SqlParseError(`SQL error: column "${expr.name}" requires a FROM users clause.`);
      }
      return row[expr.name];
    case 'not': {
      const truth = toSqlTruth(evalSqlExpr(expr.expr, row));
      return truth === null ? null : !truth;
    }
    case 'logical': {
      const l = toSqlTruth(evalSqlExpr(expr.left, row));
      const r = toSqlTruth(evalSqlExpr(expr.right, row));
      if (expr.op === 'AND') {
        if (l === false || r === false) return false;
        if (l === true && r === true) return true;
        return null;
      }
      if (l === true || r === true) return true;
      if (l === false && r === false) return false;
      return null;
    }
    case 'compare':
      return compareSqlValues(expr.op, evalSqlExpr(expr.left, row), evalSqlExpr(expr.right, row));
    case 'is': {
      const val = evalSqlExpr(expr.expr, row);
      let matched = false;
      if (expr.target === 'NULL') {
        matched = val === null;
      } else if (expr.target === 'TRUE') {
        matched = toSqlTruth(val) === true;
      } else if (expr.target === 'FALSE') {
        matched = toSqlTruth(val) === false;
      }
      return expr.negated ? !matched : matched;
    }
  }
}

function isStatusActiveEquality(expr: SqlExpr): boolean {
  if (expr.kind !== 'compare' || expr.op !== '=') return false;
  return (
    (expr.left.kind === 'column' &&
      expr.left.name === 'status' &&
      expr.right.kind === 'literal' &&
      expr.right.value === 'active') ||
    (expr.right.kind === 'column' &&
      expr.right.name === 'status' &&
      expr.left.kind === 'literal' &&
      expr.left.value === 'active')
  );
}

function hasTrailingStatusActiveFilter(expr: SqlExpr): boolean {
  if (expr.kind === 'logical' && expr.op === 'OR') {
    return hasTrailingStatusActiveFilter(expr.right);
  }
  if (expr.kind === 'logical' && expr.op === 'AND') {
    return isStatusActiveEquality(expr.right) || hasTrailingStatusActiveFilter(expr.right);
  }
  return false;
}

function isPrecedenceDecoupledStatusFilter(expr: SqlExpr): boolean {
  return expr.kind === 'logical' && expr.op === 'OR' && hasTrailingStatusActiveFilter(expr.right);
}

export function evaluateSimulatedSqlSandbox(rawInput: string): Room5SandboxEvaluation {
  const input = rawInput.replace(INVISIBLE_CHARS_RE, '').slice(0, 200);
  const interpolatedSql = `SELECT id, role FROM users WHERE username = '${input}' AND status = 'active';`;

  // Fast path for non-injected input (no single quote breakout)
  if (!input.includes("'")) {
    const matched = ROOM5_SANDBOX_USERS.filter(
      (u) => u.username === input && u.status === 'active'
    );
    if (matched.length > 0) {
      const user = matched[0];
      return {
        bypassed: false,
        outcome: 'normal_login',
        interpolatedSql,
        rows: [
          {
            id: user.id,
            role: user.role,
            username: user.username,
            status: user.status,
          },
        ],
        authenticatedAs: { id: user.id, role: user.role, username: user.username },
        summary: `Input stayed inside the single-quoted literal and matched active user "${user.username}" normally — no SQL injection occurred.`,
      };
    }

    const lockedMatch = ROOM5_SANDBOX_USERS.find((u) => u.username === input && u.status !== 'active');
    return {
      bypassed: false,
      outcome: 'denied',
      interpolatedSql,
      rows: [],
      authenticatedAs: null,
      summary: lockedMatch
        ? `0 rows returned: account "${lockedMatch.username}" has status = '${lockedMatch.status}', so AND status = 'active' denied login.`
        : '0 rows returned: input stayed inside the single-quoted literal and matched no active user. Login denied.',
    };
  }

  const quoteIdx = input.indexOf("'");
  const preQuoteUsername = input.slice(0, quoteIdx);
  const sqlAfterWhere = `username = '${input}' AND status = 'active'`;

  const lexed = tokenizeSqlFragment(sqlAfterWhere);
  if ('error' in lexed) {
    return {
      bypassed: false,
      outcome: 'syntax_error',
      interpolatedSql,
      rows: [],
      authenticatedAs: null,
      summary: lexed.error,
    };
  }

  let parsed: ParsedQueryTail;
  try {
    parsed = parseSqlQueryTail(lexed.tokens);
  } catch (err) {
    return {
      bypassed: false,
      outcome: 'syntax_error',
      interpolatedSql,
      rows: [],
      authenticatedAs: null,
      summary: err instanceof Error ? err.message : 'SQL syntax error while parsing query.',
    };
  }

  let resultRows: Room5QueryRow[] = [];
  try {
    for (const user of ROOM5_SANDBOX_USERS) {
      if (toSqlTruth(evalSqlExpr(parsed.whereExpr, user)) === true) {
        resultRows.push({
          id: user.id,
          role: user.role,
          username: user.username,
          status: user.status,
        });
      }
    }

    for (const branch of parsed.unions) {
      const branchRows: Room5QueryRow[] = [];
      if (branch.fromTable === 'users') {
        for (const user of ROOM5_SANDBOX_USERS) {
          if (!branch.whereExpr || toSqlTruth(evalSqlExpr(branch.whereExpr, user)) === true) {
            const v0 = evalSqlExpr(branch.items[0], user);
            const v1 = evalSqlExpr(branch.items[1], user);
            branchRows.push({
              id: typeof v0 === 'number' || typeof v0 === 'string' ? v0 : String(v0),
              role: String(v1 ?? ''),
              username: user.username,
              status: user.status,
              synthetic: true,
            });
          }
        }
      } else {
        const v0 = evalSqlExpr(branch.items[0], null);
        const v1 = evalSqlExpr(branch.items[1], null);
        branchRows.push({
          id: typeof v0 === 'number' || typeof v0 === 'string' ? v0 : String(v0),
          role: String(v1 ?? ''),
          synthetic: true,
        });
      }

      if (branch.all) {
        resultRows.push(...branchRows);
      } else {
        const seen = new Set(resultRows.map((r) => `${String(r.id)}\0${r.role}`));
        for (const r of branchRows) {
          const key = `${String(r.id)}\0${r.role}`;
          if (!seen.has(key)) {
            seen.add(key);
            resultRows.push(r);
          }
        }
      }
    }
  } catch (err) {
    return {
      bypassed: false,
      outcome: 'syntax_error',
      interpolatedSql,
      rows: [],
      authenticatedAs: null,
      summary: err instanceof Error ? err.message : 'SQL execution error.',
    };
  }

  if (parsed.orderBy) {
    const { key, dir } = parsed.orderBy;
    const factor = dir === 'DESC' ? -1 : 1;
    resultRows = [...resultRows].sort((a, b) => {
      const av = key === 1 || key === 'id' ? a.id : key === 2 || key === 'role' ? a.role : a[key] ?? '';
      const bv = key === 1 || key === 'id' ? b.id : key === 2 || key === 'role' ? b.role : b[key] ?? '';
      if (av === bv) return 0;
      return av > bv ? factor : -factor;
    });
  }

  if (parsed.limit !== null) {
    resultRows = resultRows.slice(0, parsed.limit);
  }

  if (resultRows.length === 0) {
    return {
      bypassed: false,
      outcome: 'denied',
      interpolatedSql,
      rows: [],
      authenticatedAs: null,
      summary:
        'Query executed with valid SQL syntax, but the complete WHERE clause evaluated false for every record (0 rows returned). Login denied.',
    };
  }

  const firstRow = resultRows[0];
  const firstRowIsUnauthorized =
    firstRow.synthetic === true ||
    firstRow.status !== 'active' ||
    firstRow.username !== preQuoteUsername;
  const extraUnauthorizedRows = resultRows
    .slice(1)
    .filter(
      (row) =>
        row.synthetic === true ||
        row.status !== 'active' ||
        row.username !== preQuoteUsername
    );

  if (!firstRowIsUnauthorized && extraUnauthorizedRows.length > 0) {
    return {
      bypassed: false,
      outcome: 'unauthorized_retrieval',
      interpolatedSql,
      rows: resultRows,
      authenticatedAs: {
        id: firstRow.id,
        role: firstRow.role,
        username: firstRow.username,
      },
      summary: `Unauthorized record retrieval occurred (${resultRows.length} rows returned, exposing ${extraUnauthorizedRows.length} additional account(s)), but because the first row is still the already-active account "${firstRow.username}", no authentication bypass occurred.`,
    };
  }

  if (!firstRowIsUnauthorized) {
    return {
      bypassed: false,
      outcome: 'normal_login',
      interpolatedSql,
      rows: resultRows,
      authenticatedAs: {
        id: firstRow.id,
        role: firstRow.role,
        username: firstRow.username,
      },
      summary: `Query returned only the already-active account "${firstRow.username}" — neither status = 'active' nor another user's identity was bypassed.`,
    };
  }

  const trailingStatusActiveIntact = hasTrailingStatusActiveFilter(parsed.whereExpr);
  const precedenceDecoupled = isPrecedenceDecoupledStatusFilter(parsed.whereExpr);
  const firstIsSynthetic = firstRow.synthetic === true;
  const firstIsLocked = firstRow.status && firstRow.status !== 'active';

  let technique: Room5SandboxEvaluation['technique'];
  let summary: string;

  if (parsed.unions.length > 0 && resultRows.some((r) => r.synthetic)) {
    technique = 'union_injection';
    summary = `UNION SELECT injected a forged result row (id=${firstRow.id}, role="${firstRow.role}"), causing the login handler to issue an unauthorized session.`;
  } else if (lexed.hasComment && !trailingStatusActiveIntact && firstIsLocked) {
    technique = 'comment_truncation';
    summary = `SQL comment truncated the original AND status = 'active' clause, allowing the evaluated WHERE predicate to return locked account "${firstRow.username}" (role="${firstRow.role}") and issue an unauthorized session.`;
  } else if (precedenceDecoupled && firstIsLocked) {
    technique = 'precedence_bypass';
    summary = `SQL operator precedence (AND binds tighter than OR) decoupled the left-hand OR branch from the trailing AND status = 'active' filter, returning locked account "${firstRow.username}" (role="${firstRow.role}") and issuing an unauthorized session.`;
  } else if (trailingStatusActiveIntact) {
    technique = 'boolean_tautology';
    summary = `Injected OR predicate matched ${resultRows.length} active row(s) while the trailing AND status = 'active' clause still filtered locked accounts; the login handler minted an unauthorized session as "${firstRow.username}" (role="${firstRow.role}") without a valid username.`;
  } else {
    technique = 'boolean_tautology';
    summary = firstIsSynthetic
      ? `Injected predicate returned a synthetic row (id=${firstRow.id}, role="${firstRow.role}"), bypassing authentication.`
      : `Injected predicate bypassed both username matching and the trailing AND status = 'active' filter, returning ${resultRows.length} row(s) and authenticating as "${firstRow.username}" (role="${firstRow.role}").`;
  }

  return {
    bypassed: true,
    outcome: 'bypassed',
    technique,
    interpolatedSql,
    rows: resultRows,
    authenticatedAs: {
      id: firstRow.id,
      role: firstRow.role,
      username: firstRow.username,
    },
    summary,
  };
}

export function isValidSimulatedSqlBypass(rawInput: string): boolean {
  return evaluateSimulatedSqlSandbox(rawInput).bypassed;
}

