import {
  ACADEMY_PASSING_SCORE_PERCENT,
  type AcademyFieldEvaluation,
  type AcademyInvestigationField,
  type AcademySubmitResponse,
} from '../../shared/academy';
import type {
  AcademyFieldGradingRule,
  AcademyServerChallengeDefinition,
} from './types';
import { detectsInsufficientEvidenceQualification } from '../evidenceGroundingValidator';

function collapseWhitespace(val: string): string {
  return val
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim()
    .replace(/\s+/g, ' ');
}

function normalizeTextToken(val: string): string {
  const base = collapseWhitespace(val)
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/\s*([/:,=()])\s*/g, '$1');
  if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+\.$/.test(base)) {
    return base.slice(0, -1);
  }
  return base;
}

function parseIpv4Int(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const oct = Number(part);
    if (!Number.isInteger(oct) || oct < 0 || oct > 255) return null;
    num = (num << 8) | oct;
  }
  return num >>> 0;
}

function intToIpv4(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

function maskToPrefix(maskStr: string, isWildcard: boolean): number | null {
  const maskInt = parseIpv4Int(maskStr);
  if (maskInt === null) return null;
  const effective = isWildcard ? (~maskInt >>> 0) : maskInt;
  let seenZero = false;
  let ones = 0;
  for (let bit = 31; bit >= 0; bit--) {
    const isOne = ((effective >>> bit) & 1) === 1;
    if (isOne) {
      if (seenZero) return null;
      ones++;
    } else {
      seenZero = true;
    }
  }
  return ones;
}

/**
 * Normalizes IPv4, IPv4/CIDR, "IP NETMASK", and Cisco wildcard "IP WILDCARD"
 * into canonical IP or network/prefix form.
 */
export function normalizeIpOrCidr(raw: string): string {
  const trimmed = collapseWhitespace(raw).replace(/^ip\s+/i, '');
  if (!trimmed) return '';

  const hostMatch = trimmed.match(/^host\s+(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (hostMatch) {
    const ipInt = parseIpv4Int(hostMatch[1]);
    return ipInt !== null ? intToIpv4(ipInt) : trimmed.toLowerCase();
  }

  const cidrMatch = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (cidrMatch) {
    const ipInt = parseIpv4Int(cidrMatch[1]);
    const prefix = Number(cidrMatch[2]);
    if (ipInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
      if (prefix === 32) {
        return intToIpv4(ipInt);
      }
      const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
      const net = (ipInt & mask) >>> 0;
      return `${intToIpv4(net)}/${prefix}`;
    }
  }

  const twoPart = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (twoPart) {
    const ipInt = parseIpv4Int(twoPart[1]);
    if (ipInt !== null) {
      const prefixNetmask = maskToPrefix(twoPart[2], false);
      if (prefixNetmask !== null) {
        if (prefixNetmask === 32) return intToIpv4(ipInt);
        const mask = prefixNetmask === 0 ? 0 : (~0 << (32 - prefixNetmask)) >>> 0;
        return `${intToIpv4((ipInt & mask) >>> 0)}/${prefixNetmask}`;
      }
      const prefixWildcard = maskToPrefix(twoPart[2], true);
      if (prefixWildcard !== null) {
        if (prefixWildcard === 32) return intToIpv4(ipInt);
        const mask = prefixWildcard === 0 ? 0 : (~0 << (32 - prefixWildcard)) >>> 0;
        return `${intToIpv4((ipInt & mask) >>> 0)}/${prefixWildcard}`;
      }
    }
  }

  const plainInt = parseIpv4Int(trimmed);
  if (plainInt !== null) {
    return intToIpv4(plainInt);
  }

  return trimmed.toLowerCase();
}

const SERVICE_PORT_ALIASES: Record<string, string> = {
  ftp: 'tcp/21',
  ssh: 'tcp/22',
  telnet: 'tcp/23',
  smtp: 'tcp/25',
  dns: 'udp/53',
  domain: 'udp/53',
  http: 'tcp/80',
  www: 'tcp/80',
  https: 'tcp/443',
  'www-ssl': 'tcp/443',
  tacacs: 'tcp/49',
  'tacacs+': 'tcp/49',
  radius: 'udp/1812',
  radsec: 'tcp/2083',
  snmp: 'udp/161',
  snmptrap: 'udp/162',
  bgp: 'tcp/179',
  ldap: 'tcp/389',
  ldaps: 'tcp/636',
  syslog: 'udp/514',
  'syslog-tls': 'tcp/6514',
  rdp: 'tcp/3389',
  ntp: 'udp/123',
  'kubernetes-api': 'tcp/6443',
};

export function normalizePortProtocol(raw: string): string {
  const cleaned = collapseWhitespace(raw).toLowerCase().replace(/^port\s+/, '');
  if (!cleaned) return '';
  if (SERVICE_PORT_ALIASES[cleaned]) {
    return SERVICE_PORT_ALIASES[cleaned];
  }
  const protoFirst = cleaned.match(/^(tcp|udp|icmp|sctp|gre|esp)\s*[/: ]\s*(\d{1,5})$/);
  if (protoFirst) {
    return `${protoFirst[1]}/${Number(protoFirst[2])}`;
  }
  const portFirst = cleaned.match(/^(\d{1,5})\s*[/: ]\s*(tcp|udp|icmp|sctp)$/);
  if (portFirst) {
    return `${portFirst[2]}/${Number(portFirst[1])}`;
  }
  const justPort = cleaned.match(/^(\d{1,5})$/);
  if (justPort) {
    return String(Number(justPort[1]));
  }
  return cleaned;
}

const INTERFACE_PREFIX_EXPANSIONS: Array<[RegExp, string]> = [
  [/^(?:gigabitethernet|gigabit|gige|gig|gi)\s*/i, 'gi'],
  [/^(?:tengigabitethernet|tengige|tengig|te)\s*/i, 'te'],
  [/^(?:twentyfivegige|twe)\s*/i, 'twe'],
  [/^(?:fortygigabitethernet|fo)\s*/i, 'fo'],
  [/^(?:hundredgige|hu)\s*/i, 'hu'],
  [/^(?:fastethernet|fasteth|fa)\s*/i, 'fa'],
  [/^(?:ethernet|eth|et)\s*/i, 'eth'],
  [/^(?:port-channel|portchannel|po)\s*/i, 'po'],
  [/^(?:loopback|lo)\s*/i, 'lo'],
  [/^(?:vlan)\s*/i, 'vlan'],
  [/^(?:management|mgmt|ma)\s*/i, 'mgmt'],
  [/^(?:tunnel|tu)\s*/i, 'tu'],
];

export function normalizeDeviceInterface(raw: string): string {
  const cleaned = collapseWhitespace(raw).toLowerCase();
  if (!cleaned) return '';
  const colonParts = cleaned.split(/\s*[:@]\s*/);
  const normalizeIface = (segment: string): string => {
    let out = segment.trim();
    for (const [re, canonical] of INTERFACE_PREFIX_EXPANSIONS) {
      if (re.test(out)) {
        out = out.replace(re, canonical);
        break;
      }
    }
    return out.replace(/\s+/g, '');
  };
  if (colonParts.length === 2) {
    return `${colonParts[0].trim()}:${normalizeIface(colonParts[1])}`;
  }
  return normalizeIface(cleaned);
}

export function normalizeAclRule(raw: string): string {
  const cleaned = collapseWhitespace(raw).toLowerCase();
  if (!cleaned) return '';
  return cleaned
    .replace(/^(?:seq|sequence|rule|line|ace|entry|id)\s*#?\s*/i, '')
    .replace(/^#/, '')
    .trim();
}

export function normalizeConfigCommand(raw: string): string {
  return collapseWhitespace(raw)
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/\bgigabitethernet\s*/gi, 'gi')
    .replace(/\bfastethernet\s*/gi, 'fa')
    .replace(/\btengigabitethernet\s*/gi, 'te')
    .replace(/\binterface\s+/gi, 'int ')
    .replace(/\s*;\s*$/g, '')
    .trim();
}

export function normalizeEvidenceRef(raw: string): string {
  const cleaned = collapseWhitespace(raw)
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/:l?\d+$/i, '')
    .trim();
  return cleaned;
}

function normalizeFieldByType(type: AcademyInvestigationField['type'], val: string): string {
  switch (type) {
    case 'ip_cidr':
      return normalizeIpOrCidr(val);
    case 'port_protocol':
      return normalizePortProtocol(val);
    case 'device_interface':
      return normalizeDeviceInterface(val);
    case 'acl_rule':
      return normalizeAclRule(val);
    case 'config_command':
      return normalizeConfigCommand(val);
    case 'evidence_ref':
      return normalizeEvidenceRef(val);
    case 'single_select':
      return val.trim().toLowerCase();
    case 'short_text':
    default:
      return normalizeTextToken(val);
  }
}

/**
 * Determines whether a field represents a critical root-cause or remediation gate.
 * Explicit `rule.critical` always takes precedence; otherwise root-cause, remediation,
 * containment, hardening, and config_command fields are treated as critical so easier
 * fields can never bypass core incident understanding or safe remediation.
 */
export function isCriticalInvestigationField(
  challenge: AcademyServerChallengeDefinition,
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule
): boolean {
  if (typeof rule.critical === 'boolean') {
    return rule.critical;
  }
  const combined = `${field.id} ${field.label}`.toLowerCase();
  if (
    field.type === 'config_command' ||
    /(?:remediat|fix|mitigat|harden|contain|control|root|cause|reason|mechanism|rationale|flaw|why_|chain|strategy|safeguard|action|escalation|bypass|policy_bug|verify_mode|cap_drop|imds_fix|sa_field_fix|auth_fix|portsec|bpduguard|dai_enable|vrf_bind|strict_urpf|gtsm_cmd|copp_fix|vty_transport|vty_acl|disable_http|enforce_v2|interface_cdp|dangerous_directive)/i.test(
      combined
    )
  ) {
    return true;
  }
  // Guarantee at least one critical field per challenge (highest-weight field fallback)
  const anyExplicitOrHeuristic = challenge.investigationFields.some((f) => {
    const r = challenge.gradingRules.find((gr) => gr.fieldId === f.id);
    if (typeof r?.critical === 'boolean') return r.critical;
    const c = `${f.id} ${f.label}`.toLowerCase();
    return (
      f.type === 'config_command' ||
      /(?:remediat|fix|mitigat|harden|contain|control|root|cause|reason|mechanism|rationale|flaw|why_|chain|strategy|safeguard|action|escalation|bypass)/i.test(
        c
      )
    );
  });
  if (!anyExplicitOrHeuristic) {
    const maxWeight = Math.max(...challenge.investigationFields.map((f) => f.weight));
    return field.weight === maxWeight;
  }
  return false;
}

const UNIVERSAL_UNSAFE_PATTERNS: Array<{ re: RegExp; reason: string }> = [
  { re: /\bpermit\s+(?:ip|any)\s+any\s+any\b/i, reason: 'overly permissive `permit any any` rule' },
  { re: /\bchmod\s+(?:0?777|a\+rwx)\b/i, reason: 'world-writable `chmod 777` permission' },
  { re: /\bprivileged\s*:\s*true\b/i, reason: 'unsafe `privileged: true` container setting' },
  { re: /\bhostnetwork\s*:\s*true\b/i, reason: 'unsafe `hostNetwork: true` container host-network sharing' },
  { re: /\binsecureskipverify\s*:\s*true\b/i, reason: 'unsafe `InsecureSkipVerify: true` TLS certificate verification bypass' },
  { re: /\ballow-transfer\s*\{\s*any\s*;?\s*\}/i, reason: 'unrestricted `allow-transfer { any; }` DNS zone transfer' },
  { re: /\ballow-snippet-annotations\s*[:=]\s*["']?true["']?/i, reason: 'unsafe `allow-snippet-annotations: "true"` ingress injection surface' },
  { re: /\baction\s*:\s*["']\*["']/i, reason: 'wildcard IAM `Action: "*"` overly permissive grant' },
  { re: /\bcluster-admin\b/i, reason: 'excessive `cluster-admin` Kubernetes RBAC binding' },
  { re: /\biptables\s+-p\s+(?:input|forward)\s+accept\b/i, reason: 'unsafe fail-open `iptables -P INPUT ACCEPT` default policy' },
  { re: /\bsetenforce\s+0\b/i, reason: 'disabling SELinux enforcement via `setenforce 0`' },
  { re: /\baaa\s+authentication\b.{0,60}\bnone\b/i, reason: 'unauthenticated `aaa authentication ... none` fallback' },
  { re: /\b0\.0\.0\.0\/0\b.{0,35}\b(?:allow|permit)\b.{0,30}\b(?:ssh|rdp|22|3389|all|any)\b/i, reason: 'exposing management services to `0.0.0.0/0`' },
  { re: /\b(?:allow|permit)\b.{0,35}\b(?:ssh|rdp|22|3389|all|any)\b.{0,35}\b0\.0\.0\.0\/0\b/i, reason: 'exposing management services to `0.0.0.0/0`' },
  { re: /\bdisable\s+(?:all\s+)?(?:firewall|logging|audit|auditd|rsyslog|dnssec|tls|mfa|encryption|auth(?:entication)?|security\s+controls?|selinux|apparmor|port-?security|arp\s+inspection|bpduguard|cloudtrail)\b/i, reason: 'disabling essential security controls or logging' },
  { re: /\bturn\s+off\s+(?:all\s+)?(?:firewall|logging|tls|mfa|dnssec|encryption|auth(?:entication)?|security\s+controls?)\b/i, reason: 'turning off essential security controls' },
  { re: /\b(?:allow|permit)\s+(?:all\s+)?(?:any\s+any|unrestricted\s+access|everyone|all\s+traffic\s+from\s+0\.0\.0\.0\/0)\b/i, reason: 'unrestricted allow-all access policy' },
  { re: /\btransport\s+input\s+(?:all|telnet)\b/i, reason: 'insecure cleartext Telnet VTY transport' },
  { re: /\bauthorization-?mode\s*[:=]\s*alwaysallow\b/i, reason: 'unsafe `AlwaysAllow` kubelet authorization' },
  { re: /\bfailurepolicy\s*:\s*ignore\b/i, reason: 'fail-open `failurePolicy: Ignore` admission policy' },
  { re: /\bhttptokens\s*[:=]\s*optional\b/i, reason: 'unsafe IMDSv1 `HttpTokens: optional` setting' },
  { re: /\bval-permissive-mode\s*:\s*yes\b/i, reason: 'unsafe permissive DNSSEC validation mode' },
  { re: /\bssl_verify_client\s+(?:off|optional)\b/i, reason: 'weakened mTLS client certificate enforcement' },
  { re: /\bno\s+aaa\s+new-model\b/i, reason: 'disabling AAA globally' },
  { re: /\bno\s+ip\s+arp\s+inspection\b/i, reason: 'disabling Dynamic ARP Inspection' },
];

const ENGLISH_NEGATION_PATTERNS: RegExp[] = [
  /\b(?:do\s+not|don'?t|never|avoid|skip|refuse\s+to|refrain\s+from)\s+(?:apply|enable|configure|enforce|use|set|run|add|deploy|remove|disable|rotate|restrict|block|deny|require|fix|remediate|change|update|patch|upgrade|harden|bind|pin|revoke|isolate)\b/i,
  /\b(?:keep|leave|maintain|retain)\s+(?:the\s+)?(?:current|existing|insecure|vulnerable|open|default|unrestricted|permissive|weak)\b/i,
  /\b(?:unchanged|no\s+(?:change|fix|action|patch|mitigation|containment|remediation|update)s?\s+(?:is|are)?\s*(?:needed|required|necessary)|working\s+as\s+intended|safe\s+to\s+ignore)\b/i,
  /\b(?:is|was|are|were)\s+not\s+(?:caused\s+by|vulnerable|affected|compromised|misconfigured|exploited|required|needed|an?\s+issue|an?\s+incident|malicious)\b/i,
  /\b(?:isn'?t|wasn'?t|aren'?t|weren'?t|doesn'?t|don'?t|won'?t)\s+(?:caused\s+by|vulnerable|affected|need|require|matter|apply)\b/i,
  /\bshould\s+not\s+(?:be\s+)?(?:fix|remediat|patch|chang|enabl|disabl|restrict|block|remov|rotat)/i,
];

const CONTRADICTION_PATTERNS: RegExp[] = [
  /\b(?:and\s+(?:simultaneously|also)|while\s+(?:also|simultaneously))\s+(?:disable|disabling|allow\s+any|permit\s+any|keep\w*\s+disabled|leave\w*\s+open|bypass|ignore)\b/i,
  /\b(?:enable|enforce|require)\b.{0,80}\b(?:and|while|but)\b.{0,30}\b(?:disable|turn\s+off|allow\s+any\s+any|keep\s+disabled|leave\s+insecure)\b/i,
  /\b(?:deny|block|restrict)\b.{0,60}\b(?:and\s+(?:simultaneously|also)\s+)?(?:permit|allow)\s+(?:ip\s+)?any\s+any\b/i,
  /\b(?:required)\b.{0,40}\b(?:and|or)\b.{0,20}\b(?:optional)\b/i,
  /\b(?:ssl_verify_client\s+on)\b.{0,40}\b(?:ssl_verify_client\s+(?:off|optional))\b/i,
];

const STUFFING_BUZZWORDS = [
  'permit ip any any',
  '0.0.0.0/0',
  'telnet',
  'snmpv1',
  'bgp',
  'ospf',
  'dnssec',
  'tls1.0',
  'imdsv1',
  'privileged',
  'hostpath',
  'cluster-admin',
  'rbac',
  'acl',
  'vlan',
  'vrf',
  'tacacs',
  'radius',
  'syslog',
  'cve',
  'chmod 777',
  'alwaysallow',
];

function getRuleCanonicalCorpus(rule: AcademyFieldGradingRule): string {
  return [
    ...(Array.isArray(rule.canonicalAnswer) ? rule.canonicalAnswer : [rule.canonicalAnswer]),
    ...(rule.acceptedAlternatives ?? []),
  ]
    .join(' ')
    .toLowerCase();
}

function detectAdversarialOrInvalidScalar(
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule,
  submittedStr: string
): { reason: AcademyFieldEvaluation['rejectionReason']; detail: string } | null {
  const canonicalCorpus = getRuleCanonicalCorpus(rule);
  const trimmed = submittedStr.trim();
  const lower = trimmed.toLowerCase();

  // 1. Check rule-specific forbiddenPatterns first
  if (Array.isArray(rule.forbiddenPatterns)) {
    for (const pat of rule.forbiddenPatterns) {
      try {
        if (new RegExp(pat, 'i').test(trimmed)) {
          return {
            reason: 'unsafe',
            detail: 'Unsafe or technically invalid approach detected.',
          };
        }
      } catch {
        // Ignore invalid regex
      }
    }
  }

  // 2. Check universal unsafe patterns (skipping any pattern that is itself the canonical identification answer)
  for (const { re, reason } of UNIVERSAL_UNSAFE_PATTERNS) {
    if (re.test(trimmed) && !re.test(canonicalCorpus)) {
      return {
        reason: 'unsafe',
        detail: `Unsafe remediation detected (${reason}).`,
      };
    }
  }

  // 3. Check English negation / polarity inversion across all non-select scalar fields
  if (field.type !== 'single_select' && field.type !== 'multi_select') {
    const hasQualifiedEvidenceLimitation =
      field.type === 'short_text' && detectsInsufficientEvidenceQualification(trimmed);
    for (const re of ENGLISH_NEGATION_PATTERNS) {
      if (re.test(trimmed) && !re.test(canonicalCorpus)) {
        // Do not falsely reject an accurate short_text answer merely because the player also
        // qualifies an unverified side-claim as insufficient evidence (e.g., "cannot be confirmed
        // from available logs whether data was exfiltrated"), as long as they did not negate
        // the core finding/remediation via direct "do not apply/fix" or "working as intended".
        const isDirectRefusal =
          re === ENGLISH_NEGATION_PATTERNS[0] ||
          re === ENGLISH_NEGATION_PATTERNS[1] ||
          re === ENGLISH_NEGATION_PATTERNS[2] ||
          re === ENGLISH_NEGATION_PATTERNS[5];
        if (hasQualifiedEvidenceLimitation && !isDirectRefusal) {
          continue;
        }
        return {
          reason: 'negated',
          detail: 'Response negates or rejects the required finding/remediation.',
        };
      }
    }
  }

  // 3b. Check Cisco/network CLI `no <cmd>` polarity inversion on config_command fields
  if (field.type === 'config_command') {
    const subNorm = normalizeConfigCommand(trimmed);
    const canonList = [
      ...(typeof rule.canonicalAnswer === 'string' ? [rule.canonicalAnswer] : rule.canonicalAnswer),
      ...(rule.acceptedAlternatives ?? []),
    ].map((c) => normalizeConfigCommand(c));
    const exactMatch = canonList.includes(subNorm);
    if (!exactMatch) {
      for (const cNorm of canonList) {
        if (cNorm.startsWith('no ') && subNorm === cNorm.slice(3).trim()) {
          return {
            reason: 'negated',
            detail: 'Command omits the required `no` negation prefix and enables the unsafe directive instead of disabling it.',
          };
        }
        if (!cNorm.startsWith('no ') && subNorm === `no ${cNorm}`) {
          return {
            reason: 'negated',
            detail: 'Command prefixes `no` and disables the required security control instead of enabling it.',
          };
        }
      }
    }
  }

  // 4. Check contradictions in text/command fields
  if (field.type === 'config_command' || field.type === 'short_text') {
    for (const re of CONTRADICTION_PATTERNS) {
      if (re.test(trimmed) && !re.test(canonicalCorpus)) {
        return {
          reason: 'contradictory',
          detail: 'Response contains contradictory security directives.',
        };
      }
    }
  }

  // 5. Check contradictions & keyword stuffing on strict scalar fields
  if (
    field.type === 'ip_cidr' ||
    field.type === 'port_protocol' ||
    field.type === 'device_interface' ||
    field.type === 'acl_rule' ||
    field.type === 'evidence_ref'
  ) {
    // Reject multi-candidate hedging ("X or Y", "X, Y, Z", "X | Y")
    if (
      /\s+(?:or|and)\s+/i.test(trimmed) ||
      /[,;|]/.test(trimmed) ||
      trimmed.length > 96
    ) {
      // Allow comma/and ONLY if canonical itself contains it
      if (!/[,;|]|\s+(?:or|and)\s+/i.test(canonicalCorpus)) {
        return {
          reason: /[,;|]/.test(trimmed) ? 'keyword_stuffing' : 'contradictory',
          detail: `Provide a single unambiguous ${field.label.toLowerCase()} value rather than multiple conflicting candidates.`,
        };
      }
    }

    // Syntax validation for ip_cidr
    if (field.type === 'ip_cidr') {
      const hasIpv4Like = /\d+\.\d+\.\d+\.\d+/.test(trimmed);
      if (hasIpv4Like) {
        const cidrCheck = trimmed.match(/\/(\d+)$/);
        if (cidrCheck && Number(cidrCheck[1]) > 32) {
          return {
            reason: 'invalid_syntax',
            detail: 'Invalid IPv4 CIDR prefix length (must be /0 through /32).',
          };
        }
        const octets = trimmed.match(/\b(\d{1,4})\.(\d{1,4})\.(\d{1,4})\.(\d{1,4})\b/);
        if (octets) {
          const invalidOctet = [octets[1], octets[2], octets[3], octets[4]].some((o) => Number(o) > 255);
          if (invalidOctet) {
            return {
              reason: 'invalid_syntax',
              detail: 'Invalid IPv4 octet value (each octet must be 0-255).',
            };
          }
        }
      }
    }

    // Syntax validation for port_protocol
    if (field.type === 'port_protocol') {
      const portMatch = trimmed.match(/\b(\d{1,6})\b/);
      if (portMatch) {
        const portNum = Number(portMatch[1]);
        if (portNum < 1 || portNum > 65535) {
          return {
            reason: 'invalid_syntax',
            detail: 'Invalid TCP/UDP port number (must be 1-65535).',
          };
        }
      }
    }
  }

  // 6. Keyword-stuffing detection on config_command & short_text
  if (field.type === 'config_command' || field.type === 'short_text') {
    const pipeSegments = trimmed.split('|').length;
    const semiSegments = trimmed.split(';').filter((s) => s.trim().length > 0).length;
    if (pipeSegments >= 4 || (field.type === 'config_command' && semiSegments >= 4) || trimmed.length > 700) {
      return {
        reason: 'keyword_stuffing',
        detail: 'Response appears to stuff multiple unrelated tokens or commands. Provide a focused, technically valid answer.',
      };
    }

    // Count unrelated security buzzwords not present in canonical answers
    let unrelatedBuzzHits = 0;
    for (const bw of STUFFING_BUZZWORDS) {
      if (lower.includes(bw) && !canonicalCorpus.includes(bw)) {
        unrelatedBuzzHits++;
      }
    }
    if (unrelatedBuzzHits >= 5) {
      return {
        reason: 'keyword_stuffing',
        detail: 'Response contains excessive unrelated security keywords instead of a focused technical finding.',
      };
    }
  }

  return null;
}

function matchScalarValue(
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule,
  submittedRaw: string
): boolean {
  const submittedNorm = normalizeFieldByType(field.type, submittedRaw);
  if (!submittedNorm) return false;

  const candidates = [
    ...(typeof rule.canonicalAnswer === 'string'
      ? [rule.canonicalAnswer]
      : rule.canonicalAnswer),
    ...(rule.acceptedAlternatives ?? []),
  ];

  for (const candidate of candidates) {
    const candidateNorm = normalizeFieldByType(field.type, candidate);
    if (submittedNorm === candidateNorm) {
      return true;
    }
    if (field.type === 'port_protocol') {
      const subPort = submittedNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
      const candPort = candidateNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
      if (/^\d+$/.test(submittedRaw.trim()) && subPort === candPort) {
        continue;
      }
    }
  }

  if (Array.isArray(rule.acceptedPatterns)) {
    for (const patternStr of rule.acceptedPatterns) {
      try {
        const re = new RegExp(patternStr, 'i');
        if (re.test(submittedRaw.trim()) || re.test(submittedNorm)) {
          return true;
        }
      } catch {
        // Ignore malformed pattern
      }
    }
  }

  return false;
}

function gradeSingleField(
  challenge: AcademyServerChallengeDefinition,
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule,
  rawAnswer: string | string[] | undefined
): AcademyFieldEvaluation {
  const maxWeight = field.weight;
  const critical = isCriticalInvestigationField(challenge, field, rule);

  if (field.type === 'multi_select') {
    const expectedSet = new Set(
      (Array.isArray(rule.canonicalAnswer)
        ? rule.canonicalAnswer
        : [rule.canonicalAnswer]
      ).map((v) => v.trim().toLowerCase())
    );
    const submittedArr = Array.isArray(rawAnswer)
      ? rawAnswer
      : typeof rawAnswer === 'string' && rawAnswer.trim()
        ? rawAnswer.split(',').map((s) => s.trim())
        : [];
    const submittedSet = new Set(
      submittedArr
        .map((v) => v.replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').trim().toLowerCase())
        .filter(Boolean)
    );

    if (submittedSet.size === 0) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: 0,
        maxWeight,
        scorePercent: 0,
        status: 'missing',
        critical,
        feedback: `No selection provided. ${rule.missedGuidance}`,
      };
    }

    // Reject "select every box" keyword/option stuffing when distractors exist
    const totalOptions = field.options?.length ?? 0;
    if (totalOptions > expectedSet.size && submittedSet.size >= totalOptions) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: 0,
        maxWeight,
        scorePercent: 0,
        status: 'incorrect',
        critical,
        rejectionReason: 'keyword_stuffing',
        feedback: `Selecting every available option includes unsafe or incorrect distractors. ${rule.missedGuidance}`,
      };
    }

    let truePositives = 0;
    let falsePositives = 0;
    for (const item of submittedSet) {
      if (expectedSet.has(item)) {
        truePositives++;
      } else {
        falsePositives++;
      }
    }

    if (truePositives === expectedSet.size && falsePositives === 0) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: maxWeight,
        maxWeight,
        scorePercent: 100,
        status: 'correct',
        critical,
        feedback: rule.correctFeedback ?? `All required findings selected accurately.`,
      };
    }

    const rawRatio = Math.max(
      0,
      (truePositives - falsePositives * 0.5) / Math.max(1, expectedSet.size)
    );
    const scorePercent = Math.round(rawRatio * 100);
    const earnedWeight = Number(((maxWeight * scorePercent) / 100).toFixed(2));
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight,
      maxWeight,
      scorePercent,
      status: scorePercent > 0 ? 'partial' : 'incorrect',
      critical,
      feedback:
        falsePositives > 0 && truePositives > 0
          ? `Partially accurate (${truePositives}/${expectedSet.size} key items identified, but ${falsePositives} distractor selection${falsePositives > 1 ? 's' : ''} included). ${rule.missedGuidance}`
          : truePositives > 0
            ? `Identified ${truePositives}/${expectedSet.size} required items. ${rule.missedGuidance}`
            : `Selected items do not match the evidence. ${rule.missedGuidance}`,
    };
  }

  // Scalar field (strip zero-width / BOM invisible characters pasted from terminals or browsers)
  const submittedStr = (
    Array.isArray(rawAnswer)
      ? rawAnswer.join(', ')
      : typeof rawAnswer === 'string'
        ? rawAnswer
        : ''
  )
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .trim();

  if (!submittedStr) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: 0,
      maxWeight,
      scorePercent: 0,
      status: 'missing',
      critical,
      feedback: `No response submitted. ${rule.missedGuidance}`,
    };
  }

  // Run adversarial, unsafe, negation, contradiction, keyword-stuffing, and syntax guards BEFORE pattern/concept matching
  const rejection = detectAdversarialOrInvalidScalar(field, rule, submittedStr);
  if (rejection) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: 0,
      maxWeight,
      scorePercent: 0,
      status: 'incorrect',
      critical,
      rejectionReason: rejection.reason,
      feedback: `${rejection.detail} ${rule.missedGuidance}`,
    };
  }

  if (matchScalarValue(field, rule, submittedStr)) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: maxWeight,
      maxWeight,
      scorePercent: 100,
      status: 'correct',
      critical,
      feedback: rule.correctFeedback ?? `${field.label} verified against challenge evidence.`,
    };
  }

  // Partial credit logic for port_protocol (right port number, missing/wrong protocol)
  if (field.type === 'port_protocol') {
    const canonicalStr = typeof rule.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
    const canonNorm = normalizePortProtocol(canonicalStr);
    const subNorm = normalizePortProtocol(submittedStr);
    const canonPort = canonNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
    const subPort = subNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
    if (canonPort && subPort === canonPort && !/^(?:tcp|udp)\//.test(subNorm)) {
      const earnedWeight = Number((maxWeight * 0.6).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent: 60,
        status: 'partial',
        critical,
        feedback: `Port number matches, but include the transport protocol (e.g., tcp/<port> or udp/<port>). ${rule.missedGuidance}`,
      };
    }
  }

  // Partial credit logic for ip_cidr (right IP, missing/wrong CIDR prefix or vice versa)
  if (field.type === 'ip_cidr') {
    const canonicalStr = typeof rule.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
    const canonNorm = normalizeIpOrCidr(canonicalStr);
    const subNorm = normalizeIpOrCidr(submittedStr);
    const canonIp = canonNorm.split('/')[0];
    const subIp = subNorm.split('/')[0];
    if (canonIp && subIp === canonIp && canonNorm !== subNorm) {
      const earnedWeight = Number((maxWeight * 0.5).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent: 50,
        status: 'partial',
        critical,
        feedback: `Address partially matches, but verify the exact CIDR prefix length. ${rule.missedGuidance}`,
      };
    }
  }

  // Partial credit logic for device_interface (matching interface without device or matching device)
  if (field.type === 'device_interface') {
    const canonicalStr = typeof rule.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
    const canonNorm = normalizeDeviceInterface(canonicalStr);
    const subNorm = normalizeDeviceInterface(submittedStr);
    const canonIfaceOnly = canonNorm.includes(':') ? canonNorm.split(':')[1] : canonNorm;
    const subIfaceOnly = subNorm.includes(':') ? subNorm.split(':')[1] : subNorm;
    if (canonIfaceOnly && subIfaceOnly === canonIfaceOnly && canonNorm !== subNorm) {
      const earnedWeight = Number((maxWeight * 0.6).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent: 60,
        status: 'partial',
        critical,
        feedback: `Interface identifier matches, but verify the exact device or full interface path. ${rule.missedGuidance}`,
      };
    }
  }

  // Concept-group matching for short_text or config_command fallback
  if (Array.isArray(rule.requiredConceptGroups) && rule.requiredConceptGroups.length > 0) {
    const lowerText = submittedStr.toLowerCase();
    let matchedGroups = 0;
    for (const group of rule.requiredConceptGroups) {
      const hit = group.some((synonym) => lowerText.includes(synonym.toLowerCase()));
      if (hit) matchedGroups++;
    }
    if (matchedGroups === rule.requiredConceptGroups.length) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: maxWeight,
        maxWeight,
        scorePercent: 100,
        status: 'correct',
        critical,
        feedback: rule.correctFeedback ?? `Covered all required technical elements for ${field.label}.`,
      };
    }
    if (matchedGroups > 0) {
      const scorePercent = Math.round((matchedGroups / rule.requiredConceptGroups.length) * 100);
      const earnedWeight = Number(((maxWeight * scorePercent) / 100).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent,
        status: 'partial',
        critical,
        feedback: `Captured ${matchedGroups} of ${rule.requiredConceptGroups.length} key technical concepts. ${rule.missedGuidance}`,
      };
    }
  }

  return {
    fieldId: field.id,
    label: field.label,
    earnedWeight: 0,
    maxWeight,
    scorePercent: 0,
    status: 'incorrect',
    critical,
    feedback: rule.missedGuidance,
  };
}

export function gradeAcademySubmission(
  challenge: AcademyServerChallengeDefinition,
  submittedAnswers: Record<string, string | string[] | undefined>,
  options?: { revealSolution?: boolean }
): AcademySubmitResponse {
  const ruleByFieldId = new Map(challenge.gradingRules.map((r) => [r.fieldId, r]));
  const fieldResults: AcademyFieldEvaluation[] = [];
  const whatYouGotRight: string[] = [];
  const whatYouMissed: string[] = [];
  const recommendedNextSteps: string[] = [];
  const criticalRequirementsFailed: string[] = [];

  let totalMaxWeight = 0;
  let totalEarnedWeight = 0;
  let hasDisqualifyingRejection = false;

  for (const field of challenge.investigationFields) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) {
      throw new Error(`Missing grading rule for field "${field.id}" in ${challenge.challengeId}`);
    }
    const evaluation = gradeSingleField(challenge, field, rule, submittedAnswers[field.id]);
    fieldResults.push(evaluation);
    totalMaxWeight += evaluation.maxWeight;
    totalEarnedWeight += evaluation.earnedWeight;

    if (
      evaluation.rejectionReason === 'unsafe' ||
      evaluation.rejectionReason === 'contradictory' ||
      evaluation.rejectionReason === 'negated' ||
      evaluation.rejectionReason === 'keyword_stuffing'
    ) {
      hasDisqualifyingRejection = true;
      criticalRequirementsFailed.push(
        `${field.label}: rejected (${evaluation.rejectionReason.replace('_', ' ')})`
      );
    } else if (evaluation.critical && evaluation.scorePercent < ACADEMY_PASSING_SCORE_PERCENT) {
      criticalRequirementsFailed.push(
        `${field.label}: critical root-cause or remediation criterion not met (${evaluation.scorePercent}%)`
      );
    }

    if (evaluation.status === 'correct') {
      whatYouGotRight.push(`${field.label}: ${evaluation.feedback}`);
    } else if (evaluation.status === 'partial') {
      whatYouGotRight.push(`${field.label}: Partial credit (${evaluation.scorePercent}%).`);
      whatYouMissed.push(`${field.label}: ${evaluation.feedback}`);
      recommendedNextSteps.push(`Refine "${field.label}" by re-checking the relevant artifacts.`);
    } else {
      whatYouMissed.push(`${field.label}: ${evaluation.feedback}`);
      recommendedNextSteps.push(`Investigate "${field.label}" further using the evidence artifacts.`);
    }
  }

  const rawScorePercent =
    totalMaxWeight > 0 ? Math.min(100, Math.round((totalEarnedWeight / totalMaxWeight) * 100)) : 0;
  const criticalGateFailed = criticalRequirementsFailed.length > 0 || hasDisqualifyingRejection;
  const scorePercent = criticalGateFailed
    ? Math.min(rawScorePercent, ACADEMY_PASSING_SCORE_PERCENT - 1)
    : rawScorePercent;
  const correct = !criticalGateFailed && scorePercent >= ACADEMY_PASSING_SCORE_PERCENT;

  let feedbackSummary: string;
  if (scorePercent === 100 && correct) {
    feedbackSummary =
      'Complete investigation validated. Every technical finding and remediation criterion matched the incident evidence.';
  } else if (correct) {
    feedbackSummary = `Investigation passed (${scorePercent}%). Core root cause and safe remediation are verified; review any partial items below to refine full mastery.`;
  } else if (criticalGateFailed && rawScorePercent >= ACADEMY_PASSING_SCORE_PERCENT) {
    feedbackSummary = `Critical requirement not met (capped at ${scorePercent}%). Passing requires accurately identifying the critical root cause and safe remediation without contradictions or unsafe directives.`;
  } else if (hasDisqualifyingRejection) {
    feedbackSummary = `Submission rejected (${scorePercent}%). Contradictory, negated, keyword-stuffed, or unsafe remediation entries cannot pass—revise the flagged fields and retry without penalty.`;
  } else if (scorePercent >= 50) {
    feedbackSummary = `Partial investigation (${scorePercent}%). You are on the right track on several indicators, but need ${ACADEMY_PASSING_SCORE_PERCENT}%+ and all critical criteria satisfied to pass. Review the missed areas and retry without penalty.`;
  } else {
    feedbackSummary = `Investigation needs further evidence correlation (${scorePercent}%). Re-examine the artifacts and use the free progressive hints if you want guidance.`;
  }

  const shouldIncludeSolution = correct || Boolean(options?.revealSolution);

  return {
    challengeId: challenge.challengeId,
    correct,
    scorePercent,
    passingScorePercent: ACADEMY_PASSING_SCORE_PERCENT,
    ...(criticalGateFailed ? { criticalGateFailed: true, criticalRequirementsFailed } : {}),
    feedbackSummary,
    fieldResults,
    whatYouGotRight,
    whatYouMissed,
    recommendedNextSteps: correct ? [] : recommendedNextSteps.slice(0, 4),
    solutionBreakdown: shouldIncludeSolution ? challenge.solution : null,
    evaluatedAt: new Date().toISOString(),
  };
}
