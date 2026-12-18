import type { NetworkTopologyData } from './scenarioQuality';

export type EvidenceGroundingIssueCode =
  | 'UNGROUNDED_IP_ADDRESS'
  | 'UNGROUNDED_DOMAIN_OR_HOSTNAME'
  | 'UNGROUNDED_CONFIG_SETTING'
  | 'FABRICATED_HISTORICAL_OR_EXTERNAL_SOURCE'
  | 'NONEXISTENT_EVIDENCE_ARTIFACT'
  | 'INVALID_LINE_REFERENCE'
  | 'EVIDENCE_CONTRADICTION'
  | 'HYPOTHETICAL_AS_CONFIRMED_FACT'
  | 'UNSUPPORTED_ROOT_CAUSE'
  | 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE'
  | 'TITLE_OR_BRIEFING_ANSWER_LEAK'
  | 'TRACEABILITY_GAP';

export type EvidenceGroundingSeverity = 'critical' | 'major' | 'minor';

export interface EvidenceGroundingIssue {
  code: EvidenceGroundingIssueCode;
  severity: EvidenceGroundingSeverity;
  section: string;
  evidenceId?: string;
  description: string;
  suggestedFix: string;
}

export interface GroundingArtifact {
  id: string;
  label: string;
  category?: string;
  content: string;
  sourceDevice?: string;
}

export interface GroundingSupportingEvidence {
  artifactId?: string;
  evidenceId?: string;
  artifactLabel: string;
  finding: string;
  supportsConclusion?: string;
  lineRef?: string;
}

export interface GroundingRubricItem {
  category?: string;
  criteria: string;
  evidenceRefs?: string[];
  acceptedAlternatives?: string[];
}

export interface GroundingAcademyRule {
  fieldId: string;
  fieldLabel?: string;
  fieldType?: string;
  canonicalAnswer: string | string[];
  acceptedAlternatives?: string[];
  requiredConceptGroups?: string[][];
}

export interface EvidenceGroundingInput {
  mode: 'dynamic' | 'academy' | 'campaign';
  id?: string;
  title: string;
  domain?: string;
  briefing: string;
  objective: string;
  topology?: NetworkTopologyData | null;
  topologySummary?: string;
  referenceDocs?: string[];
  evidence: GroundingArtifact[];
  hints?: string[];
  // Factual / analytical solution sections
  incidentSummary?: string;
  rootCause?: string;
  explanation?: string;
  expectedAnswer?: string;
  supportingEvidence?: GroundingSupportingEvidence[];
  keyEvidenceSupportingSolution?: string[];
  stepByStepExplanation?: string[];
  // Prescriptive / forward-looking sections (legitimate proposals not required to exist in evidence)
  containmentSteps?: string[];
  remediationSteps?: string[];
  recoverySteps?: string[];
  verificationSteps?: string[];
  defensiveRecommendations?: string[];
  keyTakeaways?: string[];
  // Grading criteria / rules
  evaluationCriteria?: string[];
  rubric?: GroundingRubricItem[];
  academyRules?: GroundingAcademyRule[];
  // Optional extra player-visible UI copy (e.g. Campaign puzzle cards / reference tables)
  extraPlayerVisibleTexts?: string[];
}

export interface EvidenceGroundingReport {
  valid: boolean;
  criticalCount: number;
  majorCount: number;
  minorCount: number;
  issues: EvidenceGroundingIssue[];
}

interface IndexedArtifact {
  id: string;
  idLower: string;
  label: string;
  labelNorm: string;
  content: string;
  contentLower: string;
  lines: string[];
  tokens: Set<string>;
}

interface PlayerVisibleIndex {
  fullText: string;
  fullTextLower: string;
  decodedTextLower: string;
  combinedLower: string;
  ipv4s: Set<string>;
  cidrs: Set<string>;
  domains: Set<string>;
  hostnames: Set<string>;
  ruleNumbers: Set<string>;
  artifacts: IndexedArtifact[];
  artifactsById: Map<string, IndexedArtifact>;
  tokens: Set<string>;
}

// Well-known masks, loopback, unspecified, and broadcast addresses that should not
// trigger false positives when referenced conceptually or in masks.
const IGNORED_GENERIC_IPS = new Set([
  '0.0.0.0',
  '127.0.0.1',
  '255.255.255.255',
  '255.255.255.0',
  '255.255.0.0',
  '255.0.0.0',
  '255.255.255.128',
  '255.255.255.192',
  '255.255.255.224',
  '255.255.255.240',
  '255.255.255.248',
  '255.255.255.252',
  '0.0.0.255',
  '0.0.255.255',
  '0.255.255.255',
  '0.0.0.127',
  '0.0.0.63',
  '0.0.0.31',
  '0.0.0.15',
  '0.0.0.7',
  '0.0.0.3',
  '0.0.0.1',
]);

// File extensions and non-domain dot-tokens to ignore during domain extraction
const NON_DOMAIN_EXTENSIONS = new Set([
  'exe', 'dll', 'js', 'ts', 'tsx', 'jsx', 'py', 'rb', 'go', 'rs', 'java', 'c', 'cpp', 'h',
  'sh', 'bash', 'ps1', 'bat', 'cmd', 'vbs', 'hta', 'msi', 'apk', 'bin', 'elf', 'so', 'dylib',
  'conf', 'cfg', 'ini', 'toml', 'yaml', 'yml', 'json', 'xml', 'csv', 'tsv', 'log', 'txt', 'md',
  'html', 'htm', 'css', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'pdf', 'doc', 'docx', 'xls', 'xlsx',
  'tar', 'gz', 'tgz', 'bz2', 'xz', 'zip', '7z', 'rar', 'iso', 'img', 'pcap', 'pcapng',
  'pem', 'crt', 'cer', 'key', 'csr', 'p12', 'pfx', 'jks', 'pub', 'sig',
  'sql', 'db', 'sqlite', 'bak', 'tmp', 'swp', 'lock', 'locked', 'pid', 'sock', 'service', 'socket',
  'php', 'asp', 'aspx', 'jsp', 'war', 'jar', 'whl', 'rpm', 'deb', 'pkg', 'dmg', 'd',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
]);

// Standard public reference domains that are legitimate educational references
const PUBLIC_STANDARD_DOMAINS = new Set([
  'owasp.org',
  'nist.gov',
  'ietf.org',
  'rfc-editor.org',
  'mitre.org',
  'attack.mitre.org',
  'cwe.mitre.org',
  'cve.mitre.org',
  'nvd.nist.gov',
  'cisecurity.org',
  'kubernetes.io',
  'docs.aws.amazon.com',
  'amazonaws.com',
  's3.amazonaws.com',
  'sts.amazonaws.com',
  'ec2.amazonaws.com',
  'iam.amazonaws.com',
  'github.com',
  'npmjs.org',
  'registry.npmjs.org',
]);

const REAL_DOMAIN_TLDS = new Set([
  'com', 'net', 'org', 'io', 'co', 'gov', 'edu', 'mil', 'uk', 'de', 'fr', 'jp', 'au', 'ca',
  'info', 'biz', 'xyz', 'top', 'ru', 'cn', 'su', 'me', 'app', 'dev', 'cloud', 'ai', 'tech',
  'example', 'internal', 'local', 'corp', 'lan', 'home', 'arpa', 'test', 'invalid', 'intra',
  'localdomain', 'priv', 'private', 'lab', 'site', 'online', 'pro', 'security',
]);

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'were', 'was', 'are', 'is', 'be', 'been',
  'being', 'have', 'has', 'had', 'not', 'but', 'all', 'any', 'can', 'will', 'would', 'should',
  'could', 'may', 'might', 'must', 'into', 'onto', 'over', 'under', 'only', 'also', 'than',
  'then', 'when', 'where', 'while', 'which', 'what', 'who', 'whom', 'whose', 'why', 'how',
  'their', 'there', 'these', 'those', 'such', 'same', 'other', 'each', 'both', 'more', 'most',
  'some', 'many', 'very', 'just', 'still', 'even', 'before', 'after', 'during', 'between',
  'through', 'without', 'within', 'across', 'against', 'about', 'above', 'below', 'because',
  'since', 'until', 'unless', 'instead', 'rather', 'using', 'used', 'shows', 'show', 'showing',
  'observed', 'evidence', 'artifact', 'incident', 'challenge', 'system', 'network', 'security',
  'traffic', 'access', 'policy', 'configuration', 'config', 'service', 'server', 'client',
  'host', 'device', 'user', 'account', 'file', 'data', 'logs', 'log', 'entry', 'entries',
  'line', 'lines', 'rule', 'rules', 'allow', 'allows', 'allowed', 'permit', 'permits',
  'permitted', 'deny', 'denies', 'denied', 'block', 'blocks', 'blocked', 'enable', 'enabled',
  'disable', 'disabled', 'confirm', 'confirms', 'confirmed', 'proves', 'prove', 'indicates',
  'indicate', 'caused', 'cause', 'root', 'primary', 'issue', 'finding', 'conclusion', 'step',
]);

const PRESCRIPTIVE_CLAUSE_RE =
  /^(?:(?:immediately|explicitly|strictly|permanently|safely|urgently|proactively|also|first|then|next|finally)\s+)*(?:recommended|remediation|remediate|containment|contain|recovery|recover|verification|verify|mitigation|mitigate|prevent|prevention|hardening|harden|action|fix|solution|to\s+(?:fix|remediate|mitigate|prevent|contain|harden|resolve|verify|test|secure)|configure|enable|disable|add|insert|remove|delete|replace|set|enforce|apply|deploy|implement|migrate|upgrade|patch|rotate|revoke|invalidate|isolate|quarantine|restrict|limit|block|deny|drop|pin|require|mandate|audit|monitor|alert|forward|use|switch|change|update|move|create|attach|bind|scope|narrow|tighten|place|order|rebuild|reimage|restore|flush|clear|test|confirm|validate|ensure|never|always|avoid|do\s+not|don'?t|purge|retract|prioritize|specify|include|define|explain\s+how\s+to)\b/i;

const PRESCRIPTIVE_MID_RE =
  /\b(?:should\s+(?:be|enable|disable|configure|enforce|use|replace|add|remove|restrict|block|deny|pin|rotate|revoke|set|apply|validate|verify)|must\s+(?:be\s+(?:enabled|disabled|configured|enforced|replaced|removed|restricted|blocked|rotated|revoked|set|applied|validated|verified|pinned|migrated|updated|changed)|enable|disable|configure|enforce|replace|remove|restrict|block|rotate|revoke|pin|validate|verify)|recommend(?:s|ed|ing)?\s+(?:to\s+|that\s+)?|remediat(?:e|ed|ing|ion)\s+(?:by|with|via|to|steps?)|mitigat(?:e|ed|ing|ion)\s+(?:by|with|via)|contain(?:ment)?\s+(?:by|via|with)|harden(?:ing)?\s+(?:by|with|via)|replace\s+[^.;]{1,80}\s+with\b|change\s+[^.;]{1,80}\s+to\b|switch\s+(?:from\s+[^.;]{1,60}\s+)?to\b|migrate\s+(?:from\s+[^.;]{1,60}\s+)?to\b|upgrade\s+(?:from\s+[^.;]{1,60}\s+)?to\b|for\s+example\b|e\.g\.,|such\s+as\b)/i;

const UNCERTAINTY_OR_POTENTIAL_FRAMING_RE =
  /\b(?:could|may|might|potential(?:ly)?|risk(?:s|ing)?\s+of|would\s+(?:allow|enable|expose|permit|lead|result)|enabl(?:es|ing)\s+potential|suspected|likely|possibly|plausible|if\s+exploited|if\s+compromised|without\s+(?:additional|further|supporting)|does\s+not\s+(?:prove|confirm|establish)|cannot\s+(?:be\s+)?(?:confirmed|proven|verified)|insufficient\s+evidence|not\s+(?:yet\s+)?confirmed|precaution(?:ary)?|potential\s+impact|hypothes(?:is|es)|inferred|inference)\b/i;

const IPV4_GLOBAL_RE = /\b(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,2}))?\b/g;
const DOMAIN_GLOBAL_RE =
  /(?<![a-zA-Z0-9/@_-])([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)(?![a-zA-Z0-9_-])/g;

function normalizeLabel(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function isValidIpv4(ip: string): boolean {
  const parts = ip.split('.');
  if (parts.length !== 4) return false;
  return parts.every((p) => {
    if (!/^\d{1,3}$/.test(p)) return false;
    const n = Number(p);
    return Number.isInteger(n) && n >= 0 && n <= 255;
  });
}

function isNetmaskOrWildcard(ip: string): boolean {
  if (IGNORED_GENERIC_IPS.has(ip)) return true;
  if (ip.startsWith('255.') || ip.startsWith('0.0.')) return true;
  return false;
}

function extractIpv4s(text: string): { ips: string[]; cidrs: string[] } {
  const ips: string[] = [];
  const cidrs: string[] = [];
  IPV4_GLOBAL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = IPV4_GLOBAL_RE.exec(text)) !== null) {
    const ip = m[1];
    const prefix = m[2];
    if (!isValidIpv4(ip)) continue;
    ips.push(ip);
    if (prefix !== undefined && Number(prefix) >= 0 && Number(prefix) <= 32) {
      cidrs.push(`${ip}/${prefix}`);
    }
  }
  return { ips, cidrs };
}

function isLikelyDomain(raw: string): boolean {
  const lower = raw.toLowerCase().replace(/\.$/, '');
  if (!lower.includes('.')) return false;
  // Skip pure numbers / version numbers / IPv4s
  if (/^\d+(?:\.\d+)+$/.test(lower)) return false;
  const parts = lower.split('.');
  if (parts.length < 2) return false;
  const tld = parts[parts.length - 1];
  if (NON_DOMAIN_EXTENSIONS.has(tld)) return false;
  if (!REAL_DOMAIN_TLDS.has(tld)) return false;
  // Skip things like e.g. / i.e. / v1.2.org? Require at least 2 chars in second-level label
  const sld = parts[parts.length - 2];
  if (!sld || sld.length < 2) return false;
  // Skip code property chains like aws.s3 or req.io
  if (parts.length === 2 && sld.length <= 2 && tld === 'io') return false;
  return true;
}

function extractDomains(text: string): string[] {
  const found: string[] = [];
  DOMAIN_GLOBAL_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = DOMAIN_GLOBAL_RE.exec(text)) !== null) {
    const candidate = m[1];
    if (isLikelyDomain(candidate)) {
      found.push(candidate.toLowerCase());
    }
  }
  return found;
}

function extractTokens(text: string): Set<string> {
  const out = new Set<string>();
  const matches = text.toLowerCase().match(/[a-z0-9][a-z0-9._:/-]{2,}/g) ?? [];
  for (const tok of matches) {
    const cleaned = tok.replace(/^[.:/-]+|[.:/-]+$/g, '');
    if (cleaned.length >= 3 && !STOPWORDS.has(cleaned)) {
      out.add(cleaned);
    }
  }
  return out;
}

/**
 * Decodes obvious hex and Base64 payloads embedded in player-visible evidence
 * (e.g., DNS tunneling labels or encoded strings) so legitimate decoded findings
 * are recognized as grounded in the player's visible evidence.
 */
function extractDecodedPayloads(text: string): string {
  const decodedParts: string[] = [];

  // 1. Even-length hex strings of 12..96 chars (e.g. hex DNS subdomain labels)
  const hexMatches = text.match(/\b[0-9a-fA-F]{12,96}\b/g) ?? [];
  for (const hex of hexMatches) {
    if (hex.length % 2 !== 0) continue;
    try {
      const buf = Buffer.from(hex, 'hex');
      const str = buf.toString('utf8');
      if (/^[\x20-\x7e]{6,}$/.test(str)) {
        decodedParts.push(str);
      }
    } catch {
      // Ignore invalid hex
    }
  }

  // 2. Base64 tokens of 12..120 chars (standard or URL-safe)
  const b64Matches = text.match(/\b[A-Za-z0-9+/_-]{12,120}={0,2}\b/g) ?? [];
  for (const b64 of b64Matches) {
    if (/^[0-9a-fA-F]+$/.test(b64)) continue; // already checked as hex
    try {
      const norm = b64.replace(/-/g, '+').replace(/_/g, '/');
      const padded = norm.length % 4 === 0 ? norm : norm + '='.repeat(4 - (norm.length % 4));
      const str = Buffer.from(padded, 'base64').toString('utf8');
      if (/^[\x20-\x7e]{6,}$/.test(str) && /[a-zA-Z]{3}/.test(str)) {
        decodedParts.push(str);
      }
    } catch {
      // Ignore invalid base64
    }
  }

  return decodedParts.join(' ');
}

function extractRuleNumbers(text: string): Set<string> {
  const out = new Set<string>();
  // Match explicit rule/seq labels: "rule 10", "rule=10", "seq 15", "sequence 20", "entry 30", "ace 5"
  const labeledRe = /\b(?:rule|seq(?:uence)?|ace|entry|policy[-_ ]?id)\s*[#:=]?\s*(\d{1,5})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = labeledRe.exec(text)) !== null) {
    out.add(m[1]);
  }
  // Match Cisco/Juniper/iptables line-leading sequence numbers: "10 permit tcp ..." or "egress_rule_20:"
  const lineLeadingRe = /^\s*(?:egress_rule_|ingress_rule_|rule_)?(\d{1,5})\s+(?:permit|deny|allow|drop|reject|remark|match|action)/gim;
  while ((m = lineLeadingRe.exec(text)) !== null) {
    out.add(m[1]);
  }
  const namedRuleRe = /\b(?:egress|ingress|acl|fw)_rule_(\d{1,5})\b/gi;
  while ((m = namedRuleRe.exec(text)) !== null) {
    out.add(m[1]);
  }
  return out;
}

function extractStructuredHostnames(text: string): string[] {
  // Matches structured enterprise hostnames containing at least one hyphen and a digit or role suffix
  // e.g., FW-EDGE-01, DB-PROD-09, ci-runner-ext-09, core-sw-02, dc-primary, ws04
  const re =
    /\b([a-zA-Z]{2,12}(?:-[a-zA-Z0-9]{2,12}){1,3}-\d{1,3}|(?:fw|sw|rtr|dc|db|web|app|api|dns|vpn|idp|k8s|ci|bastion|jump|core|edge|dmz|proxy|waf|siem|edr|nas|mail|mta|srv)-[a-zA-Z0-9-]{2,20})\b/gi;
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const h = m[1].toLowerCase();
    // Exclude RFC/CVE/MITRE/ISO/standard identifiers and generic hyphenated English phrases
    if (
      /^(?:cve|cwe|rfc|iso|sha|tls|ssl|aes|rsa|ecdsa|hmac|jwt|http|tcp|udp|icmp|dns|bgp|ospf|ldap|snmp|smtp|ssh|rdp|smb|acl|iam|vpc|s3|ec2|sts|arn|inc|sec|std|utf|base|x509)-/i.test(
        h
      )
    ) {
      continue;
    }
    if (/^[a-z]+-(?:based|only|side|level|wide|safe|hard|free|time|line|match|order|bound|driven|facing|ready|first|last|down|up|out|in|to|of|by)$/i.test(h)) {
      continue;
    }
    out.push(h);
  }
  return out;
}

function buildPlayerVisibleIndex(input: EvidenceGroundingInput): PlayerVisibleIndex {
  const parts: string[] = [
    input.title || '',
    input.briefing || '',
    input.objective || '',
    input.topologySummary || '',
    ...(input.referenceDocs ?? []),
    ...(input.extraPlayerVisibleTexts ?? []),
  ];

  if (input.topology) {
    if (input.topology.summary) parts.push(input.topology.summary);
    for (const node of input.topology.nodes ?? []) {
      parts.push(
        [node.id, node.label, node.ipOrCidr, node.zone, node.role].filter(Boolean).join(' ')
      );
    }
    for (const link of input.topology.links ?? []) {
      parts.push([link.from, link.to, link.label, link.protocol].filter(Boolean).join(' '));
    }
  }

  const artifacts: IndexedArtifact[] = [];
  const artifactsById = new Map<string, IndexedArtifact>();

  for (const ev of input.evidence ?? []) {
    const content = ev.content ?? '';
    const lines = content.split(/\r?\n/);
    const indexed: IndexedArtifact = {
      id: ev.id,
      idLower: ev.id.trim().toLowerCase(),
      label: ev.label,
      labelNorm: normalizeLabel(ev.label),
      content,
      contentLower: content.toLowerCase(),
      lines,
      tokens: extractTokens(`${ev.label} ${ev.sourceDevice ?? ''} ${content}`),
    };
    artifacts.push(indexed);
    artifactsById.set(indexed.idLower, indexed);
    parts.push([ev.id, ev.label, ev.category, ev.sourceDevice, content].filter(Boolean).join('\n'));
  }

  const fullText = parts.join('\n');
  const fullTextLower = fullText.toLowerCase();
  const decodedText = extractDecodedPayloads(fullText);
  const decodedTextLower = decodedText.toLowerCase();
  const combinedLower = decodedTextLower ? `${fullTextLower}\n${decodedTextLower}` : fullTextLower;

  const { ips, cidrs } = extractIpv4s(combinedLower);
  const ipv4s = new Set<string>(ips);
  const cidrSet = new Set<string>(cidrs);
  const domains = new Set<string>(extractDomains(combinedLower));
  const hostnames = new Set<string>(extractStructuredHostnames(combinedLower));
  const ruleNumbers = extractRuleNumbers(combinedLower);
  const tokens = extractTokens(combinedLower);

  return {
    fullText,
    fullTextLower,
    decodedTextLower,
    combinedLower,
    ipv4s,
    cidrs: cidrSet,
    domains,
    hostnames,
    ruleNumbers,
    artifacts,
    artifactsById,
    tokens,
  };
}

function splitSentences(text: string): string[] {
  // Split on sentence boundaries without breaking IPs, decimals, or FQDNs
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z0-9`"'([•-])|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function isPrescriptiveSentence(sentence: string): boolean {
  const trimmed = sentence.trim().replace(/^[-*•\d.)]+\s*/, '');
  if (!trimmed) return false;
  if (PRESCRIPTIVE_CLAUSE_RE.test(trimmed)) return true;
  if (PRESCRIPTIVE_MID_RE.test(trimmed)) return true;
  return false;
}

function hasObservedEvidenceVerb(sentence: string): boolean {
  return /\b(?:shows?|showed|observed|logged|recorded|contains?|configured\s+(?:with|as|to)|is\s+set\s+to|was\s+set\s+to|currently\s+(?:has|uses|runs|allows|permits|denies|enables|disables)|executed|ran|sent|received|connected|forwarded|queried|returned|emitted|originated|matched|permits|allows|denies|exposes|exposed|accepts|accepted|lacks|lacked|missing)\b/i.test(
    sentence
  );
}

function domainGroundedInIndex(domain: string, index: PlayerVisibleIndex): boolean {
  const lower = domain.toLowerCase().replace(/\.$/, '');
  if (PUBLIC_STANDARD_DOMAINS.has(lower)) return true;
  if (index.domains.has(lower)) return true;
  if (index.combinedLower.includes(lower)) return true;
  // Also allow parent domain when a subdomain is explicitly in evidence (e.g., exfil-metrics.example when c1.exfil-metrics.example is in evidence)
  for (const evDom of index.domains) {
    if (evDom.endsWith(`.${lower}`) || lower.endsWith(`.${evDom}`)) {
      return true;
    }
  }
  return false;
}

function matchArtifact(
  index: PlayerVisibleIndex,
  artifactId?: string,
  artifactLabel?: string,
  mode?: EvidenceGroundingInput['mode']
): IndexedArtifact | null {
  if (artifactId) {
    const byId = index.artifactsById.get(artifactId.trim().toLowerCase());
    if (byId) return byId;
  }
  if (artifactLabel) {
    const norm = normalizeLabel(artifactLabel);
    if (!norm) return null;
    for (const art of index.artifacts) {
      if (art.labelNorm === norm) return art;
    }
    for (const art of index.artifacts) {
      if (
        art.labelNorm.length >= 4 &&
        (norm.includes(art.labelNorm) || art.labelNorm.includes(norm))
      ) {
        return art;
      }
    }
    // Strip descriptive parenthetical suffixes like "Workstation-04 (Initial Execution & Lateral Pivot)"
    const strippedLabel = artifactLabel.replace(/\([^)]*\)/g, ' ').trim();
    const labelTokens = Array.from(extractTokens(strippedLabel || artifactLabel));
    if (labelTokens.length > 0) {
      let bestArt: IndexedArtifact | null = null;
      let bestScore = 0;
      for (const art of index.artifacts) {
        const hits = labelTokens.filter(
          (t) => art.labelNorm.includes(t) || art.tokens.has(t) || art.contentLower.includes(t)
        ).length;
        const ratio = hits / labelTokens.length;
        if (hits >= 2 && ratio >= 0.5 && ratio > bestScore) {
          bestScore = ratio;
          bestArt = art;
        } else if (
          labelTokens.length === 1 &&
          hits === 1 &&
          (art.labelNorm.includes(labelTokens[0]) ||
            (mode === 'campaign' && art.contentLower.includes(labelTokens[0])))
        ) {
          bestScore = 1;
          bestArt = art;
        }
      }
      if (bestArt) return bestArt;
    }

    // In Campaign rooms, composite artifacts (e.g., edr-hosts, jwt-sessions) bundle specific host/session cards.
    // Match exact entity identifiers (e.g., "sess-3", "workstation-04", "jumphost-02") before parentheticals.
    if (mode === 'campaign') {
      const entityIds = (strippedLabel.match(/\b[a-z][a-z0-9]*-[a-z0-9-]+\b/gi) ?? []).map((s) =>
        s.toLowerCase()
      );
      if (entityIds.length > 0) {
        for (const art of index.artifacts) {
          if (entityIds.every((id) => art.contentLower.includes(id) || art.labelNorm.includes(id))) {
            return art;
          }
        }
      }
    }
  }
  return null;
}

// ============================================================================
// Historical / External Source Fabrication Patterns
// ============================================================================
const FABRICATED_EXTERNAL_SOURCE_PATTERNS: Array<{ re: RegExp; label: string }> = [
  {
    re: /\bhistorical\s+(?:monitoring|baseline|baselines|logs?|telemetry|metrics|records|scans?|trends?|data)\s+(?:show|shows|showed|confirm|confirms|confirmed|reveal|reveals|revealed|indicate|indicates|indicated|prove|proves|proved|demonstrate|demonstrated)\b/i,
    label: 'undisclosed historical monitoring results',
  },
  {
    re: /\b(?:previous|prior|last\s+(?:month|quarter|year)'?s|earlier|external|third-party|independent)\s+(?:security\s+)?(?:audit|penetration\s+test|pentest|compliance\s+report|vulnerability\s+scan|assessment|SOC\s+report|threat[- ]intel(?:ligence)?\s+report)\s+(?:showed|confirmed|found|revealed|indicated|reported|noted|documented|flagged)\b/i,
    label: 'undisclosed audit or compliance report',
  },
  {
    re: /\b(?:for|over)\s+the\s+(?:past|last|previous)\s+\d+\s+(?:days?|weeks?|months?|years?)\s*,?\s*(?:monitoring|logs?|telemetry|scans?|audits?|records?|baselines?)\s+(?:showed|confirmed|indicated|revealed|recorded|tracked)\b/i,
    label: 'undisclosed multi-period historical telemetry',
  },
  {
    re: /\b(?:historical|prior|previous)\s+(?:SIEM|EDR|NetFlow|SOC|compliance|audit)\s+(?:data|records|findings|reports?|history|baselines?)\s+(?:confirm|confirms|confirmed|prove|proves|proved|show|shows|showed)\b/i,
    label: 'undisclosed historical SIEM/audit findings',
  },
  {
    re: /\b(?:prior|previous|historical|external|third-party)\s+(?:security\s+)?(?:audit|compliance|monitoring|pentest|penetration\s+test|vulnerability\s+scan)\s+(?:findings?|results?|reports?|records?|baselines?)\b/i,
    label: 'undisclosed prior audit or monitoring findings',
  },
];

// ============================================================================
// Invalid Negative Inference Patterns (Log Absence Fallacy)
// ============================================================================
const LOG_ABSENCE_FALLACY_PATTERNS: RegExp[] = [
  /\b(?:absence|lack)\s+of\s+(?:a\s+)?(?:log|logs|log\s+entr(?:y|ies)|alerts?|telemetry|events?)\s+(?:proves?|confirms?|guarantees?|definitively\s+shows?)\s+(?:that\s+)?(?:no|nothing|the\s+attacker\s+never|an?\s+attack\s+never|no\s+compromise|no\s+access)\b/i,
  /\bno\s+(?:log|logs|log\s+entr(?:y|ies)|alerts?)\s+(?:were\s+found|exist|appear),?\s+(?:which\s+)?(?:proves?|confirms?|means?)\s+(?:that\s+)?(?:no\s+attack|the\s+event\s+never|no\s+compromise|nothing)\b/i,
];

// ============================================================================
// Hypothetical Impact Presented as Confirmed Fact Patterns
// ============================================================================
interface ImpactClaimPattern {
  re: RegExp;
  label: string;
  requiredEvidenceRe: RegExp;
}

const CONFIRMED_IMPACT_CLAIM_PATTERNS: ImpactClaimPattern[] = [
  {
    re: /\b(?:attackers?|adversar(?:y|ies)|threat\s+actors?)\s+(?:successfully\s+)?(?:exfiltrated|stole|extracted|downloaded)\s+(?:all\s+|sensitive\s+|production\s+)?(?:customer\s+(?:data|pii|records)|credit\s+cards?|ssns?|social\s+security|payment\s+cards?|medical\s+records|patient\s+records|entire\s+database|full\s+database)\b/i,
    label: 'confirmed bulk sensitive data/PII exfiltration',
    requiredEvidenceRe: /\b(?:pii|ssn|credit\s*card|patient|customer|exfil|ledger|dump|download|copyobject|200\s+ok|bytes|collect)\b/i,
  },
  {
    re: /\b(?:ransomware\s+(?:successfully\s+)?encrypted\s+(?:all\s+servers|the\s+entire\s+network|production\s+backups|all\s+backups)|all\s+backups\s+were\s+(?:encrypted|destroyed|wiped))\b/i,
    label: 'confirmed encryption/destruction of all servers or backups',
    requiredEvidenceRe: /\b(?:encrypted\s+all|backups?\s+(?:encrypted|wiped|destroyed|deleted)|\.locked)\b/i,
  },
  {
    re: /\b(?:confirmed\s+(?:full\s+)?domain\s+(?:takeover|compromise)|attackers?\s+(?:took\s+over|fully\s+compromised)\s+the\s+entire\s+(?:domain|enterprise|cloud\s+account))\b/i,
    label: 'confirmed full domain or account takeover',
    requiredEvidenceRe: /\b(?:ntdsutil|lsass|dcsync|krbtgt|domain\s+admin|cluster-admin|administratoraccess)\b/i,
  },
  {
    re: /\b(?:attackers?\s+(?:deployed|installed|implanted)\s+(?:a\s+)?(?:persistent\s+)?(?:backdoor|rootkit|ransomware|webshell)\s+(?:on|across)\s+(?:production|all\s+hosts|the\s+database))\b/i,
    label: 'confirmed backdoor/rootkit/webshell installation',
    requiredEvidenceRe: /\b(?:backdoor|rootkit|webshell|locker|postinstall|cron|scheduled\s+task|persistence|implant)\b/i,
  },
  {
    re: /\b(?:proves?\s+(?:that\s+)?(?:a\s+)?(?:data\s+breach|full\s+compromise|active\s+exfiltration)\s+occurred)\b/i,
    label: 'confirmed data breach/exfiltration without direct transfer proof',
    requiredEvidenceRe: /\b(?:exfil|copyobject|post\s+http|bytes_sent|dump|stolen|leaked|transfer)\b/i,
  },
];

// ============================================================================
// Contradiction Checking Helpers
// ============================================================================

interface ConfigDirectiveFact {
  key: string;
  keyLower: string;
  value: string;
  valueLower: string;
  artifactId: string;
  lineNum: number;
  rawLine: string;
}

const KNOWN_POLARITY_PAIRS: Array<[string, string]> = [
  ['enabled', 'disabled'],
  ['enable', 'disable'],
  ['on', 'off'],
  ['true', 'false'],
  ['yes', 'no'],
  ['required', 'optional'],
  ['allow', 'deny'],
  ['permit', 'deny'],
  ['accept', 'drop'],
  ['accept', 'reject'],
  ['strict', 'permissive'],
  ['enforce', 'permissive'],
  ['enforcing', 'permissive'],
  ['pass', 'fail'],
  ['valid', 'expired'],
  ['signed', 'unsigned'],
];

function areOppositeValues(a: string, b: string): boolean {
  const al = a.trim().toLowerCase();
  const bl = b.trim().toLowerCase();
  if (!al || !bl || al === bl) return false;
  for (const [x, y] of KNOWN_POLARITY_PAIRS) {
    if ((al === x && bl === y) || (al === y && bl === x)) return true;
  }
  return false;
}

function extractConfigKeyValuesFromArtifacts(index: PlayerVisibleIndex): ConfigDirectiveFact[] {
  const facts: ConfigDirectiveFact[] = [];
  for (const art of index.artifacts) {
    art.lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('//') || trimmed.startsWith('!')) {
        return;
      }
      // Match JSON/YAML/INI/Nginx/OpenSSH style "key: value", "key = value", "key value"
      const kvMatch =
        trimmed.match(/^["']?([a-zA-Z][a-zA-Z0-9_.-]{2,40})["']?\s*[:=]\s*["']?([a-zA-Z0-9_./:-]{1,40})["']?[,;]?\s*(?:#.*)?$/) ??
        trimmed.match(/^(PermitRootLogin|PasswordAuthentication|PubkeyAuthentication|ssl_verify_client|HttpTokens|failurePolicy|privileged|hostNetwork|val-permissive-mode|dnssec-validation|recursion|allow-transfer|alg)\s+([a-zA-Z0-9_./:-]{1,30});?\s*(?:#.*)?$/i);
      if (kvMatch) {
        const key = kvMatch[1];
        const value = kvMatch[2].replace(/[",;]+$/, '');
        if (key && value) {
          facts.push({
            key,
            keyLower: key.toLowerCase(),
            value,
            valueLower: value.toLowerCase(),
            artifactId: art.id,
            lineNum: idx + 1,
            rawLine: trimmed,
          });
        }
      }
    });
  }
  return facts;
}

/**
 * Checks whether a factual sentence contradicts an observed key-value configuration
 * or ACL rule action in player-visible artifacts.
 */
function checkDirectContradictions(
  sentence: string,
  section: string,
  index: PlayerVisibleIndex,
  configFacts: ConfigDirectiveFact[],
  issues: EvidenceGroundingIssue[]
): void {
  if (isPrescriptiveSentence(sentence)) return;
  const lower = sentence.toLowerCase();

  // 1. Check ACL rule action contradiction ("rule 10 denies ..." when artifact line for rule 10 is "permit")
  // Restrict the intervening window so it never crosses clause boundaries or another rule/sequence reference.
  const aclClaimRe =
    /\b(?:rule|seq(?:uence)?)\s*#?\s*(\d{1,5})\b(?:(?![,;.]|\b(?:while|but|whereas|before|after|above|below|rule|rules|seq|sequence)\b).){0,65}\b(permits?|allows?|denies|denied|deny|blocks?|drops?)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = aclClaimRe.exec(sentence)) !== null) {
    const ruleNum = m[1];
    const claimedVerb = m[2].toLowerCase();
    const claimedIsPermit = /^(?:permit|allow)/.test(claimedVerb);
    const claimedIsDeny = /^(?:den|block|drop)/.test(claimedVerb);
    if (!claimedIsPermit && !claimedIsDeny) continue;

    // Look for exact ACL rule line across artifacts
    let sawPermit = false;
    let sawDeny = false;
    let matchedArtId: string | undefined;
    for (const art of index.artifacts) {
      for (const line of art.lines) {
        const lineTrim = line.trim();
        const ruleLineMatch =
          lineTrim.match(new RegExp(`^(?:egress_rule_|ingress_rule_|rule_)?${ruleNum}\\s*[:=]?\\s+(permit|allow|deny|drop|reject)\\b`, 'i')) ??
          lineTrim.match(new RegExp(`\\brule=${ruleNum}\\b[^\\n]*\\baction=(PERMIT|ALLOW|DENY|DROP|REJECT)\\b`, 'i'));
        if (ruleLineMatch) {
          matchedArtId = art.id;
          const act = ruleLineMatch[1].toLowerCase();
          if (act === 'permit' || act === 'allow') sawPermit = true;
          if (act === 'deny' || act === 'drop' || act === 'reject') sawDeny = true;
        }
      }
    }
    // Only flag when artifact is unambiguous (all occurrences for that rule number agree)
    if (sawPermit && !sawDeny && claimedIsDeny && !/\b(?:instead\s+of|should|rather\s+than|fail(?:s|ed)?\s+to|does\s+not|doesn't|shadowed)\b/i.test(sentence)) {
      issues.push({
        code: 'EVIDENCE_CONTRADICTION',
        severity: 'critical',
        section,
        evidenceId: matchedArtId,
        description: `Section "${section}" claims rule ${ruleNum} denies/blocks traffic, but the displayed artifact configures rule ${ruleNum} as PERMIT/ALLOW.`,
        suggestedFix: `Align "${section}" with the actual action configured on rule ${ruleNum} in the displayed artifact.`,
      });
    } else if (sawDeny && !sawPermit && claimedIsPermit && !/\b(?:instead\s+of|should|rather\s+than|shadow(?:s|ed|ing)?|before\s+rule)\b/i.test(sentence)) {
      issues.push({
        code: 'EVIDENCE_CONTRADICTION',
        severity: 'critical',
        section,
        evidenceId: matchedArtId,
        description: `Section "${section}" claims rule ${ruleNum} permits/allows traffic, but the displayed artifact configures rule ${ruleNum} as DENY/DROP.`,
        suggestedFix: `Align "${section}" with the actual action configured on rule ${ruleNum} in the displayed artifact.`,
      });
    }
  }

  // 2. Check explicit key=value or "key is set to value" contradictions against displayed configs
  // Group config facts by keyLower to avoid false positives when multiple artifacts intentionally show different values
  const valuesByKey = new Map<string, Set<string>>();
  const artByKey = new Map<string, string>();
  for (const fact of configFacts) {
    if (!valuesByKey.has(fact.keyLower)) {
      valuesByKey.set(fact.keyLower, new Set());
      artByKey.set(fact.keyLower, fact.artifactId);
    }
    valuesByKey.get(fact.keyLower)!.add(fact.valueLower);
  }

  for (const [keyLower, observedVals] of valuesByKey.entries()) {
    // Only check unambiguous keys (1 observed value across all artifacts) and non-generic keys
    if (observedVals.size !== 1) continue;
    if (keyLower.length < 3 || ['type', 'mode', 'role', 'name', 'status', 'action', 'effect', 'version', 'code', 'state'].includes(keyLower)) {
      continue;
    }
    if (!lower.includes(keyLower)) continue;

    const observedVal = Array.from(observedVals)[0];
    const escapedKey = keyLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // Look for factual assertions about this key's observed value (not "change X to Y" or "should be Y")
    const claimRe = new RegExp(
      `(?<!(?:change|set|switch|update|replace|configure|enforce|require|should\\s+be|must\\s+be)\\s+)\\b${escapedKey}\\b\\s*(?:[:=]|is\\s+(?:currently\\s+)?(?:set\\s+to|configured\\s+(?:as|to))?|was\\s+(?:set\\s+to)?)\\s*["'\`]?([a-zA-Z0-9_./:-]{2,32})["'\`]?`,
      'i'
    );
    const claimMatch = sentence.match(claimRe);
    if (!claimMatch) continue;
    const claimedVal = claimMatch[1].toLowerCase().replace(/[.,;:"'`]+$/, '');
    if (!claimedVal || claimedVal === observedVal) continue;

    // Skip comparative contrast ("instead of X", "rather than X", "not X")
    const matchIdx = claimMatch.index ?? 0;
    const beforeSnippet = sentence.slice(Math.max(0, matchIdx - 45), matchIdx).toLowerCase();
    if (/\b(?:instead\s+of|rather\s+than|not|never|avoid|unlike|vs\.?|versus|to\s+replace|change|set|switch|enforce|require|enable|disable|should)\b/.test(beforeSnippet)) {
      continue;
    }

    // Check direct polarity contradiction OR explicit protocol/alg mismatch (e.g., alg: HS256 vs none, TLSv1.0 vs TLSv1.3)
    const isDirectConflict =
      areOppositeValues(claimedVal, observedVal) ||
      (keyLower === 'alg' && /^(?:rs256|hs256|es256|none|ps256)$/.test(claimedVal) && /^(?:rs256|hs256|es256|none|ps256)$/.test(observedVal)) ||
      (/^tls(?:v)?1\.[0-3]$/.test(claimedVal) && /^tls(?:v)?1\.[0-3]$/.test(observedVal));

    if (isDirectConflict) {
      issues.push({
        code: 'EVIDENCE_CONTRADICTION',
        severity: 'critical',
        section,
        evidenceId: artByKey.get(keyLower),
        description: `Section "${section}" states "${keyLower}" is "${claimedVal}", contradicting the displayed artifact where "${keyLower}" is "${observedVal}".`,
        suggestedFix: `Correct "${section}" so it accurately states "${keyLower}" is observed as "${observedVal}" (and place any proposed change in remediationSteps).`,
      });
    }
  }
}

// ============================================================================
// Line Number Reference Validation
// ============================================================================

function checkLineReferencesInText(
  text: string,
  section: string,
  defaultArtifact: IndexedArtifact | null,
  index: PlayerVisibleIndex,
  issues: EvidenceGroundingIssue[]
): void {
  if (!text || index.artifacts.length === 0) return;

  // Match patterns like "line 14", "lines 10-14", ":L12", "(L15)", "ev-1:L20"
  const lineRefRe =
    /(?:\b(ev-\d+)\s*:\s*L(\d{1,5})\b|\blines?\s+(\d{1,5})(?:\s*[-–—]\s*(\d{1,5}))?\b|\bL(\d{1,5})(?:\s*[-–—]\s*L?(\d{1,5}))?\b)/gi;

  let m: RegExpExecArray | null;
  while ((m = lineRefRe.exec(text)) !== null) {
    let targetArt: IndexedArtifact | null = defaultArtifact;
    let startLine = 0;
    let endLine = 0;

    if (m[1] && m[2]) {
      targetArt = index.artifactsById.get(m[1].toLowerCase()) ?? null;
      startLine = Number(m[2]);
      endLine = startLine;
      if (!targetArt) {
        issues.push({
          code: 'NONEXISTENT_EVIDENCE_ARTIFACT',
          severity: 'critical',
          section,
          evidenceId: m[1],
          description: `Section "${section}" cites unknown evidence artifact "${m[1]}" (${m[0]}).`,
          suggestedFix: `Cite an existing player-visible artifact ID from [${index.artifacts.map((a) => a.id).join(', ')}].`,
        });
        continue;
      }
    } else if (m[3]) {
      startLine = Number(m[3]);
      endLine = m[4] ? Number(m[4]) : startLine;
    } else if (m[5]) {
      // Avoid false positives on OSI layers ("L2", "L3", "L4", "L7") when not preceded by ":" or artifact name
      const matchIdx = m.index ?? 0;
      const prevChar = matchIdx > 0 ? text[matchIdx - 1] : '';
      const numVal = Number(m[5]);
      if (numVal <= 7 && !/[:([]/.test(prevChar)) {
        continue;
      }
      startLine = numVal;
      endLine = m[6] ? Number(m[6]) : startLine;
    }

    if (!startLine || Number.isNaN(startLine)) continue;

    // If no default artifact, try finding a mentioned artifact label/id in the local window before the line citation
    if (!targetArt) {
      const windowBefore = text.slice(Math.max(0, (m.index ?? 0) - 100), m.index ?? 0).toLowerCase();
      for (const art of index.artifacts) {
        if (windowBefore.includes(art.idLower) || (art.label.length >= 4 && windowBefore.includes(art.label.toLowerCase()))) {
          targetArt = art;
          break;
        }
      }
      // If still ambiguous and there is only 1 artifact, use it
      if (!targetArt && index.artifacts.length === 1) {
        targetArt = index.artifacts[0];
      }
    }

    if (!targetArt) continue;

    if (startLine < 1 || endLine < startLine || endLine > targetArt.lines.length) {
      issues.push({
        code: 'INVALID_LINE_REFERENCE',
        severity: 'critical',
        section,
        evidenceId: targetArt.id,
        description: `Section "${section}" references ${endLine > startLine ? `lines ${startLine}-${endLine}` : `line ${startLine}`} of "${targetArt.label}" (${targetArt.id}), which only has ${targetArt.lines.length} line${targetArt.lines.length === 1 ? '' : 's'}.`,
        suggestedFix: `Update the line citation in "${section}" to a valid line number within 1..${targetArt.lines.length} of "${targetArt.label}".`,
      });
      continue;
    }

    // Also verify concrete quoted / IP content claimed to be on that exact line
    const sliceAfter = text.slice((m.index ?? 0) + m[0].length, (m.index ?? 0) + m[0].length + 120);
    const localSentenceEnd = sliceAfter.search(/(?:\.(?:\s|$)|[!?\n])/);
    const immediateClause = localSentenceEnd >= 0 ? sliceAfter.slice(0, localSentenceEnd) : sliceAfter;
    const citedRangeText = targetArt.lines
      .slice(startLine - 1, endLine)
      .join('\n')
      .toLowerCase();

    // If the clause right after "line N" quotes a specific IPv4 or backticked snippet, verify it is on that line
    const quotedBacktick = immediateClause.match(/^\s*(?:shows?|contains?|sets?|has|:|—|-)?\s*[`"]([^`"\n]{4,60})[`"]/i);
    if (quotedBacktick) {
      const quotedNorm = quotedBacktick[1].trim().toLowerCase();
      if (quotedNorm.length >= 4 && !citedRangeText.includes(quotedNorm)) {
        // Double check if the quoted text exists on a DIFFERENT line of the same artifact
        const actualLineIdx = targetArt.lines.findIndex((l) => l.toLowerCase().includes(quotedNorm));
        if (actualLineIdx >= 0) {
          issues.push({
            code: 'INVALID_LINE_REFERENCE',
            severity: 'critical',
            section,
            evidenceId: targetArt.id,
            description: `Section "${section}" cites line ${startLine} of "${targetArt.label}" for "${quotedBacktick[1]}", which actually appears on line ${actualLineIdx + 1}.`,
            suggestedFix: `Correct the line citation in "${section}" from line ${startLine} to line ${actualLineIdx + 1}.`,
          });
        }
      }
    }

    const immediateIps = extractIpv4s(immediateClause).ips.filter((ip) => !isNetmaskOrWildcard(ip));
    if (immediateIps.length === 1 && /^\s*(?:shows?|contains?|logs?|records?|maps?|has|:|—|-)/i.test(immediateClause)) {
      const ip = immediateIps[0];
      if (!citedRangeText.includes(ip)) {
        const actualLineIdx = targetArt.lines.findIndex((l) => l.includes(ip));
        if (actualLineIdx >= 0) {
          issues.push({
            code: 'INVALID_LINE_REFERENCE',
            severity: 'critical',
            section,
            evidenceId: targetArt.id,
            description: `Section "${section}" cites line ${startLine} of "${targetArt.label}" for IP ${ip}, which actually appears on line ${actualLineIdx + 1}.`,
            suggestedFix: `Correct the line citation in "${section}" from line ${startLine} to line ${actualLineIdx + 1}.`,
          });
        }
      }
    }
  }
}

// ============================================================================
// Main Evidence Grounding Validator
// ============================================================================

export function validateEvidenceGrounding(input: EvidenceGroundingInput): EvidenceGroundingReport {
  const issues: EvidenceGroundingIssue[] = [];
  const index = buildPlayerVisibleIndex(input);
  const configFacts = extractConfigKeyValuesFromArtifacts(index);

  const checkFactualText = (
    text: string | undefined,
    section: string,
    defaultArtifact: IndexedArtifact | null = null,
    severityForEntities: EvidenceGroundingSeverity = 'critical'
  ): void => {
    if (!text || !text.trim()) return;

    // Line-number checks apply across the text
    checkLineReferencesInText(text, section, defaultArtifact, index, issues);

    // Inline ev-N artifact ID checks
    const inlineEvRe = /\b(ev-\d+)\b/gi;
    let evMatch: RegExpExecArray | null;
    while ((evMatch = inlineEvRe.exec(text)) !== null) {
      const evId = evMatch[1].toLowerCase();
      if (index.artifacts.length > 0 && !index.artifactsById.has(evId)) {
        issues.push({
          code: 'NONEXISTENT_EVIDENCE_ARTIFACT',
          severity: 'critical',
          section,
          evidenceId: evMatch[1],
          description: `Section "${section}" references nonexistent evidence artifact ID "${evMatch[1]}".`,
          suggestedFix: `Replace "${evMatch[1]}" with a valid artifact label/ID from [${index.artifacts.map((a) => a.id).join(', ')}].`,
        });
      }
    }

    const sentences = splitSentences(text);
    for (const sentence of sentences) {
      const isPrescriptive = isPrescriptiveSentence(sentence);

      // Direct contradiction checks (always skip prescriptive sentences internally)
      checkDirectContradictions(sentence, section, index, configFacts, issues);

      // Historical monitoring / external audit fabrication checks
      for (const pat of FABRICATED_EXTERNAL_SOURCE_PATTERNS) {
        const match = sentence.match(pat.re);
        if (match && !index.combinedLower.includes(match[0].toLowerCase())) {
          issues.push({
            code: 'FABRICATED_HISTORICAL_OR_EXTERNAL_SOURCE',
            severity: 'critical',
            section,
            description: `Section "${section}" cites ${pat.label} ("${match[0]}") that was never provided in player-visible evidence.`,
            suggestedFix: `Remove references to unavailable historical/external sources from "${section}" and base conclusions strictly on provided artifacts.`,
          });
        }
      }

      // Log-absence fallacy checks
      for (const re of LOG_ABSENCE_FALLACY_PATTERNS) {
        if (re.test(sentence)) {
          issues.push({
            code: 'UNSUPPORTED_ROOT_CAUSE',
            severity: 'critical',
            section,
            description: `Section "${section}" treats the absence of a log entry as definitive proof an event never occurred.`,
            suggestedFix: `Qualify the statement to note that no matching event was observed in the provided logs without claiming definitive proof of non-occurrence.`,
          });
        }
      }

      // Skip entity-existence & confirmed-impact checks on clearly prescriptive remediation sentences
      if (isPrescriptive) continue;

      // 1. Ungrounded IPv4 addresses in factual sentences
      const { ips } = extractIpv4s(sentence);
      for (const ip of ips) {
        if (isNetmaskOrWildcard(ip)) continue;
        if (index.ipv4s.has(ip) || index.combinedLower.includes(ip)) continue;
        issues.push({
          code: 'UNGROUNDED_IP_ADDRESS',
          severity: severityForEntities,
          section,
          description: `Section "${section}" references IP address "${ip}", which does not appear in any player-visible evidence, briefing, objective, or topology.`,
          suggestedFix: `Remove undisclosed IP "${ip}" from "${section}" or ensure it is genuinely present in player-visible artifacts.`,
        });
      }

      // 2. Ungrounded FQDNs / Domains in factual sentences
      const domains = extractDomains(sentence);
      for (const dom of domains) {
        if (domainGroundedInIndex(dom, index)) continue;
        issues.push({
          code: 'UNGROUNDED_DOMAIN_OR_HOSTNAME',
          severity: severityForEntities,
          section,
          description: `Section "${section}" references domain "${dom}", which does not appear in any player-visible evidence, briefing, or topology.`,
          suggestedFix: `Remove undisclosed domain "${dom}" from "${section}" or add it consistently to the player-visible evidence.`,
        });
      }

      // 3. Ungrounded structured device hostnames in factual sentences (only when evidence exists)
      if (index.artifacts.length > 0 && section !== 'expectedAnswer') {
        const hostnames = extractStructuredHostnames(sentence);
        for (const host of hostnames) {
          if (index.hostnames.has(host) || index.combinedLower.includes(host)) continue;
          // Avoid flagging generic hyphenated terms unless they clearly end with a host number (e.g. fw-edge-99)
          if (!/-\d{1,3}$/.test(host)) continue;
          issues.push({
            code: 'UNGROUNDED_DOMAIN_OR_HOSTNAME',
            severity: severityForEntities,
            section,
            description: `Section "${section}" references device hostname "${host}", which does not appear in any player-visible artifact or topology.`,
            suggestedFix: `Use only actual device hostnames displayed in the scenario evidence and topology.`,
          });
        }
      }

      // 4. Ungrounded existing config settings / rule numbers claimed as observed
      if (hasObservedEvidenceVerb(sentence)) {
        // 4a. Check explicitly cited rule/sequence numbers when artifacts contain firewall/ACL rules
        if (index.ruleNumbers.size > 0) {
          const ruleRe = /\b(?:rule|seq(?:uence)?|ace|entry)\s*#?\s*(\d{1,5})\b/gi;
          let rm: RegExpExecArray | null;
          while ((rm = ruleRe.exec(sentence)) !== null) {
            const num = rm[1];
            if (!index.ruleNumbers.has(num) && !index.combinedLower.includes(num)) {
              issues.push({
                code: 'UNGROUNDED_CONFIG_SETTING',
                severity: 'critical',
                section,
                description: `Section "${section}" cites rule/sequence ${num}, which does not exist in any player-visible firewall/ACL artifact.`,
                suggestedFix: `Cite only rule/sequence numbers present in the displayed policy artifacts.`,
              });
            }
          }
        }

        // 4b. Check explicitly claimed existing config settings in backticks or quotes after factual config verbs
        const claimedSettingRe =
          /\b(?:configured\s+with|contains\s+(?:the\s+)?(?:directive|setting|line|option|parameter|rule)|has\s+(?:the\s+)?(?:directive|setting|option|parameter)|shows?\s+(?:the\s+)?(?:directive|setting|line|option)|currently\s+(?:sets?|enables?|specifies?))\s+[`"']([^`"'\n]{4,64})[`"']/gi;
        let sm: RegExpExecArray | null;
        while ((sm = claimedSettingRe.exec(sentence)) !== null) {
          const setting = sm[1].trim();
          const settingLower = setting.toLowerCase();
          if (settingLower.length < 4) continue;
          if (index.combinedLower.includes(settingLower)) continue;
          // Also check normalized token containment (allows minor spacing differences)
          const settingTokens = Array.from(extractTokens(settingLower));
          const allTokensPresent =
            settingTokens.length > 0 &&
            settingTokens.every((t) => index.combinedLower.includes(t));
          if (!allTokensPresent) {
            issues.push({
              code: 'UNGROUNDED_CONFIG_SETTING',
              severity: 'critical',
              section,
              description: `Section "${section}" claims existing configuration setting "${setting}", which does not appear in any player-visible artifact.`,
              suggestedFix: `Verify "${setting}" exists verbatim in the displayed configuration artifact, or move proposed settings into remediationSteps.`,
            });
          }
        }
      }

      // 5. Hypothetical impact presented as confirmed fact
      if (
        (section === 'incidentSummary' ||
          section === 'rootCause' ||
          section.startsWith('supportingEvidence')) &&
        !UNCERTAINTY_OR_POTENTIAL_FRAMING_RE.test(sentence)
      ) {
        for (const impactPat of CONFIRMED_IMPACT_CLAIM_PATTERNS) {
          if (
            impactPat.re.test(sentence) &&
            !impactPat.requiredEvidenceRe.test(index.combinedLower)
          ) {
            issues.push({
              code: 'HYPOTHETICAL_AS_CONFIRMED_FACT',
              severity: 'major',
              section,
              description: `Section "${section}" states ${impactPat.label} as a confirmed fact without supporting evidence in player-visible artifacts.`,
              suggestedFix: `Reframe unverified downstream impact as "Potential Impact" using conditional phrasing (e.g., "could allow...", "without additional telemetry...").`,
            });
          }
        }
      }
    }
  };

  // --- Check Factual Solution Sections ---
  checkFactualText(input.incidentSummary, 'incidentSummary', null, 'critical');
  checkFactualText(input.rootCause, 'rootCause', null, 'critical');
  checkFactualText(input.explanation, 'explanation', null, 'major');
  checkFactualText(input.expectedAnswer, 'expectedAnswer', null, 'critical');

  if (Array.isArray(input.stepByStepExplanation)) {
    input.stepByStepExplanation.forEach((step, idx) => {
      checkFactualText(step, `stepByStepExplanation[${idx}]`, null, 'major');
    });
  }

  // --- Check Supporting Evidence Traceability & Artifact Existence ---
  if (Array.isArray(input.supportingEvidence) && input.evidence.length > 0) {
    input.supportingEvidence.forEach((item, idx) => {
      const section = `supportingEvidence[${idx}]`;
      const refId = item.evidenceId || item.artifactId;
      let matchedArt: IndexedArtifact | null = null;

      if (refId) {
        matchedArt = index.artifactsById.get(refId.trim().toLowerCase()) ?? null;
        if (!matchedArt) {
          issues.push({
            code: 'NONEXISTENT_EVIDENCE_ARTIFACT',
            severity: 'critical',
            section,
            evidenceId: refId,
            description: `${section} references nonexistent evidenceId "${refId}" (label: "${item.artifactLabel}").`,
            suggestedFix: `Point ${section} to a valid player-visible artifact ID from [${index.artifacts.map((a) => a.id).join(', ')}].`,
          });
        }
      }

      if (!matchedArt) {
        matchedArt = matchArtifact(index, refId, item.artifactLabel, input.mode);
      }

      if (!matchedArt && item.artifactLabel.trim()) {
        issues.push({
          code: 'NONEXISTENT_EVIDENCE_ARTIFACT',
          severity: 'critical',
          section,
          description: `${section} cites artifact label "${item.artifactLabel}", which does not match any player-visible evidence artifact.`,
          suggestedFix: `Use the exact label of a player-visible evidence artifact: ${index.artifacts.map((a) => `"${a.label}"`).join(', ')}.`,
        });
      }

      // Check finding & conclusion text (anchored to matchedArt for line validation!)
      const combinedFinding = item.lineRef ? `${item.lineRef}: ${item.finding}` : item.finding;
      checkFactualText(combinedFinding, `${section}.finding`, matchedArt, 'critical');
      if (item.supportsConclusion) {
        checkFactualText(
          item.supportsConclusion,
          `${section}.supportsConclusion`,
          matchedArt,
          'major'
        );
      }

      // Verify finding actually grounds in the cited artifact's content (traceability check)
      if (matchedArt && item.finding.trim().length >= 16) {
        const findingTokens = Array.from(extractTokens(item.finding));
        const matchedCount = findingTokens.filter(
          (t) =>
            matchedArt!.tokens.has(t) ||
            matchedArt!.contentLower.includes(t) ||
            index.decodedTextLower.includes(t)
        ).length;
        if (findingTokens.length >= 4 && matchedCount === 0) {
          issues.push({
            code: 'TRACEABILITY_GAP',
            severity: 'major',
            section,
            evidenceId: matchedArt.id,
            description: `${section} cites "${matchedArt.label}" (${matchedArt.id}), but its stated finding shares no concrete tokens with that artifact's content.`,
            suggestedFix: `Ensure ${section}.finding accurately quotes or references concrete details from "${matchedArt.label}".`,
          });
        }
      }
    });
  }

  // --- Check Root Cause Evidence Grounding ---
  if (input.rootCause && input.rootCause.trim().length >= 20 && index.artifacts.length > 0) {
    const rcTokens = Array.from(extractTokens(input.rootCause));
    if (rcTokens.length >= 4) {
      const overlapCount = rcTokens.filter((t) => index.tokens.has(t)).length;
      const overlapRatio = overlapCount / rcTokens.length;
      if (overlapCount < 2 && overlapRatio < 0.15) {
        issues.push({
          code: 'UNSUPPORTED_ROOT_CAUSE',
          severity: 'critical',
          section: 'rootCause',
          description: `Root cause shares virtually no concrete technical entities or mechanisms (${overlapCount}/${rcTokens.length} tokens) with the player-visible evidence, briefing, or topology.`,
          suggestedFix: `Rewrite rootCause so it directly explains the failure mechanism evidenced by the displayed artifacts.`,
        });
      }
    }
  }

  // --- Check Grading Rubric & Evaluation Criteria Grounding ---
  const checkRubricCriteriaText = (criteriaText: string, section: string): void => {
    if (!criteriaText || !criteriaText.trim()) return;
    // Skip clearly prescriptive remediation criteria (they legitimately name target configs/commands)
    const sentences = splitSentences(criteriaText);
    for (const sentence of sentences) {
      if (isPrescriptiveSentence(sentence)) continue;
      // Check ungrounded IPs required in grading criteria
      const { ips } = extractIpv4s(sentence);
      for (const ip of ips) {
        if (isNetmaskOrWildcard(ip)) continue;
        if (index.ipv4s.has(ip) || index.combinedLower.includes(ip)) continue;
        issues.push({
          code: 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE',
          severity: 'critical',
          section,
          description: `Grading criterion in "${section}" requires IP "${ip}", which is not present in player-visible evidence.`,
          suggestedFix: `Update "${section}" so it only requires indicators visible in the scenario evidence, or add "${ip}" consistently to the artifacts.`,
        });
      }
      // Check ungrounded domains required in grading criteria
      const doms = extractDomains(sentence);
      for (const dom of doms) {
        if (domainGroundedInIndex(dom, index)) continue;
        issues.push({
          code: 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE',
          severity: 'critical',
          section,
          description: `Grading criterion in "${section}" requires domain "${dom}", which is not present in player-visible evidence.`,
          suggestedFix: `Update "${section}" so it only requires domains observable in player-visible evidence.`,
        });
      }
      // Check fabricated historical/external requirements in grading criteria
      for (const pat of FABRICATED_EXTERNAL_SOURCE_PATTERNS) {
        const match = sentence.match(pat.re);
        if (match && !index.combinedLower.includes(match[0].toLowerCase())) {
          issues.push({
            code: 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE',
            severity: 'critical',
            section,
            description: `Grading criterion in "${section}" requires ${pat.label} that is unavailable to the player.`,
            suggestedFix: `Remove unavailable historical/external requirements from "${section}".`,
          });
        }
      }
    }
  };

  if (Array.isArray(input.evaluationCriteria)) {
    input.evaluationCriteria.forEach((c, idx) =>
      checkRubricCriteriaText(c, `evaluationCriteria[${idx}]`)
    );
  }

  if (Array.isArray(input.rubric)) {
    input.rubric.forEach((r, idx) => {
      const section = `rubric[${idx}] (${r.category || 'category'})`;
      checkRubricCriteriaText(r.criteria, section);
      if (Array.isArray(r.evidenceRefs) && index.artifacts.length > 0) {
        for (const ref of r.evidenceRefs) {
          if (!index.artifactsById.has(ref.trim().toLowerCase())) {
            issues.push({
              code: 'NONEXISTENT_EVIDENCE_ARTIFACT',
              severity: 'critical',
              section,
              evidenceId: ref,
              description: `${section} references unknown evidenceRef "${ref}".`,
              suggestedFix: `Replace "${ref}" with a valid evidence ID from [${index.artifacts.map((a) => a.id).join(', ')}].`,
            });
          }
        }
      }
    });
  }

  // --- Check Academy Field Grading Rules Grounding ---
  if (Array.isArray(input.academyRules) && index.artifacts.length > 0) {
    for (const rule of input.academyRules) {
      const fieldType = rule.fieldType ?? 'short_text';
      const fieldLabel = rule.fieldLabel || rule.fieldId;
      const section = `academyRule[${rule.fieldId}]`;
      // Prescriptive remediation / config_command fields legitimately expect proposed fixes not already in broken config
      const isRemediationField =
        fieldType === 'config_command' ||
        /(?:remediat|fix|mitigat|harden|contain|safeguard|action|command|policy_fix|next_step|prevent)/i.test(
          `${rule.fieldId} ${fieldLabel}`
        );

      const canonicalList = Array.isArray(rule.canonicalAnswer)
        ? rule.canonicalAnswer
        : [rule.canonicalAnswer];

      if (fieldType === 'evidence_ref') {
        for (const ans of canonicalList) {
          const cleanId = ans.trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/:l?\d+$/i, '');
          if (!index.artifactsById.has(cleanId)) {
            issues.push({
              code: 'NONEXISTENT_EVIDENCE_ARTIFACT',
              severity: 'critical',
              section,
              evidenceId: ans,
              description: `Academy grading rule "${rule.fieldId}" expects nonexistent evidence_ref "${ans}".`,
              suggestedFix: `Set canonicalAnswer for "${rule.fieldId}" to an existing artifact ID.`,
            });
          }
        }
        continue;
      }

      if (isRemediationField) continue;

      if (fieldType === 'ip_cidr') {
        for (const ans of canonicalList) {
          const { ips } = extractIpv4s(ans);
          for (const ip of ips) {
            if (isNetmaskOrWildcard(ip)) continue;
            if (!index.ipv4s.has(ip) && !index.combinedLower.includes(ip)) {
              issues.push({
                code: 'RUBRIC_REQUIRES_UNAVAILABLE_EVIDENCE',
                severity: 'critical',
                section,
                description: `Academy grading rule "${rule.fieldId}" expects IP "${ip}", which is absent from player-visible evidence.`,
                suggestedFix: `Ensure "${ip}" appears in the challenge's player-visible artifacts or correct the canonicalAnswer.`,
              });
            }
          }
        }
      }
    }
  }

  // --- Check Title Answer Leakage (for Dynamic Challenges) ---
  if (input.mode === 'dynamic' && input.title && input.objective) {
    const titleIps = extractIpv4s(input.title).ips.filter((ip) => !isNetmaskOrWildcard(ip));
    if (titleIps.length > 0 && /\b(?:identify|determine|find|locate|pinpoint)\b/i.test(input.objective)) {
      const expectedIps = new Set(extractIpv4s(input.expectedAnswer ?? '').ips);
      for (const tip of titleIps) {
        if (expectedIps.has(tip)) {
          issues.push({
            code: 'TITLE_OR_BRIEFING_ANSWER_LEAK',
            severity: 'major',
            section: 'title',
            description: `Challenge title discloses target IP "${tip}" that the player is asked to identify.`,
            suggestedFix: `Use a symptom-focused incident title without disclosing specific answer IPs.`,
          });
        }
      }
    }
    if (/\b(?:fix:|remediation:|root cause:|answer:)\b/i.test(input.title)) {
      issues.push({
        code: 'TITLE_OR_BRIEFING_ANSWER_LEAK',
        severity: 'major',
        section: 'title',
        description: `Challenge title explicitly leaks the root cause or remediation.`,
        suggestedFix: `Rewrite the title as a realistic operational alert or incident symptom.`,
      });
    }
  }

  // Deduplicate identical issues
  const seen = new Set<string>();
  const deduped: EvidenceGroundingIssue[] = [];
  for (const issue of issues) {
    const key = `${issue.code}:${issue.section}:${issue.description.toLowerCase().slice(0, 120)}`;
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(issue);
    }
  }

  const criticalCount = deduped.filter((i) => i.severity === 'critical').length;
  const majorCount = deduped.filter((i) => i.severity === 'major').length;
  const minorCount = deduped.filter((i) => i.severity === 'minor').length;

  return {
    valid: criticalCount === 0 && majorCount === 0,
    criticalCount,
    majorCount,
    minorCount,
    issues: deduped,
  };
}

/**
 * Helper to detect when a player accurately flags insufficient evidence or refuses
 * to make an unsupported assumption, so graders can reward appropriate epistemic rigor.
 */
export function detectsInsufficientEvidenceQualification(text: string): boolean {
  if (!text || !text.trim()) return false;
  return /\b(?:insufficient\s+evidence|evidence\s+(?:alone\s+)?does\s+not\s+(?:prove|confirm|establish|show)|cannot\s+(?:be\s+)?(?:confirmed|proven|determined|established)\s+from\s+(?:the\s+)?(?:provided|available)\s+(?:evidence|logs?|artifacts?|telemetry)|additional\s+(?:logs?|telemetry|evidence|investigation)\s+(?:is|are|would\s+be)\s+(?:needed|required)|not\s+enough\s+(?:evidence|information|telemetry)|inconclusive\s+without|cannot\s+rule\s+out|without\s+(?:further|additional)\s+(?:logs?|telemetry|evidence))\b/i.test(
    text
  );
}
