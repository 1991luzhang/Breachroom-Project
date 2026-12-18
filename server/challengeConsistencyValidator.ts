import type { NetworkTopologyData } from './scenarioQuality';
import type { CanonicalScenario } from './scenarioPipeline';
import {
  validateEvidenceGrounding,
  type EvidenceGroundingInput,
  type GroundingArtifact,
  type GroundingSupportingEvidence,
  type GroundingRubricItem,
  type GroundingAcademyRule,
} from './evidenceGroundingValidator';

export type ConsistencyIssueCode =
  | 'TITLE_CONTRADICTS_EVIDENCE'
  | 'TITLE_LEAKS_SOLUTION'
  | 'SUBNET_CIDR_MISMATCH'
  | 'PROTOCOL_PORT_MISMATCH'
  | 'FIREWALL_ACL_LOG_CONFLICT'
  | 'TOPOLOGY_CONFIG_CONFLICT'
  | 'AAA_FALLBACK_CONFLICT'
  | 'DNS_EMAIL_RECORD_CONFLICT'
  | 'CERTIFICATE_SOLUTION_CONFLICT'
  | 'ROUTING_SWITCHING_CONFLICT'
  | 'CLOUD_IAM_K8S_CONFLICT'
  | 'TIMELINE_CHRONOLOGY_CONFLICT'
  | 'RUBRIC_SOLUTION_CONTRADICTION'
  | 'HINT_CONSISTENCY_ERROR'
  | 'TASK_UNSOLVABLE_FROM_EVIDENCE'
  | 'FEEDBACK_CONTRADICTION';

export type ConsistencySeverity = 'critical' | 'major' | 'minor';

export interface ChallengeConsistencyIssue {
  code: ConsistencyIssueCode;
  severity: ConsistencySeverity;
  domain: string;
  section: string;
  evidenceId?: string;
  description: string;
  suggestedFix: string;
}

export interface ParsedAclRule {
  artifactId: string;
  lineNumber: number;
  aclName?: string;
  seq: number | null;
  action: 'permit' | 'deny';
  proto: string; // 'tcp' | 'udp' | 'ip' | 'icmp' | 'any'
  srcCidr: string; // 'any' or 'x.x.x.x/len'
  dstCidr: string; // 'any' or 'x.x.x.x/len'
  dstPort: number | null;
  rawLine: string;
}

export interface ParsedFirewallLog {
  artifactId: string;
  lineNumber: number;
  aclName?: string;
  ruleSeq: number | null;
  action: 'permit' | 'deny';
  proto: string;
  srcIp: string;
  dstIp: string;
  dstPort: number | null;
  rawLine: string;
}

export interface ParsedCertificateInfo {
  artifactId: string;
  cn?: string;
  sans: string[];
  issuer?: string;
  notBeforeMs?: number;
  notAfterMs?: number;
  notBeforeRaw?: string;
  notAfterRaw?: string;
  selfSigned: boolean;
}

export interface ParsedTimelinePoint {
  artifactId: string;
  lineNumber: number;
  raw: string;
  epochMs: number;
  lineText: string;
}

export interface ParsedRouteEntry {
  artifactId: string;
  lineNumber: number;
  prefix: string;
  prefixLen: number;
  nextHop: string;
  rawLine: string;
}

export interface AuthoritativeScenarioFacts {
  id: string;
  mode: 'campaign' | 'academy' | 'dynamic';
  domain: string;
  difficulty?: string;
  devices: Array<{
    name: string;
    ips: string[];
    interfaces: string[];
    zone?: string;
    platform?: string;
  }>;
  ipAddresses: string[];
  subnets: string[];
  vlans: number[];
  vrfs: string[];
  aclRules: ParsedAclRule[];
  firewallLogs: ParsedFirewallLog[];
  aaaMethodLists: Array<{ artifactId: string; lineNumber: number; methods: string[]; rawLine: string }>;
  aaaServerResponses: Array<{
    artifactId: string;
    lineNumber: number;
    serverType: 'tacacs+' | 'radius';
    outcome: 'rejected' | 'unreachable' | 'accepted';
    rawLine: string;
  }>;
  spfRecords: Array<{ artifactId: string; domain?: string; qualifier: '-all' | '~all' | '?all' | '+all'; raw: string }>;
  dmarcRecords: Array<{ artifactId: string; policy: 'none' | 'quarantine' | 'reject'; raw: string }>;
  dkimResults: Array<{ artifactId: string; result: 'pass' | 'fail'; signingDomain?: string; raw: string }>;
  emailHeaders: {
    returnPath?: string;
    headerFrom?: string;
    replyTo?: string;
  };
  certificates: ParsedCertificateInfo[];
  routes: ParsedRouteEntry[];
  trunkAllowedVlans: Array<{ artifactId: string; lineNumber: number; allowedVlans: number[]; rawLine: string }>;
  iamDenyStatements: Array<{ artifactId: string; actions: string[]; resources: string[] }>;
  k8sPrivilegedValues: Array<{ artifactId: string; lineNumber: number; privileged: boolean }>;
  timelinePoints: ParsedTimelinePoint[];
  evidenceIds: string[];
  intentionalDiscrepancySignals: string[];
}

export interface AcademyConsistencyField {
  id: string;
  label: string;
  prompt: string;
  type: string;
  required?: boolean;
  weight?: number;
  options?: Array<{ id: string; label: string; description?: string }>;
}

export interface ChallengeConsistencyInput extends EvidenceGroundingInput {
  difficulty?: string;
  canonical?: CanonicalScenario | null;
  investigationFields?: AcademyConsistencyField[];
  academyCanonicalAnswersByField?: Record<string, string | string[]>;
  academyGradingRulesFull?: Array<
    GroundingAcademyRule & {
      critical?: boolean;
      acceptedPatterns?: string[];
      forbiddenPatterns?: string[];
    }
  >;
  /**
   * Optional flag to also run evidence grounding inside consistency validation.
   * Defaults to false when caller already runs validateEvidenceGrounding separately.
   */
  includeEvidenceGrounding?: boolean;
}

export interface ChallengeConsistencyReport {
  valid: boolean;
  facts: AuthoritativeScenarioFacts;
  issues: ChallengeConsistencyIssue[];
  counts: {
    critical: number;
    major: number;
    minor: number;
  };
}

// ============================================================================
// IPv4 / CIDR Math Utilities
// ============================================================================

export function parseIpv4ToUint32(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

export function cidrContainsIpv4(cidr: string, ip: string): boolean | null {
  const trimmed = cidr.trim().toLowerCase();
  if (trimmed === 'any' || trimmed === '0.0.0.0/0') return true;
  const match = trimmed.match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,2}))?$/);
  if (!match) return null;
  const netInt = parseIpv4ToUint32(match[1]);
  const ipInt = parseIpv4ToUint32(ip);
  if (netInt === null || ipInt === null) return null;
  const prefixLen = match[2] !== undefined ? Number(match[2]) : 32;
  if (!Number.isInteger(prefixLen) || prefixLen < 0 || prefixLen > 32) return null;
  if (prefixLen === 0) return true;
  const mask = (0xffffffff << (32 - prefixLen)) >>> 0;
  return (netInt & mask) === (ipInt & mask);
}

function wildcardToPrefixLength(wildcard: string): number | null {
  const wInt = parseIpv4ToUint32(wildcard);
  if (wInt === null) return null;
  const mask = (~wInt) >>> 0;
  // Verify contiguous 1s followed by 0s
  const inverted = (~mask) >>> 0;
  if (((inverted + 1) & inverted) !== 0) return null;
  let bits = 0;
  let cur = mask;
  while (cur !== 0) {
    bits += cur & 1;
    cur >>>= 1;
  }
  return bits;
}

function subnetMaskToPrefixLength(maskStr: string): number | null {
  const maskInt = parseIpv4ToUint32(maskStr);
  if (maskInt === null) return null;
  const inverted = (~maskInt) >>> 0;
  if (((inverted + 1) & inverted) !== 0) return null;
  let bits = 0;
  let cur = maskInt;
  while (cur !== 0) {
    bits += cur & 1;
    cur >>>= 1;
  }
  return bits;
}

// ============================================================================
// Standard Protocol <-> Well-Known Port Table
// ============================================================================

const WELL_KNOWN_PORT_TO_SERVICE: Record<number, { names: string[]; transport: 'tcp' | 'udp' | 'both' }> = {
  20: { names: ['ftp-data', 'ftp'], transport: 'tcp' },
  21: { names: ['ftp'], transport: 'tcp' },
  22: { names: ['ssh', 'sftp', 'scp'], transport: 'tcp' },
  23: { names: ['telnet'], transport: 'tcp' },
  25: { names: ['smtp'], transport: 'tcp' },
  53: { names: ['dns'], transport: 'both' },
  67: { names: ['dhcp', 'bootp'], transport: 'udp' },
  68: { names: ['dhcp', 'bootp'], transport: 'udp' },
  69: { names: ['tftp'], transport: 'udp' },
  80: { names: ['http'], transport: 'tcp' },
  88: { names: ['kerberos'], transport: 'both' },
  110: { names: ['pop3'], transport: 'tcp' },
  123: { names: ['ntp'], transport: 'udp' },
  143: { names: ['imap'], transport: 'tcp' },
  161: { names: ['snmp'], transport: 'udp' },
  162: { names: ['snmptrap', 'snmp'], transport: 'udp' },
  179: { names: ['bgp'], transport: 'tcp' },
  389: { names: ['ldap'], transport: 'both' },
  443: { names: ['https', 'tls', 'ssl', 'http/3', 'quic'], transport: 'both' },
  445: { names: ['smb', 'cifs'], transport: 'tcp' },
  465: { names: ['smtps', 'smtp'], transport: 'tcp' },
  514: { names: ['syslog'], transport: 'both' },
  587: { names: ['smtp', 'submission'], transport: 'tcp' },
  636: { names: ['ldaps', 'ldap'], transport: 'tcp' },
  993: { names: ['imaps', 'imap'], transport: 'tcp' },
  995: { names: ['pop3s', 'pop3'], transport: 'tcp' },
  1433: { names: ['mssql', 'sqlserver'], transport: 'tcp' },
  1521: { names: ['oracle'], transport: 'tcp' },
  1812: { names: ['radius'], transport: 'udp' },
  1813: { names: ['radius'], transport: 'udp' },
  2049: { names: ['nfs'], transport: 'both' },
  3306: { names: ['mysql', 'mariadb'], transport: 'tcp' },
  3389: { names: ['rdp'], transport: 'both' },
  5432: { names: ['postgres', 'postgresql'], transport: 'tcp' },
  5985: { names: ['winrm'], transport: 'tcp' },
  5986: { names: ['winrm'], transport: 'tcp' },
  6379: { names: ['redis'], transport: 'tcp' },
  6443: { names: ['kubernetes', 'kube-apiserver', 'k8s', 'https'], transport: 'tcp' },
};

const SERVICE_TO_CANONICAL_PORTS: Record<string, number[]> = {
  ssh: [22],
  telnet: [23],
  smtp: [25, 465, 587],
  dns: [53, 853],
  dhcp: [67, 68],
  tftp: [69],
  http: [80, 8080, 8000, 8888, 3000],
  ntp: [123],
  snmp: [161, 162],
  bgp: [179],
  ldap: [389, 636],
  https: [443, 8443, 6443],
  smb: [445],
  ldaps: [636],
  rdp: [3389],
  mysql: [3306],
  postgresql: [5432],
  redis: [6379],
  radius: [1812, 1813, 1645, 1646],
  tacacs: [49],
};

const PORT_KEYWORD_TO_NUM: Record<string, number> = {
  ftp: 21,
  ssh: 22,
  telnet: 23,
  smtp: 25,
  domain: 53,
  dns: 53,
  www: 80,
  http: 80,
  ntp: 123,
  snmp: 161,
  snmptrap: 162,
  bgp: 179,
  ldap: 389,
  https: 443,
  smb: 445,
  ldaps: 636,
  rdp: 3389,
  tacacs: 49,
};

const INTENTIONAL_DISCREPANCY_RE =
  /\b(?:nat\b|snat|dnat|pat\b|translated|masquerad|non-standard\s+port|custom\s+port|alternate\s+port|covert|tunnel(?:ing|ed)?|split[- ]horizon|clock\s+skew|ntp\s+drift|ntp\s+skew|unsynchronized\s+ntp|chronyd=stopped|time\s+drift|timestomp|log\s+tamper|spoof(?:ed|ing)?|forged|rogue\s+(?:ca|cert|certificate|dhcp|ap|dns)|mitm|man-in-the-middle|asymmetric\s+rout|policy\s+drift|uncommitted|staged\s+config|out-of-band|bypassed?\s+(?:the\s+)?firewall|compromised\s+(?:router|firewall|host)|shadowed\s+rule|misconfigured\s+(?:subnet|mask|vlan|gateway|ip)|wrong\s+(?:subnet|vlan|mask)|mismatch(?:ed)?\s+(?:subnet|mask|vlan|port|certificate|cn|san|timezone|clock)|intentional\s+discrepancy|stateful\s+(?:return|established)|established\s+session|x-forwarded-for)\b/i;

const PRESCRIPTIVE_REMEDIATION_RE =
  /^\s*(?:(?:immediately|explicitly|strictly|permanently|safely|first|then|next|finally)\s+)*(?:recommended|remediation|remediate|containment|contain|recovery|verification|verify|mitigation|mitigate|prevent|hardening|harden|to\s+(?:fix|remediate|mitigate|prevent|harden|resolve|verify|secure)|configure|enable|disable|add|insert|remove|delete|replace|set|enforce|apply|deploy|implement|migrate|upgrade|patch|rotate|revoke|isolate|restrict|limit|block|deny|drop|pin|require|change|update|move|create|switch|test|ensure|avoid|do\s+not|should\s+|must\s+)/i;

const PRESCRIPTIVE_MID_SENTENCE_RE =
  /\b(?:should\s+(?:be|use|set|configure|enforce|upgrade|change|update|switch|enable|disable|reject|quarantine|deny)|must\s+(?:be\s+(?:set|configured|enforced|upgraded|changed|updated|enabled|disabled)|use|set|configure|enforce|upgrade|change|update)|recommend(?:s|ed|ing)?|upgrade\s+[^.;]{0,40}\s+to\b|change\s+[^.;]{0,40}\s+to\b|move\s+[^.;]{0,40}\s+to\b|transition\s+[^.;]{0,40}\s+to\b|replace\s+[^.;]{0,40}\s+with\b|enforce\s+)/i;

function isPrescriptiveSentence(sentence: string): boolean {
  return PRESCRIPTIVE_REMEDIATION_RE.test(sentence) || PRESCRIPTIVE_MID_SENTENCE_RE.test(sentence);
}

// ============================================================================
// Single Source of Truth Extraction
// ============================================================================

function parseAclAddressToken(tokens: string[], startIdx: number): { cidr: string; nextIdx: number } | null {
  if (startIdx >= tokens.length) return null;
  const tok = tokens[startIdx].toLowerCase();
  if (tok === 'any' || tok === 'any4') {
    return { cidr: 'any', nextIdx: startIdx + 1 };
  }
  if (tok === 'host' && startIdx + 1 < tokens.length && parseIpv4ToUint32(tokens[startIdx + 1]) !== null) {
    return { cidr: `${tokens[startIdx + 1]}/32`, nextIdx: startIdx + 2 };
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}\/\d{1,2}$/.test(tok)) {
    return { cidr: tok, nextIdx: startIdx + 1 };
  }
  if (parseIpv4ToUint32(tok) !== null) {
    // Check if followed by wildcard or subnet mask
    if (startIdx + 1 < tokens.length && parseIpv4ToUint32(tokens[startIdx + 1]) !== null) {
      const nextTok = tokens[startIdx + 1];
      const wLen = wildcardToPrefixLength(nextTok);
      const mLen = subnetMaskToPrefixLength(nextTok);
      // Cisco ACLs use wildcard masks (0.0.0.255), ASA uses subnet masks (255.255.255.0)
      if (nextTok.startsWith('0.') && wLen !== null) {
        return { cidr: `${tok}/${wLen}`, nextIdx: startIdx + 2 };
      }
      if (nextTok.startsWith('255.') && mLen !== null) {
        return { cidr: `${tok}/${mLen}`, nextIdx: startIdx + 2 };
      }
    }
    return { cidr: `${tok}/32`, nextIdx: startIdx + 1 };
  }
  return null;
}

function parsePortToken(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (/^\d{1,5}$/.test(lower)) {
    const n = Number(lower);
    return n >= 1 && n <= 65535 ? n : null;
  }
  return PORT_KEYWORD_TO_NUM[lower] ?? null;
}

function parseAclRulesFromArtifact(art: GroundingArtifact): ParsedAclRule[] {
  const rules: ParsedAclRule[] = [];
  const lines = art.content.split(/\r?\n/);
  let currentAclName: string | undefined;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('!') || trimmed.startsWith('#') || trimmed.startsWith('//')) {
      continue;
    }

    const aclHeader = trimmed.match(/^(?:ip\s+access-list\s+(?:extended|standard)\s+|access-list\s+)([a-zA-Z0-9_.-]+)/i);
    if (aclHeader && /^ip\s+access-list/i.test(trimmed)) {
      currentAclName = aclHeader[1];
      continue;
    }

    // Cisco IOS/IOS-XE/NX-OS/ASA style:
    // "10 permit tcp any host 10.40.20.15 eq 3389 log"
    // "access-list WAN_IN line 10 extended permit tcp any host 10.40.20.15 eq 3389"
    // "permit tcp 198.51.100.0 0.0.0.255 host 10.40.20.15 eq 443"
    let seq: number | null = null;
    let body = trimmed;
    let ruleAclName = currentAclName;

    const asaMatch = body.match(/^access-list\s+([a-zA-Z0-9_.-]+)\s+(?:line\s+(\d+)\s+)?(?:extended\s+)?(permit|deny)\s+(.+)$/i);
    if (asaMatch) {
      ruleAclName = asaMatch[1];
      seq = asaMatch[2] ? Number(asaMatch[2]) : null;
      body = `${asaMatch[3]} ${asaMatch[4]}`;
    } else {
      const seqMatch = body.match(/^(\d+)\s+(permit|deny)\s+(.+)$/i);
      if (seqMatch) {
        seq = Number(seqMatch[1]);
        body = `${seqMatch[2]} ${seqMatch[3]}`;
      }
    }

    const actionMatch = body.match(/^(permit|deny)\s+(tcp|udp|ip|icmp|any)\s+(.+)$/i);
    if (actionMatch) {
      const action = actionMatch[1].toLowerCase() as 'permit' | 'deny';
      const proto = actionMatch[2].toLowerCase();
      const restTokens = actionMatch[3].split(/\s+/);
      const srcParsed = parseAclAddressToken(restTokens, 0);
      if (!srcParsed) continue;
      // Optional source port clause ("eq X")
      let idx = srcParsed.nextIdx;
      if (idx + 1 < restTokens.length && restTokens[idx].toLowerCase() === 'eq') {
        idx += 2;
      }
      const dstParsed = parseAclAddressToken(restTokens, idx);
      if (!dstParsed) continue;
      idx = dstParsed.nextIdx;
      let dstPort: number | null = null;
      if (idx + 1 < restTokens.length && restTokens[idx].toLowerCase() === 'eq') {
        dstPort = parsePortToken(restTokens[idx + 1]);
      }
      rules.push({
        artifactId: art.id,
        lineNumber: i + 1,
        aclName: ruleAclName,
        seq,
        action,
        proto,
        srcCidr: srcParsed.cidr,
        dstCidr: dstParsed.cidr,
        dstPort,
        rawLine,
      });
      continue;
    }

    // Linux iptables style: "-A INPUT -p tcp -s 198.51.100.0/24 -d 10.40.20.15 --dport 22 -j DROP"
    if (/^iptables\b|^-A\s+\S+/i.test(trimmed)) {
      const jMatch = trimmed.match(/-j\s+(ACCEPT|DROP|REJECT)\b/i);
      if (jMatch) {
        const action = jMatch[1].toUpperCase() === 'ACCEPT' ? 'permit' : 'deny';
        const pMatch = trimmed.match(/-p\s+(tcp|udp|icmp|all)\b/i);
        const sMatch = trimmed.match(/-s\s+(\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?)\b/i);
        const dMatch = trimmed.match(/-d\s+(\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?)\b/i);
        const dportMatch = trimmed.match(/--dport\s+(\d{1,5})\b/i);
        rules.push({
          artifactId: art.id,
          lineNumber: i + 1,
          aclName: 'iptables',
          seq: rules.length + 1,
          action,
          proto: pMatch ? (pMatch[1].toLowerCase() === 'all' ? 'ip' : pMatch[1].toLowerCase()) : 'ip',
          srcCidr: sMatch ? (sMatch[1].includes('/') ? sMatch[1] : `${sMatch[1]}/32`) : 'any',
          dstCidr: dMatch ? (dMatch[1].includes('/') ? dMatch[1] : `${dMatch[1]}/32`) : 'any',
          dstPort: dportMatch ? Number(dportMatch[1]) : null,
          rawLine,
        });
      }
    }
  }

  return rules;
}

function parseFirewallLogsFromArtifact(art: GroundingArtifact): ParsedFirewallLog[] {
  const logs: ParsedFirewallLog[] = [];
  const lines = art.content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    // Must look like a firewall permit/deny/allow/block log entry with src and dst IP
    const actionMatch = rawLine.match(
      /\b(?:action\s*=\s*(PERMIT|ALLOW|ACCEPT|DENY|DROP|BLOCK|REJECT)|%FW-\d-(PERMIT|DENY)|%ASA-\d-106\d+:\s*(Permitted|Denied|Built|Teardown))\b/i
    );
    if (!actionMatch) continue;
    const rawAction = (actionMatch[1] ?? actionMatch[2] ?? actionMatch[3] ?? '').toLowerCase();
    if (rawAction === 'teardown') continue;
    const action: 'permit' | 'deny' =
      rawAction === 'permit' || rawAction === 'allow' || rawAction === 'accept' || rawAction === 'permitted' || rawAction === 'built'
        ? 'permit'
        : 'deny';

    const srcMatch = rawLine.match(/\b(?:src|source|src_ip)\s*[=:]\s*(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?/i);
    const dstMatch = rawLine.match(/\b(?:dst|dest|dst_ip)\s*[=:]\s*(\d{1,3}(?:\.\d{1,3}){3})(?::(\d{1,5}))?/i);
    if (!srcMatch || !dstMatch) continue;

    const protoMatch = rawLine.match(/\b(?:proto|protocol)\s*[=:]\s*(tcp|udp|icmp|ip)\b/i);
    const dportMatch = rawLine.match(/\b(?:dport|dst_port|port)\s*[=:]\s*(\d{1,5})\b/i);
    const ruleMatch = rawLine.match(/\b(?:rule|seq|sequence|line)\s*[=:]\s*(\d+)\b/i);
    const aclMatch = rawLine.match(/\bacl\s*[=:]\s*([a-zA-Z0-9_.-]+)/i);

    const dstPort = dstMatch[2]
      ? Number(dstMatch[2])
      : dportMatch
      ? Number(dportMatch[1])
      : null;

    logs.push({
      artifactId: art.id,
      lineNumber: i + 1,
      aclName: aclMatch?.[1],
      ruleSeq: ruleMatch ? Number(ruleMatch[1]) : null,
      action,
      proto: protoMatch ? protoMatch[1].toLowerCase() : 'tcp',
      srcIp: srcMatch[1],
      dstIp: dstMatch[1],
      dstPort,
      rawLine,
    });
  }

  return logs;
}

function evaluateAclFirstMatch(
  rules: ParsedAclRule[],
  log: ParsedFirewallLog
): { matchedRule: ParsedAclRule | null; effectiveAction: 'permit' | 'deny' } {
  // Filter to same ACL name if both specify one
  const applicable =
    log.aclName && rules.some((r) => r.aclName && r.aclName.toLowerCase() === log.aclName!.toLowerCase())
      ? rules.filter((r) => r.aclName && r.aclName.toLowerCase() === log.aclName!.toLowerCase())
      : rules;

  for (const rule of applicable) {
    // Protocol match
    if (rule.proto !== 'ip' && rule.proto !== 'any' && rule.proto !== log.proto) {
      continue;
    }
    // Src match
    const srcMatch = cidrContainsIpv4(rule.srcCidr, log.srcIp);
    if (srcMatch === false) continue;
    // Dst match
    const dstMatch = cidrContainsIpv4(rule.dstCidr, log.dstIp);
    if (dstMatch === false) continue;
    // Port match
    if (rule.dstPort !== null && log.dstPort !== null && rule.dstPort !== log.dstPort) {
      continue;
    }
    if (rule.dstPort !== null && log.dstPort === null) {
      continue;
    }
    return { matchedRule: rule, effectiveAction: rule.action };
  }

  // Implicit deny at end of ACL
  return { matchedRule: null, effectiveAction: 'deny' };
}

function parseCertificateFromArtifact(art: GroundingArtifact): ParsedCertificateInfo | null {
  const text = art.content;
  const hasCertMarkers =
    /\b(?:Not\s*Before|Not\s*After|Valid\s+From|Valid\s+To|Subject\s*:|Issuer\s*:|X509v3\s+Subject\s+Alternative\s+Name)\b/i.test(
      text
    );
  if (!hasCertMarkers) return null;

  const subjectLine = text.match(/Subject\s*:\s*([^\n]+)/i)?.[1];
  const cn = subjectLine?.match(/CN\s*=\s*([^,\n/]+)/i)?.[1]?.trim();
  const issuerLine = text.match(/Issuer\s*:\s*([^\n]+)/i)?.[1]?.trim();
  const sans: string[] = [];
  const sanRe = /DNS\s*:\s*([a-zA-Z0-9*.-]+)/gi;
  let sm: RegExpExecArray | null;
  while ((sm = sanRe.exec(text)) !== null) {
    sans.push(sm[1].toLowerCase());
  }

  const notBeforeRaw = text.match(/(?:Not\s*Before|Valid\s+From)\s*:\s*([^\n]+)/i)?.[1]?.trim();
  const notAfterRaw = text.match(/(?:Not\s*After|Valid\s+To|Expires?)\s*:\s*([^\n]+)/i)?.[1]?.trim();
  const notBeforeMs = notBeforeRaw ? Date.parse(notBeforeRaw) : NaN;
  const notAfterMs = notAfterRaw ? Date.parse(notAfterRaw) : NaN;

  const selfSigned =
    Boolean(subjectLine && issuerLine && subjectLine.trim().toLowerCase() === issuerLine.trim().toLowerCase());

  return {
    artifactId: art.id,
    cn,
    sans,
    issuer: issuerLine,
    notBeforeMs: Number.isFinite(notBeforeMs) ? notBeforeMs : undefined,
    notAfterMs: Number.isFinite(notAfterMs) ? notAfterMs : undefined,
    notBeforeRaw,
    notAfterRaw,
    selfSigned,
  };
}

function parseIsoTimestampsFromArtifact(art: GroundingArtifact): ParsedTimelinePoint[] {
  const points: ParsedTimelinePoint[] = [];
  const lines = art.content.split(/\r?\n/);
  // ISO 8601 timestamps like 2026-12-10T09:14:02Z or 2026-12-10T09:14:02+02:00 or 2026-12-10 09:14:02Z
  const isoRe = /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)\b/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // Skip certificate validity headers and Linux `stat` file metadata (Access/Modify/Change/Birth)
    if (
      /(?:Not\s*Before|Not\s*After|Valid\s+From|Valid\s+To|Expires?\s*:|Issued\s*:|created_at|expires_at|^\s*(?:Access|Modify|Change|Birth)\s*:)/i.test(
        line
      )
    ) {
      continue;
    }
    let m: RegExpExecArray | null;
    isoRe.lastIndex = 0;
    let capturedLeadForLine = false;
    while ((m = isoRe.exec(line)) !== null) {
      const raw = m[1];
      const normalized = raw.includes('T') ? raw : raw.replace(' ', 'T');
      const withTz = /(?:Z|[+-]\d{2}:?\d{2})$/.test(normalized) ? normalized : `${normalized}Z`;
      const ms = Date.parse(withTz);
      // Always capture invalid dates for syntax validation; for valid timestamps,
      // only capture the primary leading log timestamp per line (ignore inline reference metadata like revoked_at=, registered=, tag_updated=, cutoff, NextUpdate:)
      const before = line.slice(Math.max(0, m.index - 28), m.index).toLowerCase();
      const isInlineMetadataAttr =
        /(?:revoked|registered|tag_updated|updated|cutoff|nextupdate|through|since|until|before|after|expires|created|modified|event_time)\s*[:=\s]*$/i.test(
          before
        );
      if (Number.isFinite(ms) && (capturedLeadForLine || isInlineMetadataAttr)) {
        continue;
      }
      if (Number.isFinite(ms)) capturedLeadForLine = true;
      points.push({
        artifactId: art.id,
        lineNumber: i + 1,
        raw,
        epochMs: ms,
        lineText: line,
      });
    }
  }
  return points;
}

export function extractAuthoritativeScenarioFacts(
  input: ChallengeConsistencyInput
): AuthoritativeScenarioFacts {
  const ipSet = new Set<string>();
  const subnetSet = new Set<string>();
  const vlanSet = new Set<number>();
  const vrfSet = new Set<string>();
  const devicesMap = new Map<
    string,
    { name: string; ips: Set<string>; interfaces: Set<string>; zone?: string; platform?: string }
  >();

  const ensureDevice = (name: string) => {
    const key = name.trim().toUpperCase();
    let rec = devicesMap.get(key);
    if (!rec) {
      rec = { name: name.trim(), ips: new Set(), interfaces: new Set() };
      devicesMap.set(key, rec);
    }
    return rec;
  };

  // 1. Ingest Stage 1 CanonicalScenario when available (true Single Source of Truth)
  if (input.canonical) {
    for (const seg of input.canonical.technicalEnvironment?.networkSegments ?? []) {
      if (seg.cidr) subnetSet.add(seg.cidr);
    }
    for (const dev of input.canonical.actualDeviceState ?? []) {
      const rec = ensureDevice(dev.deviceName);
      rec.platform = dev.platform;
      for (const ep of dev.interfacesOrEndpoints ?? []) {
        rec.interfaces.add(ep);
        const ips = ep.match(/\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g) ?? [];
        for (const ip of ips) {
          if (ip.includes('/')) subnetSet.add(ip);
          else {
            ipSet.add(ip);
            rec.ips.add(ip);
          }
        }
      }
    }
  }

  // 2. Ingest Topology
  if (input.topology?.nodes) {
    for (const node of input.topology.nodes) {
      const rec = ensureDevice(node.label);
      if (node.zone) rec.zone = node.zone;
      if (node.ipOrCidr) {
        const matches = node.ipOrCidr.match(/\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g) ?? [];
        for (const token of matches) {
          if (token.includes('/')) subnetSet.add(token);
          else {
            ipSet.add(token);
            rec.ips.add(token);
          }
        }
      }
    }
  }

  const aclRules: ParsedAclRule[] = [];
  const firewallLogs: ParsedFirewallLog[] = [];
  const aaaMethodLists: AuthoritativeScenarioFacts['aaaMethodLists'] = [];
  const aaaServerResponses: AuthoritativeScenarioFacts['aaaServerResponses'] = [];
  const spfRecords: AuthoritativeScenarioFacts['spfRecords'] = [];
  const dmarcRecords: AuthoritativeScenarioFacts['dmarcRecords'] = [];
  const dkimResults: AuthoritativeScenarioFacts['dkimResults'] = [];
  const emailHeaders: AuthoritativeScenarioFacts['emailHeaders'] = {};
  const certificates: ParsedCertificateInfo[] = [];
  const routes: ParsedRouteEntry[] = [];
  const trunkAllowedVlans: AuthoritativeScenarioFacts['trunkAllowedVlans'] = [];
  const iamDenyStatements: AuthoritativeScenarioFacts['iamDenyStatements'] = [];
  const k8sPrivilegedValues: AuthoritativeScenarioFacts['k8sPrivilegedValues'] = [];
  const timelinePoints: ParsedTimelinePoint[] = [];
  const intentionalSet = new Set<string>();

  const scanDiscrepancies = (text: string | undefined) => {
    if (!text) return;
    const m = text.match(INTENTIONAL_DISCREPANCY_RE);
    if (m) intentionalSet.add(m[0].toLowerCase());
  };

  scanDiscrepancies(input.title);
  scanDiscrepancies(input.briefing);
  scanDiscrepancies(input.objective);
  scanDiscrepancies(input.rootCause);
  scanDiscrepancies(input.explanation);
  scanDiscrepancies(input.expectedAnswer);

  // 3. Ingest all Evidence Artifacts
  for (const art of input.evidence) {
    scanDiscrepancies(art.label);
    scanDiscrepancies(art.content);

    // Collect IPs and CIDRs
    const ipMatches = art.content.match(/\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g) ?? [];
    for (const tok of ipMatches) {
      if (tok.includes('/')) subnetSet.add(tok);
      else if (parseIpv4ToUint32(tok) !== null) ipSet.add(tok);
    }

    // VLANs and VRFs
    let vm: RegExpExecArray | null;
    const vlanRe = /\bvlan\s+(\d{1,4})\b/gi;
    while ((vm = vlanRe.exec(art.content)) !== null) {
      vlanSet.add(Number(vm[1]));
    }
    const vrfRe = /\bvrf\s+(?:definition|forwarding|context)?\s*([A-Za-z0-9_-]{2,32})\b/gi;
    while ((vm = vrfRe.exec(art.content)) !== null) {
      const candidate = vm[1];
      if (!/^(?:forwarding|definition|table|context|route|default|all)$/i.test(candidate)) {
        vrfSet.add(candidate);
      }
    }

    // Hostname directive binds device IPs
    const hostMatch = art.content.match(/^\s*hostname\s+([A-Za-z0-9_.-]+)/im);
    const artDeviceName = hostMatch?.[1];
    if (artDeviceName) {
      const rec = ensureDevice(artDeviceName);
      const ifIpRe = /ip\s+address\s+(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})/gi;
      let im: RegExpExecArray | null;
      while ((im = ifIpRe.exec(art.content)) !== null) {
        rec.ips.add(im[1]);
        const pLen = subnetMaskToPrefixLength(im[2]);
        if (pLen !== null) subnetSet.add(`${im[1]}/${pLen}`);
      }
    }

    // Firewall ACL rules & logs
    aclRules.push(...parseAclRulesFromArtifact(art));
    firewallLogs.push(...parseFirewallLogsFromArtifact(art));

    // AAA configs & logs
    const lines = art.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const aaaAuth = line.match(/^\s*aaa\s+authentication\s+login\s+\S+\s+(.+)$/i);
      if (aaaAuth) {
        const methods = aaaAuth[1]
          .replace(/\bgroup\s+/gi, '')
          .trim()
          .split(/\s+/)
          .map((m) => m.toLowerCase());
        aaaMethodLists.push({ artifactId: art.id, lineNumber: i + 1, methods, rawLine: line });
      }
      if (/\b(?:tacacs\+?|radius)\b/i.test(line)) {
        const srvType: 'tacacs+' | 'radius' = /radius/i.test(line) ? 'radius' : 'tacacs+';
        if (/\b(?:unreachable|timeout|timed\s+out|no\s+response|dead|server\s+down|connection\s+refused|error)\b/i.test(line)) {
          aaaServerResponses.push({
            artifactId: art.id,
            lineNumber: i + 1,
            serverType: srvType,
            outcome: 'unreachable',
            rawLine: line,
          });
        } else if (/\b(?:FAIL|REJECT|REJECTED|Access-Reject|AUTH_FAIL|DENY|DENIED|invalid\s+(?:password|credentials))\b/i.test(line)) {
          aaaServerResponses.push({
            artifactId: art.id,
            lineNumber: i + 1,
            serverType: srvType,
            outcome: 'rejected',
            rawLine: line,
          });
        } else if (/\b(?:PASS|ACCEPT|Access-Accept|SUCCEEDED|PERMIT)\b/i.test(line)) {
          aaaServerResponses.push({
            artifactId: art.id,
            lineNumber: i + 1,
            serverType: srvType,
            outcome: 'accepted',
            rawLine: line,
          });
        }
      }

      // Routing table entries
      const routeMatch = line.match(
        /(?:^|\s)(?:ip\s+route\s+|(?:[CSOBDR]\*?\s+))(\d{1,3}(?:\.\d{1,3}){3})(?:\/(\d{1,2})|\s+(\d{1,3}(?:\.\d{1,3}){3}))\s+(?:\[\d+\/\d+\]\s+via\s+|via\s+)?(\d{1,3}(?:\.\d{1,3}){3}|Null0)/i
      );
      if (routeMatch) {
        const prefixLen = routeMatch[2]
          ? Number(routeMatch[2])
          : routeMatch[3]
          ? subnetMaskToPrefixLength(routeMatch[3]) ?? 32
          : 32;
        routes.push({
          artifactId: art.id,
          lineNumber: i + 1,
          prefix: `${routeMatch[1]}/${prefixLen}`,
          prefixLen,
          nextHop: routeMatch[4],
          rawLine: line,
        });
      }

      // Switch trunk allowed VLANs
      const trunkMatch = line.match(/switchport\s+trunk\s+allowed\s+vlan\s+(?:add\s+)?([0-9,\-\s]+)/i);
      if (trunkMatch) {
        const allowed: number[] = [];
        for (const seg of trunkMatch[1].split(',')) {
          const range = seg.trim().match(/^(\d+)-(\d+)$/);
          if (range) {
            const start = Number(range[1]);
            const end = Number(range[2]);
            for (let v = start; v <= Math.min(end, start + 256); v++) allowed.push(v);
          } else if (/^\d+$/.test(seg.trim())) {
            allowed.push(Number(seg.trim()));
          }
        }
        if (allowed.length > 0) {
          trunkAllowedVlans.push({ artifactId: art.id, lineNumber: i + 1, allowedVlans: allowed, rawLine: line });
        }
      }

      // K8s securityContext privileged boolean
      const privMatch = line.match(/\bprivileged\s*:\s*(true|false)\b/i);
      if (privMatch) {
        k8sPrivilegedValues.push({
          artifactId: art.id,
          lineNumber: i + 1,
          privileged: privMatch[1].toLowerCase() === 'true',
        });
      }
    }

    // DNS / SPF / DMARC / DKIM / Email headers
    const spfMatch = art.content.match(/v=spf1[^\n"]*?([-~?+]all)\b/i);
    if (spfMatch) {
      spfRecords.push({
        artifactId: art.id,
        qualifier: spfMatch[1].toLowerCase() as '-all' | '~all' | '?all' | '+all',
        raw: spfMatch[0],
      });
    }
    const dmarcMatch = art.content.match(/v=DMARC1[^\n"]*?\bp=(none|quarantine|reject)\b/i);
    if (dmarcMatch) {
      dmarcRecords.push({
        artifactId: art.id,
        policy: dmarcMatch[1].toLowerCase() as 'none' | 'quarantine' | 'reject',
        raw: dmarcMatch[0],
      });
    }
    const dkimMatch = art.content.match(/dkim=(pass|fail)[^\n;]*(?:header\.d=([a-zA-Z0-9.-]+))?/i);
    if (dkimMatch) {
      dkimResults.push({
        artifactId: art.id,
        result: dkimMatch[1].toLowerCase() as 'pass' | 'fail',
        signingDomain: dkimMatch[2]?.toLowerCase(),
        raw: dkimMatch[0],
      });
    }
    const rpMatch = art.content.match(/^(?:Return-Path|Envelope-From|MAIL FROM)\s*:\s*<?([^>\s\n]+)>?/im);
    if (rpMatch && !emailHeaders.returnPath) emailHeaders.returnPath = rpMatch[1].toLowerCase();
    const fromMatch = art.content.match(/^From\s*:\s*[^\n]*?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+)/im);
    if (fromMatch && !emailHeaders.headerFrom) emailHeaders.headerFrom = fromMatch[1].toLowerCase();
    const rtMatch = art.content.match(/^Reply-To\s*:\s*[^\n]*?([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+)/im);
    if (rtMatch && !emailHeaders.replyTo) emailHeaders.replyTo = rtMatch[1].toLowerCase();

    // Certificate parsing
    const cert = parseCertificateFromArtifact(art);
    if (cert) certificates.push(cert);

    // IAM JSON parsing
    if (art.content.includes('"Effect"') && art.content.includes('"Statement"')) {
      try {
        const parsed = JSON.parse(art.content) as {
          Statement?: Array<{ Effect?: string; Action?: string | string[]; Resource?: string | string[] }>;
        };
        if (Array.isArray(parsed.Statement)) {
          for (const st of parsed.Statement) {
            if (String(st.Effect ?? '').toLowerCase() === 'deny') {
              const actions = Array.isArray(st.Action) ? st.Action : st.Action ? [st.Action] : [];
              const resources = Array.isArray(st.Resource) ? st.Resource : st.Resource ? [st.Resource] : [];
              iamDenyStatements.push({ artifactId: art.id, actions, resources });
            }
          }
        }
      } catch {
        // Non-JSON or partial policy snippet; skip JSON parse
      }
    }

    // Timeline timestamps
    timelinePoints.push(...parseIsoTimestampsFromArtifact(art));
  }

  return {
    id: input.id ?? 'unknown',
    mode: input.mode,
    domain: input.domain ?? 'General Security',
    difficulty: input.difficulty,
    devices: Array.from(devicesMap.values()).map((d) => ({
      name: d.name,
      ips: Array.from(d.ips),
      interfaces: Array.from(d.interfaces),
      zone: d.zone,
      platform: d.platform,
    })),
    ipAddresses: Array.from(ipSet),
    subnets: Array.from(subnetSet),
    vlans: Array.from(vlanSet),
    vrfs: Array.from(vrfSet),
    aclRules,
    firewallLogs,
    aaaMethodLists,
    aaaServerResponses,
    spfRecords,
    dmarcRecords,
    dkimResults,
    emailHeaders,
    certificates,
    routes,
    trunkAllowedVlans,
    iamDenyStatements,
    k8sPrivilegedValues,
    timelinePoints,
    evidenceIds: input.evidence.map((e) => e.id),
    intentionalDiscrepancySignals: Array.from(intentionalSet),
  };
}

// ============================================================================
// Domain-Specific & Cross-Component Consistency Checks
// ============================================================================

function collectSolutionNarrative(input: ChallengeConsistencyInput): string {
  return [
    input.incidentSummary,
    input.rootCause,
    input.explanation,
    input.expectedAnswer,
    ...(input.supportingEvidence ?? []).map((s) => `${s.finding} ${s.supportsConclusion ?? ''}`),
    ...(input.stepByStepExplanation ?? []),
  ]
    .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
    .join('\n');
}

function collectAllEvidenceText(input: ChallengeConsistencyInput): string {
  return [
    input.briefing ?? '',
    input.topologySummary ?? '',
    input.topology?.summary ?? '',
    ...(input.topology?.nodes ?? []).map((n) => `${n.label} ${n.ipOrCidr ?? ''} ${n.zone ?? ''}`),
    ...input.evidence.map((e) => `${e.label}\n${e.content}`),
  ].join('\n');
}

function checkTitleConsistencyAndLeaks(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const title = (input.title ?? '').trim();
  if (!title) return;
  const titleLower = title.toLowerCase();
  const evidenceCorpus = input.evidence.map((e) => `${e.label}\n${e.content}`).join('\n').toLowerCase();

  // 1. Title leaks exact malicious IP address, exact misconfigured rule/command, or remediation command
  if (/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?:\/\d{1,2})?\b/.test(title)) {
    issues.push({
      code: 'TITLE_LEAKS_SOLUTION',
      severity: 'major',
      domain: facts.domain,
      section: 'title',
      description: `Challenge title "${title}" exposes a concrete IP address or CIDR.`,
      suggestedFix: 'Replace the concrete IP/CIDR in the title with a neutral symptom-based incident description.',
    });
  }

  const leakDirectiveRe =
    /\b(?:permit\s+ip\s+any\s+any|0\.0\.0\.0\/0|alg\s*[:=]\s*none|privileged\s*:\s*true|no\s+ip\s+verify|p\s*=\s*none|pull_request_target|rule\s+\d+\s+(?:permits?|allows?|shadows?|misconfigur)|sequence\s+\d+\s+(?:permits?|allows?|shadows?)|chmod\s+\d{3,4}|ip\s+ssh\s+version\s+2|remove\s+rule\s+\d+|delete\s+rule\s+\d+|fix\s+by\s+|remediate\s+with\s+|caused\s+by\s+|due\s+to\s+(?:missing|misconfigured|shadowed|expired|disabled|stale|forgotten))\b|`\+all`/i;
  const leakMatch = title.match(leakDirectiveRe);
  if (leakMatch) {
    issues.push({
      code: 'TITLE_LEAKS_SOLUTION',
      severity: 'critical',
      domain: facts.domain,
      section: 'title',
      description: `Challenge title "${title}" leaks the misconfigured rule, root cause, or remediation ("${leakMatch[0]}").`,
      suggestedFix: 'Use a neutral operational incident title describing the observable symptom without revealing the root cause or fix.',
    });
  }

  // Check if title verbatim contains a concrete non-select Academy canonical answer (>= 6 chars, e.g. hostname/command/CVE/domain)
  if (input.academyGradingRulesFull && input.investigationFields) {
    for (const rule of input.academyGradingRulesFull) {
      const field = input.investigationFields.find((f) => f.id === rule.fieldId);
      if (!field || field.type === 'single_select' || field.type === 'multi_select') continue;
      const canons = Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer];
      for (const c of canons) {
        const norm = String(c).trim().toLowerCase();
        if (norm.length < 6) continue;
        // Skip generic 1-word domain nouns like "syslog", "dnssec", "phishing"
        const isSpecificToken =
          /[./:=_-]|\d/.test(norm) || norm.split(/\s+/).length >= 3;
        if (!isSpecificToken) continue;
        const escaped = norm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        if (new RegExp(`(?:^|[^a-z0-9_./:-])${escaped}(?:$|[^a-z0-9_./:-])`, 'i').test(titleLower)) {
          issues.push({
            code: 'TITLE_LEAKS_SOLUTION',
            severity: 'critical',
            domain: facts.domain,
            section: 'title',
            description: `Challenge title "${title}" directly reveals the canonical answer "${c}" for task "${field.label}".`,
            suggestedFix: `Remove "${c}" from the title so players must derive it from the evidence.`,
          });
        }
      }
    }
  }

  // 2. Title contradicts configuration/evidence (protocol/port contradiction)
  const titlePortMatch = titleLower.match(/\bport\s+(\d{1,5})\b/);
  if (titlePortMatch) {
    const claimedPort = Number(titlePortMatch[1]);
    const portInfo = WELL_KNOWN_PORT_TO_SERVICE[claimedPort];
    // If the title names a specific port number AND none of the evidence or briefing mentions that port or its service name
    const portRegex = new RegExp(`(?:\\b|:)${claimedPort}\\b`);
    const serviceMentioned = portInfo ? portInfo.names.some((n) => new RegExp(`\\b${n}\\b`, 'i').test(evidenceCorpus)) : false;
    if (!portRegex.test(evidenceCorpus) && !serviceMentioned && facts.aclRules.length + facts.firewallLogs.length > 0) {
      issues.push({
        code: 'TITLE_CONTRADICTS_EVIDENCE',
        severity: 'critical',
        domain: facts.domain,
        section: 'title',
        description: `Challenge title "${title}" specifies port ${claimedPort}, which does not appear in the device configurations or firewall logs.`,
        suggestedFix: `Align the challenge title with the actual service/port present in the evidence artifacts.`,
      });
    }
  }

  // Specific service contradiction in title vs. config/logs (e.g., title says "SSH" while config/logs exclusively deal with Telnet/RDP and never mention SSH/22)
  const distinctProtocolPairs: Array<{ name: string; re: RegExp; evidenceRe: RegExp }> = [
    { name: 'SSH', re: /\bssh\b/i, evidenceRe: /\b(?:ssh|sshd|port\s*22|:22\b|eq\s+22|tcp\/22|sftp)\b/i },
    { name: 'Telnet', re: /\btelnet\b/i, evidenceRe: /\b(?:telnet|port\s*23|:23\b|eq\s+23|tcp\/23)\b/i },
    { name: 'RDP', re: /\brdp\b/i, evidenceRe: /\b(?:rdp|mstsc|3389|remote\s+desktop)\b/i },
    { name: 'BGP', re: /\bbgp\b/i, evidenceRe: /\b(?:bgp|as\d+|asn|179|neighbor|route-map|prefix-list)\b/i },
    { name: 'OSPF', re: /\bospf\b/i, evidenceRe: /\b(?:ospf|area\s+\d|224\.0\.0\.[56]|lsa)\b/i },
    { name: 'SNMP', re: /\bsnmp\b/i, evidenceRe: /\b(?:snmp|161|162|community\s+string|oid)\b/i },
    { name: 'Kerberos', re: /\bkerberos\b/i, evidenceRe: /\b(?:kerberos|tgt|tgs|krbtgt|spn|kdc|as-rep|port\s*88)\b/i },
  ];
  for (const proto of distinctProtocolPairs) {
    if (proto.re.test(title) && !proto.evidenceRe.test(evidenceCorpus) && !proto.evidenceRe.test(input.briefing ?? '')) {
      issues.push({
        code: 'TITLE_CONTRADICTS_EVIDENCE',
        severity: 'critical',
        domain: facts.domain,
        section: 'title',
        description: `Challenge title "${title}" focuses on ${proto.name}, but none of the evidence artifacts or briefing reference ${proto.name}.`,
        suggestedFix: `Update the title or evidence artifacts so both describe the same protocol and incident.`,
      });
    }
  }
}

function checkSubnetCidrMembership(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const textBlocks: Array<{ section: string; text: string; evidenceId?: string }> = [
    { section: 'briefing', text: input.briefing ?? '' },
    { section: 'objective', text: input.objective ?? '' },
    { section: 'solution', text: collectSolutionNarrative(input) },
    ...(input.topology?.summary ? [{ section: 'topology', text: input.topology.summary }] : []),
  ];

  // Pattern A: "IP ... in/within/inside/belongs to/part of/from subnet CIDR"
  const ipInCidrRe =
    /\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})\b(?![/\d])[^.\n]{0,45}\b(?:in|within|inside|belongs?\s+to|member\s+of|part\s+of|assigned\s+to|on)\s+(?:the\s+)?(?:[a-z0-9_-]+\s+){0,2}(?:subnet|cidr|network|range|prefix)?\s*`?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\/\d{1,2})`?/gi;

  // Pattern B: "subnet/CIDR ... containing/including IP"
  const cidrHasIpRe =
    /\b(?:subnet|cidr|network|range|prefix)\s+`?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\/\d{1,2})`?[^.,;(\n]{0,35}\b(?:contains?|includes?|encompasses?|with\s+(?:host|ip))\s+`?(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})`?(?![/\d])/gi;

  const negationOrDiscrepancyRe =
    /\b(?:not\s+(?:in|within|part|belong)|outside|mismatch|misconfigured|wrong\s+subnet|spoofed|invalid|fails?\s+to\s+match|does\s+not\s+match|doesn'?t\s+match|excluded|blocked|denied|bypass)\b/i;

  for (const block of textBlocks) {
    if (!block.text) continue;
    const sentences = block.text.split(/(?:\.(?:\s|$)|[\n;]+)/);
    for (const sentence of sentences) {
      if (negationOrDiscrepancyRe.test(sentence)) continue;

      let m: RegExpExecArray | null;
      ipInCidrRe.lastIndex = 0;
      while ((m = ipInCidrRe.exec(sentence)) !== null) {
        const ip = m[1];
        const cidr = m[2];
        const contains = cidrContainsIpv4(cidr, ip);
        if (contains === false) {
          issues.push({
            code: 'SUBNET_CIDR_MISMATCH',
            severity: 'critical',
            domain: facts.domain,
            section: block.section,
            evidenceId: block.evidenceId,
            description: `Section "${block.section}" states that IP ${ip} belongs to subnet ${cidr}, which is mathematically false.`,
            suggestedFix: `Correct either IP ${ip} or CIDR ${cidr} so the host IP falls within the stated subnet.`,
          });
        }
      }

      cidrHasIpRe.lastIndex = 0;
      while ((m = cidrHasIpRe.exec(sentence)) !== null) {
        const cidr = m[1];
        const ip = m[2];
        const contains = cidrContainsIpv4(cidr, ip);
        if (contains === false) {
          issues.push({
            code: 'SUBNET_CIDR_MISMATCH',
            severity: 'critical',
            domain: facts.domain,
            section: block.section,
            evidenceId: block.evidenceId,
            description: `Section "${block.section}" claims subnet ${cidr} includes IP ${ip}, which is outside that CIDR range.`,
            suggestedFix: `Update the IP or CIDR prefix in "${block.section}" so the subnet membership is valid.`,
          });
        }
      }
    }
  }
}

function checkProtocolPortMappings(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const intentionalNonStandardPort =
    /\b(?:non-standard\s+port|custom\s+port|alternate\s+port|rebound|tunnel(?:ing|ed)?|masquerad|covert|port\s+forwarding|pat\b|nat\b|redirected\s+to\s+port|listening\s+on\s+non-standard)\b/i.test(
      `${input.briefing ?? ''}\n${collectSolutionNarrative(input)}\n${input.evidence.map((e) => e.content).join('\n')}`
    );
  if (intentionalNonStandardPort) return;

  const textBlocks: Array<{ section: string; text: string }> = [
    { section: 'title', text: input.title ?? '' },
    { section: 'briefing', text: input.briefing ?? '' },
    { section: 'solution', text: collectSolutionNarrative(input) },
  ];

  // Explicit service-to-port claims:
  // "SSH on port 3389", "port 22 (HTTP)", "RDP (TCP/22)", "TCP/53 (SSH)", "UDP/443 (DNS)"
  // Require explicit tcp/udp/port qualifier inside parentheses so ACL sequence numbers like "HTTPS (20)" are not misread as ports.
  const serviceThenPortRe =
    /\b(ssh|telnet|smtp|dns|dhcp|tftp|http|https|ntp|snmp|bgp|ldap|ldaps|smb|rdp|mysql|postgresql|redis|radius)\b\s*(?:\(\s*(?:(?:tcp|udp)\s*\/\s*|port\s+)(\d{1,5})\s*\)|(?:on|over|via|using)\s+(?:(?:tcp|udp)\s*\/\s*|port\s+)(\d{1,5})\b)/gi;
  const portThenServiceRe =
    /\b(?:(?:(tcp|udp)\s*\/\s*)|port\s+)(\d{1,5})\s*\(\s*(ssh|telnet|smtp|dns|dhcp|tftp|http|https|ntp|snmp|bgp|ldap|ldaps|smb|rdp|mysql|postgresql|redis|radius)\s*\)/gi;

  for (const block of textBlocks) {
    if (!block.text) continue;
    let m: RegExpExecArray | null;

    serviceThenPortRe.lastIndex = 0;
    while ((m = serviceThenPortRe.exec(block.text)) !== null) {
      const svc = m[1].toLowerCase();
      const port = Number(m[2] ?? m[3]);
      const canonicalPorts = SERVICE_TO_CANONICAL_PORTS[svc];
      const wellKnown = WELL_KNOWN_PORT_TO_SERVICE[port];
      // Only flag when the port belongs to a DIFFERENT well-known standard service!
      if (canonicalPorts && !canonicalPorts.includes(port) && wellKnown && !wellKnown.names.includes(svc)) {
        issues.push({
          code: 'PROTOCOL_PORT_MISMATCH',
          severity: 'critical',
          domain: facts.domain,
          section: block.section,
          description: `Section "${block.section}" maps service ${svc.toUpperCase()} to port ${port}, which is the well-known port for ${wellKnown.names[0].toUpperCase()} (expected ${svc.toUpperCase()} port ${canonicalPorts.join('/')}).`,
          suggestedFix: `Use the accurate port/protocol pairing in "${block.section}" (or explicitly frame non-standard port usage in the evidence).`,
        });
      }
    }

    portThenServiceRe.lastIndex = 0;
    while ((m = portThenServiceRe.exec(block.text)) !== null) {
      const transport = m[1]?.toLowerCase();
      const port = Number(m[2]);
      const svc = m[3].toLowerCase();
      const canonicalPorts = SERVICE_TO_CANONICAL_PORTS[svc];
      const wellKnown = WELL_KNOWN_PORT_TO_SERVICE[port];
      if (canonicalPorts && !canonicalPorts.includes(port) && wellKnown && !wellKnown.names.includes(svc)) {
        issues.push({
          code: 'PROTOCOL_PORT_MISMATCH',
          severity: 'critical',
          domain: facts.domain,
          section: block.section,
          description: `Section "${block.section}" labels port ${port} as ${svc.toUpperCase()}, whereas port ${port} is standard ${wellKnown.names[0].toUpperCase()}.`,
          suggestedFix: `Fix the port-to-protocol label in "${block.section}".`,
        });
      } else if (transport && wellKnown && wellKnown.transport !== 'both' && wellKnown.transport !== transport) {
        issues.push({
          code: 'PROTOCOL_PORT_MISMATCH',
          severity: 'major',
          domain: facts.domain,
          section: block.section,
          description: `Section "${block.section}" specifies ${transport.toUpperCase()}/${port} (${svc.toUpperCase()}), whereas standard ${svc.toUpperCase()} on port ${port} uses ${wellKnown.transport.toUpperCase()}.`,
          suggestedFix: `Correct the transport protocol to ${wellKnown.transport.toUpperCase()}/${port}.`,
        });
      }
    }
  }
}

function checkFirewallAclLogConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  if (facts.aclRules.length === 0 || facts.firewallLogs.length === 0) return;

  // Check if scenario intentionally explains a firewall/log discrepancy (NAT, stateful return, policy drift, compromised bypass)
  const narrative = `${input.briefing ?? ''}\n${collectSolutionNarrative(input)}`;
  const intentionalBypass =
    /\b(?:nat\b|snat|dnat|stateful\s+(?:return|established)|established\s+session|policy\s+drift|uncommitted|staged\s+config|out-of-band|bypassed?\s+(?:the\s+)?firewall|applied\s+to\s+the\s+wrong\s+interface|not\s+applied\s+to|missing\s+ip\s+access-group|asymmetric\s+rout)\b/i.test(
      narrative
    );

  for (const log of facts.firewallLogs) {
    // 1. Direct sequence number contradiction: log says rule=N PERMIT, but ACL seq N is DENY (or vice versa)
    if (log.ruleSeq !== null) {
      const sameAclRules = log.aclName
        ? facts.aclRules.filter((r) => !r.aclName || r.aclName.toLowerCase() === log.aclName!.toLowerCase())
        : facts.aclRules;
      const citedRule = sameAclRules.find((r) => r.seq === log.ruleSeq);
      if (citedRule && citedRule.action !== log.action) {
        issues.push({
          code: 'FIREWALL_ACL_LOG_CONFLICT',
          severity: 'critical',
          domain: facts.domain,
          section: 'evidence',
          evidenceId: log.artifactId,
          description: `Firewall log (${log.artifactId} line ${log.lineNumber}) records rule ${log.ruleSeq} action=${log.action.toUpperCase()}, but ACL rule ${log.ruleSeq} in ${citedRule.artifactId} line ${citedRule.lineNumber} is configured as "${citedRule.action.toUpperCase()}".`,
          suggestedFix: `Ensure the logged rule sequence and action match the actual ACL definition in ${citedRule.artifactId}.`,
        });
        continue;
      }
    }

    if (intentionalBypass) continue;

    // 2. Top-down first-match evaluation conflict
    // Only evaluate against an ACL that actually governs this log (same ACL name, or single ACL without a named non-matching policy rule like PAN-OS security-rule)
    const namedRuleInLog = log.rawLine.match(/\brule\s*[=:]\s*([A-Za-z][A-Za-z0-9_.-]*)/i)?.[1];
    const logArt = input.evidence.find((e) => e.id === log.artifactId);
    const aclArtIds = new Set(facts.aclRules.map((r) => r.artifactId));
    const aclArts = input.evidence.filter((e) => aclArtIds.has(e.id));
    const logMentionsOtherDevice =
      Boolean(namedRuleInLog) &&
      !facts.aclRules.some((r) => r.aclName?.toLowerCase() === namedRuleInLog!.toLowerCase());
    if (logMentionsOtherDevice) continue;

    // Also skip if log artifact label explicitly names a different firewall device than the parsed ACL artifact (e.g., fw-edge-pan vs fw-core-asa)
    const logDevToken = logArt?.label.match(/\b(fw-[a-z0-9-]+|asa-[a-z0-9-]+|rtr-[a-z0-9-]+|pan-[a-z0-9-]+)\b/i)?.[1]?.toLowerCase();
    const aclDevTokens = aclArts
      .map((a) => a.label.match(/\b(fw-[a-z0-9-]+|asa-[a-z0-9-]+|rtr-[a-z0-9-]+|pan-[a-z0-9-]+)\b/i)?.[1]?.toLowerCase())
      .filter((x): x is string => Boolean(x));
    if (logDevToken && aclDevTokens.length > 0 && !aclDevTokens.includes(logDevToken)) {
      continue;
    }

    const distinctAclNames = new Set(facts.aclRules.map((r) => r.aclName ?? r.artifactId));
    const canEvaluateAuthoritatively =
      Boolean(log.aclName && facts.aclRules.some((r) => r.aclName?.toLowerCase() === log.aclName!.toLowerCase())) ||
      distinctAclNames.size === 1;

    if (!canEvaluateAuthoritatively) continue;

    const evaluated = evaluateAclFirstMatch(facts.aclRules, log);
    if (evaluated.effectiveAction !== log.action) {
      const matchedDesc = evaluated.matchedRule
        ? `rule ${evaluated.matchedRule.seq ?? evaluated.matchedRule.lineNumber} (${evaluated.matchedRule.action.toUpperCase()}) in ${evaluated.matchedRule.artifactId}`
        : 'implicit DENY';
      issues.push({
        code: 'FIREWALL_ACL_LOG_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'evidence',
        evidenceId: log.artifactId,
        description: `Firewall log (${log.artifactId} line ${log.lineNumber}) shows ${log.action.toUpperCase()} for ${log.proto.toUpperCase()} ${log.srcIp} -> ${log.dstIp}${log.dstPort ? `:${log.dstPort}` : ''}, which conflicts with top-down first-match ACL evaluation (${matchedDesc}).`,
        suggestedFix: `Align the ACL rule ordering/conditions with the observed firewall log action, or provide explicit evidence of NAT/stateful-return/interface binding explaining the discrepancy.`,
      });
    }
  }
}

function checkTopologyConfigConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const topology = input.topology;
  if (!topology) return;

  const validEvIds = new Set(input.evidence.map((e) => e.id));
  const allEvidenceText = input.evidence.map((e) => e.content).join('\n');

  // Build device -> configured IPs map from evidence artifacts that declare a hostname or match device name in label
  const configIpsByDevice = new Map<string, { ips: Set<string>; artifactId: string }>();
  for (const art of input.evidence) {
    const hostMatch = art.content.match(/^\s*hostname\s+([A-Za-z0-9_.-]+)/im);
    const deviceKey = hostMatch?.[1]?.toUpperCase();
    if (!deviceKey) continue;
    const ifIps = new Set<string>();
    const ifRe = /\bip\s+address\s+(\d{1,3}(?:\.\d{1,3}){3})(?:\s+\d{1,3}(?:\.\d{1,3}){3}|\/\d{1,2})/gi;
    let m: RegExpExecArray | null;
    while ((m = ifRe.exec(art.content)) !== null) {
      ifIps.add(m[1]);
    }
    if (ifIps.size > 0) {
      configIpsByDevice.set(deviceKey, { ips: ifIps, artifactId: art.id });
    }
  }

  for (const node of topology.nodes ?? []) {
    // 1. Validate evidenceIds referenced on topology nodes exist
    for (const refId of node.evidenceIds ?? []) {
      if (!validEvIds.has(refId)) {
        issues.push({
          code: 'TOPOLOGY_CONFIG_CONFLICT',
          severity: 'major',
          domain: facts.domain,
          section: 'topology',
          description: `Topology node "${node.label}" references nonexistent evidence artifact "${refId}".`,
          suggestedFix: `Update topology node "${node.label}" evidenceIds to reference valid artifact IDs [${Array.from(validEvIds).join(', ')}].`,
        });
      }
    }

    // 2. Compare topology node single IP against hostname-matched device config IPs
    if (node.ipOrCidr) {
      const singleIpMatch = node.ipOrCidr.trim().match(/^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
      if (singleIpMatch) {
        const topoIp = singleIpMatch[1];
        // Find matching device config by exact hostname token inside node.label
        for (const [devKey, cfg] of configIpsByDevice.entries()) {
          const labelUpper = node.label.toUpperCase();
          if (labelUpper === devKey || labelUpper.includes(devKey)) {
            if (!cfg.ips.has(topoIp) && !allEvidenceText.includes(topoIp)) {
              issues.push({
                code: 'TOPOLOGY_CONFIG_CONFLICT',
                severity: 'critical',
                domain: facts.domain,
                section: 'topology',
                evidenceId: cfg.artifactId,
                description: `Topology lists device "${node.label}" with IP ${topoIp}, which contradicts device configuration in ${cfg.artifactId} (configured IPs: ${Array.from(cfg.ips).join(', ')}).`,
                suggestedFix: `Update topology node "${node.label}" IP to match ${cfg.artifactId} (${Array.from(cfg.ips)[0]}).`,
              });
            }
          }
        }
      }
    }
  }
}

function checkAaaConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  if (facts.aaaMethodLists.length === 0 && facts.aaaServerResponses.length === 0) return;
  const solutionText = collectSolutionNarrative(input);

  // 1. Cisco/standard AAA fallback after explicit rejection (vs unreachable)
  const hasExplicitRejection = facts.aaaServerResponses.some((r) => r.outcome === 'rejected');
  const hasUnreachable = facts.aaaServerResponses.some((r) => r.outcome === 'unreachable');
  const hasCustomPamOrBug = /\b(?:pam_unix|sufficient|misconfigured\s+pam|if-authenticated|local-case|bug|bypass)\b/i.test(
    `${input.evidence.map((e) => e.content).join('\n')}\n${solutionText}`
  );

  if (hasExplicitRejection && !hasUnreachable && !hasCustomPamOrBug) {
    // If solution claims local fallback triggered because of the rejection / despite server responding with FAIL/REJECT
    const invalidFallbackClaim =
      /\b(?:fell?\s+back\s+to\s+local|local\s+fallback\s+(?:triggered|occurred|activated|succeeded|allowed))\b/i;
    const negatingFallback =
      /\b(?:does\s+not\s+fall\s+back|did\s+not\s+fall\s+back|will\s+not\s+fall\s+back|never\s+falls?\s+back|cannot\s+fall\s+back|only\s+falls?\s+back\s+when\s+(?:the\s+server\s+is\s+)?unreachable)\b/i;
    if (invalidFallbackClaim.test(solutionText) && !negatingFallback.test(solutionText)) {
      issues.push({
        code: 'AAA_FALLBACK_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        description: `Solution claims AAA local fallback triggered after an explicit TACACS+/RADIUS authentication rejection, contradicting standard AAA fallback semantics (fallback occurs only on server unreachability/error, not explicit FAIL/REJECT).`,
        suggestedFix: `Either update the evidence logs to show AAA server unreachability/timeout, or correct the solution to reflect that explicit server rejection denies login without falling back to local.`,
      });
    }
  }

  // 2. Method list ordering contradiction: config has "group tacacs+ local" while solution claims "local is evaluated first"
  for (const ml of facts.aaaMethodLists) {
    const firstMethod = ml.methods[0];
    const hasLocalAfterRemote =
      (firstMethod === 'tacacs+' || firstMethod === 'radius') && ml.methods.includes('local');
    if (
      hasLocalAfterRemote &&
      /\blocal\s+(?:database|authentication|accounts?)\s+(?:is|are|was)\s+(?:checked|evaluated|tried|queried)\s+(?:first|before\s+(?:tacacs|radius))\b/i.test(
        solutionText
      )
    ) {
      issues.push({
        code: 'AAA_FALLBACK_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: ml.artifactId,
        description: `Solution states local authentication is checked first, contradicting AAA method list in ${ml.artifactId} line ${ml.lineNumber} ("${ml.rawLine.trim()}").`,
        suggestedFix: `Align the solution's AAA evaluation order with the configured method list (${ml.methods.join(' -> ')}).`,
      });
    }
  }
}

function checkDnsEmailConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const solutionText = collectSolutionNarrative(input);
  const factualSentences = solutionText
    .split(/(?:\.(?:\s|$)|\n+)/)
    .filter((s) => s.trim().length > 0 && !isPrescriptiveSentence(s));
  const factualText = factualSentences.join('. ');

  // 1. SPF qualifier contradiction
  if (facts.spfRecords.length === 1) {
    const spf = facts.spfRecords[0];
    if (
      spf.qualifier === '-all' &&
      /\b(?:~all|\+all|softfail|spf\s+(?:allows?|permits?)\s+all)\b/i.test(factualText) &&
      !/\b-all\b/.test(factualText)
    ) {
      issues.push({
        code: 'DNS_EMAIL_RECORD_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: spf.artifactId,
        description: `Evidence (${spf.artifactId}) configures SPF hardfail ("-all"), but the solution describes a different SPF qualifier (softfail/~all/+all).`,
        suggestedFix: `Align the solution's SPF evaluation with the actual DNS TXT record ("${spf.raw}").`,
      });
    } else if (
      spf.qualifier === '~all' &&
      /\b(?:-all\b|hardfail\s+is\s+configured|configured\s+with\s+hardfail)\b/i.test(factualText) &&
      !/\b~all\b/.test(factualText)
    ) {
      issues.push({
        code: 'DNS_EMAIL_RECORD_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: spf.artifactId,
        description: `Evidence (${spf.artifactId}) configures SPF softfail ("~all"), but the solution factually claims hardfail ("-all") is configured.`,
        suggestedFix: `Describe the observed "~all" softfail record accurately and place "-all" in remediation.`,
      });
    }
  }

  // 2. DMARC policy contradiction in factual clauses
  if (facts.dmarcRecords.length === 1) {
    const dmarc = facts.dmarcRecords[0];
    const configuredPolicyMatch = factualText.match(
      /\bdmarc\s+(?:record|policy)\s+(?:is\s+set\s+to|configures?|uses?|enforces?|specifies?|has)\s+[`'"]?p=(none|quarantine|reject)[`'"]?/i
    );
    if (configuredPolicyMatch && configuredPolicyMatch[1].toLowerCase() !== dmarc.policy) {
      issues.push({
        code: 'DNS_EMAIL_RECORD_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: dmarc.artifactId,
        description: `Solution states DMARC policy is configured as p=${configuredPolicyMatch[1]}, contradicting DNS evidence (${dmarc.artifactId}) which shows p=${dmarc.policy}.`,
        suggestedFix: `Correct the observed DMARC policy to p=${dmarc.policy} in factual findings.`,
      });
    }
  }

  // 3. DKIM pass/fail contradiction
  if (facts.dkimResults.length === 1) {
    const dkim = facts.dkimResults[0];
    if (
      dkim.result === 'fail' &&
      /\bdkim\s+(?:passed|succeeded|verified\s+successfully|valid)\b/i.test(factualText) &&
      !/\bdkim\s+(?:fail|failed|invalid)\b/i.test(factualText)
    ) {
      issues.push({
        code: 'DNS_EMAIL_RECORD_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: dkim.artifactId,
        description: `Solution claims DKIM passed, contradicting Authentication-Results in ${dkim.artifactId} (dkim=fail).`,
        suggestedFix: `Update the solution to reflect the observed dkim=fail result.`,
      });
    } else if (
      dkim.result === 'pass' &&
      /\bdkim\s+(?:failed|signature\s+verification\s+failed)\b/i.test(factualText) &&
      !/\bdkim\s+(?:pass|passed)\b/i.test(factualText)
    ) {
      issues.push({
        code: 'DNS_EMAIL_RECORD_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: dkim.artifactId,
        description: `Solution claims DKIM failed, contradicting Authentication-Results in ${dkim.artifactId} (dkim=pass).`,
        suggestedFix: `Update the solution to reflect the observed dkim=pass result (and distinguish DKIM signature validity from DMARC alignment).`,
      });
    }
  }
}

function checkCertificateConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  if (facts.certificates.length === 0) return;
  const solutionText = collectSolutionNarrative(input);
  const factualText = solutionText
    .split(/(?:\.(?:\s|$)|\n+)/)
    .filter((s) => s.trim().length > 0 && !isPrescriptiveSentence(s))
    .join('. ');

  // Determine incident reference timestamp (median or latest valid log timestamp)
  const validEventMs = facts.timelinePoints
    .map((p) => p.epochMs)
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);
  const incidentMs = validEventMs.length > 0 ? validEventMs[validEventMs.length - 1] : null;

  if (facts.certificates.length === 1) {
    const cert = facts.certificates[0];
    // 1. Expiry vs NotAfter contradiction
    if (cert.notAfterMs !== undefined && incidentMs !== null) {
      const isActuallyExpiredAtIncident = cert.notAfterMs < incidentMs;
      const claimsExpired =
        /\bcertificate\s+(?:has\s+expired|is\s+expired|was\s+expired|expired\s+on)\b/i.test(factualText) &&
        !/\b(?:not\s+expired|unexpired|still\s+valid|within\s+validity)\b/i.test(factualText);
      const claimsValidDate =
        /\bcertificate\s+(?:is\s+not\s+expired|validity\s+period\s+is\s+valid|is\s+within\s+its\s+validity)\b/i.test(
          factualText
        );

      if (!isActuallyExpiredAtIncident && claimsExpired) {
        issues.push({
          code: 'CERTIFICATE_SOLUTION_CONFLICT',
          severity: 'critical',
          domain: facts.domain,
          section: 'solution',
          evidenceId: cert.artifactId,
          description: `Solution claims the certificate is expired, but ${cert.artifactId} shows NotAfter "${cert.notAfterRaw}", which is after the incident timestamp.`,
          suggestedFix: `Align the certificate NotAfter date and incident timestamps with the claimed root cause.`,
        });
      } else if (isActuallyExpiredAtIncident && claimsValidDate) {
        issues.push({
          code: 'CERTIFICATE_SOLUTION_CONFLICT',
          severity: 'critical',
          domain: facts.domain,
          section: 'solution',
          evidenceId: cert.artifactId,
          description: `Solution claims the certificate is within its validity window, but ${cert.artifactId} shows NotAfter "${cert.notAfterRaw}", which predates the incident timestamp.`,
          suggestedFix: `Correct either the certificate validity dates or the solution's expiration analysis.`,
        });
      }
    }

    // 2. Self-signed vs trusted public CA contradiction
    if (
      cert.selfSigned &&
      /\bsigned\s+by\s+a\s+trusted\s+(?:public\s+)?ca\b/i.test(factualText) &&
      !/\bself[- ]signed\b/i.test(factualText)
    ) {
      issues.push({
        code: 'CERTIFICATE_SOLUTION_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: cert.artifactId,
        description: `Solution claims the certificate is signed by a trusted public CA, but ${cert.artifactId} shows Subject equals Issuer (self-signed).`,
        suggestedFix: `Update the solution to reflect the self-signed certificate shown in ${cert.artifactId}.`,
      });
    }
  }
}

function checkRoutingSwitchingConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const solutionText = collectSolutionNarrative(input);
  const factualText = solutionText
    .split(/(?:\.(?:\s|$)|\n+)/)
    .filter((s) => s.trim().length > 0 && !isPrescriptiveSentence(s))
    .join('. ');

  // 1. Trunk allowed VLAN list contradiction
  if (facts.trunkAllowedVlans.length === 1) {
    const trunk = facts.trunkAllowedVlans[0];
    const allowedSet = new Set(trunk.allowedVlans);
    const vlanPermittedClaim = factualText.match(
      /\bvlan\s+(\d{1,4})\s+(?:is|was)\s+(?:allowed|permitted|carried)\s+on\s+(?:the\s+)?trunk\b/i
    );
    if (vlanPermittedClaim) {
      const claimedVlan = Number(vlanPermittedClaim[1]);
      if (!allowedSet.has(claimedVlan)) {
        issues.push({
          code: 'ROUTING_SWITCHING_CONFLICT',
          severity: 'critical',
          domain: facts.domain,
          section: 'solution',
          evidenceId: trunk.artifactId,
          description: `Solution states VLAN ${claimedVlan} is allowed on the trunk, contradicting ${trunk.artifactId} line ${trunk.lineNumber} ("${trunk.rawLine.trim()}").`,
          suggestedFix: `Align the trunk allowed VLAN list with the solution narrative.`,
        });
      }
    }
  }
}

function checkCloudIamK8sConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const solutionText = collectSolutionNarrative(input);
  const factualText = solutionText
    .split(/(?:\.(?:\s|$)|\n+)/)
    .filter((s) => s.trim().length > 0 && !isPrescriptiveSentence(s))
    .join('. ');

  // 1. Kubernetes privileged: false vs claimed privileged: true
  if (
    facts.k8sPrivilegedValues.length > 0 &&
    facts.k8sPrivilegedValues.every((k) => k.privileged === false)
  ) {
    if (
      /\b(?:privileged\s*:\s*true|runs?\s+as\s+a\s+privileged\s+container|privileged\s+mode\s+is\s+enabled)\b/i.test(
        factualText
      ) &&
      !/\b(?:privileged\s*:\s*false|not\s+privileged)\b/i.test(factualText)
    ) {
      issues.push({
        code: 'CLOUD_IAM_K8S_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: facts.k8sPrivilegedValues[0].artifactId,
        description: `Solution claims the container runs with privileged: true, contradicting ${facts.k8sPrivilegedValues[0].artifactId} line ${facts.k8sPrivilegedValues[0].lineNumber} which explicitly sets privileged: false.`,
        suggestedFix: `Align the pod securityContext manifest with the solution's root cause.`,
      });
    }
  }

  // 2. IAM explicit Deny override check
  for (const denyStmt of facts.iamDenyStatements) {
    const deniesAll = denyStmt.actions.includes('*') && denyStmt.resources.includes('*');
    if (
      deniesAll &&
      /\b(?:effective\s+access\s+allows|iam\s+policy\s+permits\s+access)\b/i.test(factualText) &&
      !/\bexplicit\s+deny\b/i.test(factualText)
    ) {
      issues.push({
        code: 'CLOUD_IAM_K8S_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        evidenceId: denyStmt.artifactId,
        description: `IAM policy in ${denyStmt.artifactId} includes an explicit wildcard Deny, which overrides Allow statements in AWS/cloud IAM evaluation.`,
        suggestedFix: `Update the policy or effective-access analysis so explicit Deny semantics are respected.`,
      });
    }
  }
}

function checkTimelineChronology(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  if (facts.timelinePoints.length === 0) return;

  const narrative = `${input.title ?? ''}\n${input.briefing ?? ''}\n${collectSolutionNarrative(input)}\n${input.evidence.map((e) => e.content).join('\n')}`;
  const intentionalClockDiscrepancy =
    /\b(?:clock\s+skew|ntp\s+drift|ntp\s+skew|unsynchronized\s+ntp|chronyd=stopped|time\s+drift|timestomp|log\s+tamper|unsynchronized\s+clock|timezone\s+mismatch|utc\s+offset\s+bug|backdated|reverse\s+chronological|newest\s+first)\b/i.test(
      narrative
    );

  // 1. Always check for syntactically invalid calendar timestamps (e.g. 2026-13-40T25:99:00Z)
  for (const pt of facts.timelinePoints) {
    if (!Number.isFinite(pt.epochMs)) {
      issues.push({
        code: 'TIMELINE_CHRONOLOGY_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'evidence',
        evidenceId: pt.artifactId,
        description: `Artifact ${pt.artifactId} line ${pt.lineNumber} contains an invalid timestamp "${pt.raw}".`,
        suggestedFix: `Replace "${pt.raw}" with a valid ISO-8601 timestamp.`,
      });
    }
  }

  if (intentionalClockDiscrepancy) return;

  // 2. Check causal ordering within single log artifacts (only flag clear chronological inversion where a single chronological log jumps backward significantly, ignoring reverse-sorted SIEM tables)
  const byArtifact = new Map<string, ParsedTimelinePoint[]>();
  for (const pt of facts.timelinePoints) {
    if (!Number.isFinite(pt.epochMs)) continue;
    const list = byArtifact.get(pt.artifactId) ?? [];
    list.push(pt);
    byArtifact.set(pt.artifactId, list);
  }

  for (const [artId, pts] of byArtifact.entries()) {
    if (pts.length < 2) continue;
    // Skip JSON/config snapshots or tables where timestamps are metadata fields (e.g. "last_seen", "created", "updated")
    const art = input.evidence.find((e) => e.id === artId) as (typeof input.evidence[number] & { formatHint?: string }) | undefined;
    if (art && (art.formatHint === 'json' || /config|policy|inventory|table|certificate|cert\b/i.test(`${art.category ?? ''} ${art.label}`))) {
      continue;
    }
    // Check if the entire artifact is consistently descending (newest-first UI export)
    let strictlyDescending = true;
    for (let i = 1; i < pts.length; i++) {
      if (pts[i].epochMs > pts[i - 1].epochMs) {
        strictlyDescending = false;
        break;
      }
    }
    if (strictlyDescending && pts.length >= 3) continue;

    // Look for impossible backward jump > 5 minutes in an otherwise ascending log stream (or explicit response before trigger)
    for (let i = 1; i < pts.length; i++) {
      const prev = pts[i - 1];
      const curr = pts[i];
      const deltaMs = curr.epochMs - prev.epochMs;
      if (deltaMs < -5 * 60 * 1000) {
        issues.push({
          code: 'TIMELINE_CHRONOLOGY_CONFLICT',
          severity: 'critical',
          domain: facts.domain,
          section: 'evidence',
          evidenceId: artId,
          description: `Artifact ${artId} has an impossible backward timestamp jump from line ${prev.lineNumber} (${prev.raw}) to line ${curr.lineNumber} (${curr.raw}).`,
          suggestedFix: `Ensure chronological log timestamps in ${artId} increase monotonically (or explicitly document clock skew / NTP drift if intentional).`,
        });
        break;
      }
    }
  }

  // 3. Check explicit causal statements in solution: "at T1 ... followed by / then / triggered ... at T2" where T2 < T1
  const solutionText = collectSolutionNarrative(input);
  const causalOrderRe =
    /\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})?)\b[^.\n]{0,120}\b(?:followed\s+by|then|triggered|led\s+to|subsequently|afterward|later\s+at)\b[^.\n]{0,120}\b(\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:?\d{2})?)\b/gi;
  let cm: RegExpExecArray | null;
  while ((cm = causalOrderRe.exec(solutionText)) !== null) {
    const t1Str = cm[1].includes('T') ? cm[1] : cm[1].replace(' ', 'T');
    const t2Str = cm[2].includes('T') ? cm[2] : cm[2].replace(' ', 'T');
    const t1 = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(t1Str) ? t1Str : `${t1Str}Z`);
    const t2 = Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/.test(t2Str) ? t2Str : `${t2Str}Z`);
    if (Number.isFinite(t1) && Number.isFinite(t2) && t2 < t1) {
      issues.push({
        code: 'TIMELINE_CHRONOLOGY_CONFLICT',
        severity: 'critical',
        domain: facts.domain,
        section: 'solution',
        description: `Solution describes an impossible causal timeline where ${cm[1]} is followed by an earlier timestamp ${cm[2]}.`,
        suggestedFix: `Reconcile event timestamps and UTC/timezone offsets so causal events progress forward in time.`,
      });
    }
  }
}

function checkRubricAndTaskConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const solutionFull = [
    collectSolutionNarrative(input),
    ...(input.containmentSteps ?? []),
    ...(input.remediationSteps ?? []),
    ...(input.recoverySteps ?? []),
    ...(input.verificationSteps ?? []),
    ...(input.defensiveRecommendations ?? []),
  ]
    .join('\n')
    .toLowerCase();

  const visibleEvidenceFull = collectAllEvidenceText(input).toLowerCase();

  // 1. Dynamic rubric vs. official solution consistency:
  // If a rubric criterion mandates a specific IPv4 address or explicit rule number / action that contradicts or is absent from the official solution
  const allCriteria = [
    ...(input.evaluationCriteria ?? []).map((c, idx) => ({ label: `evaluationCriteria[${idx}]`, text: c })),
    ...(input.rubric ?? []).map((r, idx) => ({ label: `rubric[${idx}] (${r.category})`, text: r.criteria })),
  ];

  for (const item of allCriteria) {
    const critIps = item.text.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}(?:\/\d{1,2})?\b/g) ?? [];
    for (const ip of critIps) {
      const bare = ip.split('/')[0];
      const inEvidence = visibleEvidenceFull.includes(bare) || visibleEvidenceFull.includes(ip);
      const inSolution = solutionFull.includes(bare) || solutionFull.includes(ip);
      if (!inEvidence) {
        issues.push({
          code: 'TASK_UNSOLVABLE_FROM_EVIDENCE',
          severity: 'critical',
          domain: facts.domain,
          section: item.label,
          description: `Grading criterion "${item.label}" requires IP/CIDR "${ip}", which is absent from all player-visible evidence.`,
          suggestedFix: `Remove unavailable indicator "${ip}" from the grading criterion or add supporting evidence.`,
        });
        if (!inSolution) {
          issues.push({
            code: 'RUBRIC_SOLUTION_CONTRADICTION',
            severity: 'critical',
            domain: facts.domain,
            section: item.label,
            description: `Grading criterion "${item.label}" requires IP/CIDR "${ip}", which does not appear in the official solution or visible evidence.`,
            suggestedFix: `Ensure the official solution and grading rubric reference the exact same authoritative IP/CIDR indicators.`,
          });
        }
      }
    }

    // Opposite rule/action contradiction between rubric and official solution:
    // e.g., rubric requires "keep/allow/enable rule X" while solution says "remove/delete/deny/disable rule X"
    const rubricRuleMatch = item.text.match(/\b(remove|delete|disable|deny|block|keep|retain|enable|allow|permit)\s+(?:acl\s+)?(?:rule|sequence)\s+(\d+)\b/i);
    if (rubricRuleMatch) {
      const verb = rubricRuleMatch[1].toLowerCase();
      const ruleNum = rubricRuleMatch[2];
      const isRubricRestrictive = /^(?:remove|delete|disable|deny|block)$/.test(verb);
      const oppositeRe = isRubricRestrictive
        ? new RegExp(`\\b(?:keep|retain|enable|allow|permit)\\s+(?:acl\\s+)?(?:rule|sequence)\\s+${ruleNum}\\b`, 'i')
        : new RegExp(`\\b(?:remove|delete|disable|deny|block)\\s+(?:acl\\s+)?(?:rule|sequence)\\s+${ruleNum}\\b`, 'i');
      if (oppositeRe.test(solutionFull)) {
        issues.push({
          code: 'RUBRIC_SOLUTION_CONTRADICTION',
          severity: 'critical',
          domain: facts.domain,
          section: item.label,
          description: `Grading criterion "${item.label}" contradicts the official solution regarding rule ${ruleNum} ("${rubricRuleMatch[0]}").`,
          suggestedFix: `Align the grading rubric and official solution on the exact action required for rule ${ruleNum}.`,
        });
      }
    }
  }

  // 2. Academy-specific parity:
  // a) Optional fields must NOT be marked critical (no undisclosed mandatory grading requirements)
  // b) canonicalAnswersByField must match gradingRules[].canonicalAnswer
  // c) Every factual investigation task's canonical answer must be derivable from visible evidence
  if (input.investigationFields && input.academyGradingRulesFull) {
    for (const field of input.investigationFields) {
      const rule = input.academyGradingRulesFull.find((r) => r.fieldId === field.id);
      if (!rule) continue;

      if (field.required === false && rule.critical === true) {
        issues.push({
          code: 'RUBRIC_SOLUTION_CONTRADICTION',
          severity: 'critical',
          domain: facts.domain,
          section: `field:${field.id}`,
          description: `Optional investigation field "${field.label}" (${field.id}) is marked critical in gradingRules, creating an undisclosed mandatory requirement.`,
          suggestedFix: `Either mark field "${field.id}" as required: true or remove critical: true from its grading rule.`,
        });
      }

      if (input.academyCanonicalAnswersByField && field.id in input.academyCanonicalAnswersByField) {
        const solAns = input.academyCanonicalAnswersByField[field.id];
        const ruleAns = rule.canonicalAnswer;
        const norm = (v: string | string[]) =>
          Array.isArray(v)
            ? [...v].map((x) => x.trim().toLowerCase()).sort().join('|')
            : String(v).trim().toLowerCase();
        if (norm(solAns) !== norm(ruleAns)) {
          issues.push({
            code: 'RUBRIC_SOLUTION_CONTRADICTION',
            severity: 'critical',
            domain: facts.domain,
            section: `field:${field.id}`,
            description: `Official solution canonical answer for "${field.label}" does not match its gradingRule canonicalAnswer.`,
            suggestedFix: `Synchronize solution.canonicalAnswersByField["${field.id}"] with gradingRules["${field.id}"].canonicalAnswer.`,
          });
        }
      }

      // Solvability check for concrete factual field types (ip_cidr, evidence_ref)
      if (field.type === 'ip_cidr') {
        const canon = Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer[0] : rule.canonicalAnswer;
        const bareIp = String(canon ?? '').split('/')[0].trim().toLowerCase();
        if (bareIp && !visibleEvidenceFull.includes(bareIp)) {
          issues.push({
            code: 'TASK_UNSOLVABLE_FROM_EVIDENCE',
            severity: 'critical',
            domain: facts.domain,
            section: `field:${field.id}`,
            description: `Investigation task "${field.label}" expects IP/CIDR "${canon}", which does not exist anywhere in the player-visible evidence.`,
            suggestedFix: `Ensure "${canon}" appears in the player-visible artifacts or correct the expected answer.`,
          });
        }
      }
    }
  }

  // 3. Objective asks about an artifact type that does not exist in evidence
  const objectiveText = `${input.objective ?? ''}\n${(input.investigationFields ?? []).map((f) => f.prompt).join('\n')}`;
  const allArtifactMeta = input.evidence.map((e) => `${e.label} ${e.category ?? ''} ${e.content}`).join('\n').toLowerCase();
  const artifactTypeExpectations: Array<{ re: RegExp; name: string; evidenceMatch: RegExp }> = [
    { re: /\bfrom\s+the\s+(?:pcap|packet\s+capture)\b/i, name: 'packet capture (PCAP)', evidenceMatch: /\b(?:pcap|packet|frame|tcpdump|wireshark|syn|ack|eth|arp|icmp|src=|->)\b/i },
    { re: /\bfrom\s+the\s+(?:x\.509|tls|ssl)\s+certificate\b/i, name: 'TLS/X.509 certificate', evidenceMatch: /\b(?:certificate|x509|subject:|issuer:|not\s*after|not\s*before|cn=|san|sha-?256|tls)\b/i },
    { re: /\bfrom\s+the\s+dns\s+zone\s+file\b/i, name: 'DNS zone file', evidenceMatch: /\b(?:in\s+(?:a|aaaa|cname|txt|mx|ns|ptr|soa)\b|v=spf1|v=dmarc1|dns|zone|bind|nslookup|dig)\b/i },
  ];
  for (const exp of artifactTypeExpectations) {
    if (exp.re.test(objectiveText) && !exp.evidenceMatch.test(allArtifactMeta)) {
      issues.push({
        code: 'TASK_UNSOLVABLE_FROM_EVIDENCE',
        severity: 'critical',
        domain: facts.domain,
        section: 'objective',
        description: `Investigation task asks the player to inspect a ${exp.name}, but no matching artifact exists in the challenge evidence.`,
        suggestedFix: `Add the referenced ${exp.name} artifact or update the investigation prompt to reference actual available evidence.`,
      });
    }
  }
}

function checkHintConsistency(
  input: ChallengeConsistencyInput,
  facts: AuthoritativeScenarioFacts,
  issues: ChallengeConsistencyIssue[]
): void {
  const hints = input.hints ?? [];
  if (hints.length === 0) return;

  const validEvIds = new Set(input.evidence.map((e) => e.id.toLowerCase()));
  const evById = new Map(input.evidence.map((e) => [e.id.toLowerCase(), e]));
  const visibleCorpusLower = collectAllEvidenceText(input).toLowerCase();

  for (let i = 0; i < hints.length; i++) {
    const hint = hints[i] ?? '';
    const hintLabel = `hints[${i}]`;

    // 1. Check explicit ev-N references exist
    const evRefRe = /\b(ev-\d+)\b(?:\s*(?:line|lines|l)\s*(\d+))?/gi;
    let m: RegExpExecArray | null;
    while ((m = evRefRe.exec(hint)) !== null) {
      const refId = m[1].toLowerCase();
      if (!validEvIds.has(refId)) {
        issues.push({
          code: 'HINT_CONSISTENCY_ERROR',
          severity: 'critical',
          domain: facts.domain,
          section: hintLabel,
          evidenceId: m[1],
          description: `Hint ${i + 1} references nonexistent evidence artifact "${m[1]}".`,
          suggestedFix: `Update Hint ${i + 1} to reference a valid evidence artifact (${input.evidence.map((e) => e.label).join(', ')}).`,
        });
      } else if (m[2]) {
        const lineNum = Number(m[2]);
        const art = evById.get(refId)!;
        const lineCount = art.content.split(/\r?\n/).length;
        if (lineNum < 1 || lineNum > lineCount) {
          issues.push({
            code: 'HINT_CONSISTENCY_ERROR',
            severity: 'major',
            domain: facts.domain,
            section: hintLabel,
            evidenceId: art.id,
            description: `Hint ${i + 1} references line ${lineNum} of ${art.id} ("${art.label}"), which only has ${lineCount} lines.`,
            suggestedFix: `Fix the line number in Hint ${i + 1} to fall within 1..${lineCount}.`,
          });
        }
      }
    }

    // 2. Check quoted artifact names that don't match any artifact label OR actual token inside evidence content
    const quotedArtRe = /\b(?:check|inspect|review|examine|in|see)\s+(?:the\s+)?["'`]([A-Za-z0-9][A-Za-z0-9 _./-]{3,50}(?:Log|Config|ACL|Capture|PCAP|Policy|Table|Manifest|Report|Certificate|Headers?|Records?))["'`]/gi;
    while ((m = quotedArtRe.exec(hint)) !== null) {
      const cited = m[1].trim().toLowerCase();
      const matched =
        input.evidence.some((e) => {
          const l = e.label.toLowerCase();
          return l.includes(cited) || cited.includes(l) || e.content.toLowerCase().includes(cited);
        });
      if (!matched) {
        issues.push({
          code: 'HINT_CONSISTENCY_ERROR',
          severity: 'major',
          domain: facts.domain,
          section: hintLabel,
          description: `Hint ${i + 1} directs the player to nonexistent artifact "${m[1]}".`,
          suggestedFix: `Reference an actual visible evidence artifact label instead of "${m[1]}".`,
        });
      }
    }

    // 3. Hints must not introduce ungrounded IPs absent from player-visible evidence
    const hintIps = hint.match(/\b\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/g) ?? [];
    for (const ip of hintIps) {
      if (parseIpv4ToUint32(ip) === null) continue;
      if (ip === '0.0.0.0' || ip.startsWith('255.') || ip.startsWith('0.0.')) continue;
      if (!visibleCorpusLower.includes(ip)) {
        issues.push({
          code: 'HINT_CONSISTENCY_ERROR',
          severity: 'major',
          domain: facts.domain,
          section: hintLabel,
          description: `Hint ${i + 1} introduces IP address "${ip}", which does not appear in any player-visible evidence.`,
          suggestedFix: `Remove undisclosed IP "${ip}" from Hint ${i + 1} or use an IP present in the artifacts.`,
        });
      }
    }

    // 4. Duplicate/non-progressive hints
    for (let j = i + 1; j < hints.length; j++) {
      const a = hint.trim().toLowerCase().replace(/\s+/g, ' ');
      const b = (hints[j] ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
      if (a.length > 0 && a === b) {
        issues.push({
          code: 'HINT_CONSISTENCY_ERROR',
          severity: 'major',
          domain: facts.domain,
          section: `hints[${j}]`,
          description: `Hint ${i + 1} and Hint ${j + 1} are identical instead of providing progressive guidance.`,
          suggestedFix: `Make each progressive hint build incrementally from artifact orientation to root-cause correlation.`,
        });
      }
    }
  }

  // 5. Early Hint 1 must not directly leak exact remediation commands or verbatim full expected answer
  const hint1 = (hints[0] ?? '').trim();
  const hint1Lower = hint1.toLowerCase();
  if (input.expectedAnswer) {
    const expNorm = input.expectedAnswer.trim().toLowerCase();
    if (expNorm.length >= 24 && hint1Lower.includes(expNorm)) {
      issues.push({
        code: 'HINT_CONSISTENCY_ERROR',
        severity: 'critical',
        domain: facts.domain,
        section: 'hints[0]',
        description: `Hint 1 directly reveals the full expected answer.`,
        suggestedFix: `Make Hint 1 a gentle directional clue pointing to the relevant evidence artifact without stating the final answer.`,
      });
    }
  }
}

// ============================================================================
// Main Cross-Component Consistency Validation Entrypoint
// ============================================================================

export function validateChallengeConsistency(
  input: ChallengeConsistencyInput
): ChallengeConsistencyReport {
  const facts = extractAuthoritativeScenarioFacts(input);
  const issues: ChallengeConsistencyIssue[] = [];

  checkTitleConsistencyAndLeaks(input, facts, issues);
  checkSubnetCidrMembership(input, facts, issues);
  checkProtocolPortMappings(input, facts, issues);
  checkFirewallAclLogConsistency(input, facts, issues);
  checkTopologyConfigConsistency(input, facts, issues);
  checkAaaConsistency(input, facts, issues);
  checkDnsEmailConsistency(input, facts, issues);
  checkCertificateConsistency(input, facts, issues);
  checkRoutingSwitchingConsistency(input, facts, issues);
  checkCloudIamK8sConsistency(input, facts, issues);
  checkTimelineChronology(input, facts, issues);
  checkRubricAndTaskConsistency(input, facts, issues);
  checkHintConsistency(input, facts, issues);

  if (input.includeEvidenceGrounding) {
    const grounding = validateEvidenceGrounding(input);
    for (const g of grounding.issues) {
      issues.push({
        code:
          g.code === 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE'
            ? 'TASK_UNSOLVABLE_FROM_EVIDENCE'
            : g.code === 'TITLE_OR_BRIEFING_ANSWER_LEAK'
            ? 'TITLE_LEAKS_SOLUTION'
            : 'RUBRIC_SOLUTION_CONTRADICTION',
        severity: g.severity,
        domain: facts.domain,
        section: g.section,
        evidenceId: g.evidenceId,
        description: `[${g.code}] ${g.description}`,
        suggestedFix: g.suggestedFix,
      });
    }
  }

  // Deduplicate identical issues
  const seen = new Set<string>();
  const deduped: ChallengeConsistencyIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.code}|${issue.section}|${issue.evidenceId ?? ''}|${issue.description}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(issue);
    }
  }

  const counts = {
    critical: deduped.filter((i) => i.severity === 'critical').length,
    major: deduped.filter((i) => i.severity === 'major').length,
    minor: deduped.filter((i) => i.severity === 'minor').length,
  };

  return {
    valid: counts.critical === 0 && counts.major === 0,
    facts,
    issues: deduped,
    counts,
  };
}

// ============================================================================
// Safe Deterministic Auto-Correction (Only Unambiguous Mechanical Fixes)
// ============================================================================

export function applySafeDeterministicConsistencyFixes<
  T extends {
    evidence: Array<{ id: string; label: string; content: string }>;
    topology?: NetworkTopologyData | null;
    hints?: string[];
  }
>(scenario: T): { scenario: T; appliedFixes: string[] } {
  const appliedFixes: string[] = [];
  const validEvIds = new Set(scenario.evidence.map((e) => e.id));
  const evLabelById = new Map(scenario.evidence.map((e) => [e.id.toLowerCase(), e.label]));

  let topology = scenario.topology;
  if (topology && Array.isArray(topology.nodes)) {
    let topologyChanged = false;
    const fixedNodes = topology.nodes.map((node) => {
      if (!Array.isArray(node.evidenceIds)) return node;
      const filtered = node.evidenceIds.filter((id) => validEvIds.has(id));
      if (filtered.length !== node.evidenceIds.length) {
        topologyChanged = true;
        appliedFixes.push(
          `Removed nonexistent evidenceIds from topology node "${node.label}".`
        );
        return { ...node, evidenceIds: filtered };
      }
      return node;
    });
    if (topologyChanged) {
      topology = { ...topology, nodes: fixedNodes };
    }
  }

  let hints = scenario.hints;
  if (Array.isArray(hints)) {
    let hintsChanged = false;
    const fixedHints = hints.map((hint, idx) => {
      const updated = hint.replace(/\b(ev-\d+)\b/gi, (match, idToken: string) => {
        const label = evLabelById.get(idToken.toLowerCase());
        if (label) {
          hintsChanged = true;
          appliedFixes.push(`Replaced raw internal ID "${match}" with "${label}" in hints[${idx}].`);
          return label;
        }
        return match;
      });
      return updated;
    });
    if (hintsChanged) {
      hints = fixedHints;
    }
  }

  return {
    scenario: {
      ...scenario,
      ...(topology !== undefined ? { topology } : {}),
      ...(hints !== undefined ? { hints } : {}),
    },
    appliedFixes,
  };
}

// ============================================================================
// Evaluation Feedback Consistency Reconciliation ("What You Missed" Guard)
// ============================================================================

const FEEDBACK_STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'your', 'you', 'answer', 'submission',
  'missing', 'missed', 'did', 'not', 'identify', 'mention', 'include', 'explain', 'specify',
  'provide', 'state', 'address', 'describe', 'failed', 'need', 'needs', 'should', 'must',
  'more', 'detail', 'details', 'clearly', 'specifically', 'exact', 'based', 'evidence',
  'incident', 'issue', 'problem', 'cause', 'root', 'remediation', 'step', 'steps', 'how', 'why',
  'what', 'which', 'where', 'when', 'into', 'onto', 'over', 'about', 'that', 'also', 'both',
]);

function extractConcreteFeedbackTokens(text: string): {
  hardTokens: string[];
  meaningfulWords: string[];
} {
  const lower = text.toLowerCase();
  // Concrete technical identifiers: IPs, CIDRs, ports, rule numbers, commands, hostnames, CVEs
  const hardSet = new Set<string>();
  const ipMatches = lower.match(/\b\d{1,3}(?:\.\d{1,3}){3}(?:\/\d{1,2})?\b/g) ?? [];
  for (const m of ipMatches) hardSet.add(m);
  const cveMatches = lower.match(/\bcve-\d{4}-\d{4,7}\b/g) ?? [];
  for (const m of cveMatches) hardSet.add(m);
  const ruleMatches = lower.match(/\b(?:rule|seq|sequence)\s+\d+\b/g) ?? [];
  for (const m of ruleMatches) hardSet.add(m.replace(/\s+/g, ' '));
  const portMatches = lower.match(/\b(?:tcp|udp)\/\d{1,5}\b|\bport\s+\d{1,5}\b/g) ?? [];
  for (const m of portMatches) hardSet.add(m.replace(/\s+/g, ' '));

  const words = lower
    .replace(/[^a-z0-9_./:-]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !FEEDBACK_STOPWORDS.has(w));

  return {
    hardTokens: Array.from(hardSet),
    meaningfulWords: Array.from(new Set(words)),
  };
}

/**
 * Ensures "What You Missed" never asks for technical facts or concepts that the
 * player already accurately provided in their submitted answer or that were
 * already credited in "What You Got Right".
 */
export function reconcileEvaluationFeedback(params: {
  userAnswer: string;
  scorePercent: number;
  correct: boolean;
  whatYouGotRight: string[];
  whatYouMissed: string[];
}): {
  whatYouGotRight: string[];
  whatYouMissed: string[];
  removedContradictoryMissed: string[];
} {
  const { userAnswer, scorePercent, correct, whatYouGotRight, whatYouMissed } = params;

  // A 100% correct answer has nothing missed
  if (correct && scorePercent >= 100) {
    return {
      whatYouGotRight,
      whatYouMissed: [],
      removedContradictoryMissed: whatYouMissed,
    };
  }

  const answerLower = userAnswer.toLowerCase();
  const rightLower = whatYouGotRight.join(' ').toLowerCase();
  const coveredCorpus = `${answerLower}\n${rightLower}`;

  const keptMissed: string[] = [];
  const removed: string[] = [];

  for (const item of whatYouMissed) {
    const { hardTokens, meaningfulWords } = extractConcreteFeedbackTokens(item);

    // If the missed bullet specifically requests concrete hard tokens (IPs, rule numbers, CVEs, ports)
    // and ALL of them are already present in the player's answer, it's a contradictory missed item.
    const allHardTokensPresent =
      hardTokens.length > 0 &&
      hardTokens.every((tok) => {
        const bare = tok.replace(/^port\s+/, '').replace(/^(?:rule|seq|sequence)\s+/, '');
        return answerLower.includes(tok) || (bare.length >= 2 && new RegExp(`\\b${bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(answerLower));
      });

    // Or if >= 75% of the bullet's meaningful technical words already appear in whatYouGotRight + userAnswer
    const overlapCount = meaningfulWords.filter((w) => coveredCorpus.includes(w)).length;
    const highOverlap = meaningfulWords.length >= 3 && overlapCount / meaningfulWords.length >= 0.78;

    if (allHardTokensPresent && (meaningfulWords.length <= 4 || overlapCount / Math.max(1, meaningfulWords.length) >= 0.5)) {
      removed.push(item);
      continue;
    }
    if (highOverlap && hardTokens.length === 0) {
      removed.push(item);
      continue;
    }

    keptMissed.push(item);
  }

  return {
    whatYouGotRight,
    whatYouMissed: keptMissed,
    removedContradictoryMissed: removed,
  };
}
