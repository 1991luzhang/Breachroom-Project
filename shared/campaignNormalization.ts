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
  srcIp: string;
  dstIp: string;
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
  { id: 'p1', srcIp: '198.51.100.14', dstIp: '10.20.10.20', protocol: 'TCP', port: 443, expectedAction: 'ALLOW' },
  { id: 'p2', srcIp: '10.8.0.42', dstIp: '10.20.30.10', protocol: 'TCP', port: 22, expectedAction: 'ALLOW' },
  { id: 'p3', srcIp: '192.0.2.49', dstIp: '10.20.30.10', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p4', srcIp: '10.8.1.42', dstIp: '10.20.30.10', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p5', srcIp: '198.51.100.88', dstIp: '10.20.30.10', protocol: 'TCP', port: 23, expectedAction: 'DENY' },
  { id: 'p6', srcIp: '203.0.113.55', dstIp: '10.20.40.15', protocol: 'TCP', port: 445, expectedAction: 'DENY' },
  { id: 'p7', srcIp: '203.0.113.77', dstIp: '10.20.40.15', protocol: 'TCP', port: 3389, expectedAction: 'DENY' },
  { id: 'p8', srcIp: '192.0.2.90', dstIp: '10.20.10.20', protocol: 'UDP', port: 443, expectedAction: 'DENY' },
];

export function matchesFirewallRule(def: Room3RuleDef, probe: Room3Probe): boolean {
  const srcMatch = ipInCidr(probe.srcIp, def.srcCidr);
  const dstMatch = ipInCidr(probe.dstIp, def.dstCidr);
  const protoMatch = def.protocol === 'ANY' || def.protocol === probe.protocol;
  const portMatch = def.ports === null || def.ports.includes(probe.port);
  return srcMatch && dstMatch && protoMatch && portMatch;
}

// ============================================================================
// Shared Room 05 Simulated SQL Injection Bypass Evaluator
// ============================================================================

const ACTIVE_SANDBOX_USERS = new Set(['admin', 'j.miller', 's.patel', 'svc_audit']);

export function isValidSimulatedSqlBypass(rawInput: string): boolean {
  const input = rawInput.replace(INVISIBLE_CHARS_RE, '').slice(0, 200).trim();
  if (!input.includes("'")) return false;

  const quoteIdx = input.indexOf("'");
  const beforeQuote = input.slice(0, quoteIdx).trim().toLowerCase();
  const afterQuote = input.slice(quoteIdx + 1).trim();
  if (!afterQuote) return false;

  // 1. Comment-based bypass targeting an active account (e.g. admin'-- , admin' -- , admin'# , admin'/*)
  if (ACTIVE_SANDBOX_USERS.has(beforeQuote) && /^(--|#|\/\*)/.test(afterQuote)) {
    return true;
  }

  // 2. Boolean OR tautology after closing quote
  const orMatch = /^(?:or|\|\|)\s+(.+)$/i.exec(afterQuote);
  if (orMatch) {
    const expr = orMatch[1].replace(/(--|#|\/\*).*$/, '').trim();
    if (/^true\b/i.test(expr)) return true;
    if (/^1\b/.test(expr) && !/^1\s*=\s*0/i.test(expr)) return true;
    if (/^not\s+false\b/i.test(expr)) return true;

    const strEq = /^'([^']*)'\s*=\s*'([^']*)'?/.exec(expr);
    if (strEq && strEq[1] === strEq[2]) return true;

    const numCmp = /^(-?\d+)\s*(=|!=|<>|>|<|>=|<=)\s*(-?\d+)/.exec(expr);
    if (numCmp) {
      const a = Number(numCmp[1]);
      const op = numCmp[2];
      const b = Number(numCmp[3]);
      if (op === '=' && a === b) return true;
      if ((op === '!=' || op === '<>') && a !== b) return true;
      if (op === '>' && a > b) return true;
      if (op === '<' && a < b) return true;
      if (op === '>=' && a >= b) return true;
      if (op === '<=' && a <= b) return true;
    }
  }

  // 3. UNION SELECT injection after closing quote
  if (/^union\s+(all\s+)?select\s+/i.test(afterQuote)) {
    return true;
  }

  return false;
}
