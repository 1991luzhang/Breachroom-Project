/**
 * Shared deterministic scenario fingerprinting & substantial-duplicate detection engine.
 *
 * Works identically in browser (client encounter history sync) and Node.js (validated pool
 * filtering, Gemini Stage 1/2 uniqueness gating, and persistent server encounter ledgers).
 */

export type FingerprintDifficulty = 'Easy' | 'Medium' | 'Hard' | 'Expert';

export interface FingerprintEvidenceLike {
  id?: string;
  label?: string;
  category?: string;
  content: string;
  formatHint?: string;
  sourceDevice?: string;
}

export interface ScenarioFingerprintInput {
  id?: string | null;
  difficulty: FingerprintDifficulty;
  domain: string;
  title: string;
  briefing?: string | null;
  objective: string;
  evidence?: FingerprintEvidenceLike[] | null;
  rootCause?: string | null;
  expectedAnswer?: string | null;
  explanation?: string | null;
  evaluationCriteria?: string[] | null;
  remediationSteps?: string[] | null;
  containmentSteps?: string[] | null;
  defensiveRecommendations?: string[] | null;
  seenAt?: string;
}

export interface CanonicalBlueprintFingerprintInput {
  incidentId?: string;
  difficulty: FingerprintDifficulty;
  domain: string;
  title: string;
  learningObjective: string;
  rootCauseSummary: string;
  rootCauseCategory?: string;
  mechanismSteps?: string[];
  canonicalAnswerSummary: string;
  requiredFindings?: string[];
  evidenceFacts?: string[];
  remediationActions?: string[];
}

/**
 * Compact, JSON/Firestore-safe persistent encounter signature (~500-700 bytes).
 * Contains zero raw solution spoilers (only normalized technical tokens and 64-bit hex digests).
 */
export interface EncounterScenarioSignature {
  /** Stable scenario identifier (challengeId, pool id, or deterministic hash key). */
  id: string;
  /** Normalized title without volatile tokens or punctuation. */
  titleKey: string;
  /** Security topic/domain. */
  domain: string;
  /** Difficulty tier when encountered. */
  difficulty: FingerprintDifficulty;
  /** Deterministic 64-bit hex digest of normalized domain + objective + evidence structure. */
  publicHash: string;
  /** Deterministic 64-bit hex digest of normalized domain + root cause + canonical solution ("" if public-only). */
  canonicalHash: string;
  /** Space-separated sorted distinctive tokens from objective & investigation questions. */
  objSig: string;
  /** Space-separated sorted distinctive tokens from normalized configurations & evidence artifacts. */
  evSig: string;
  /** Space-separated sorted distinctive tokens from normalized root cause & canonical solution ("" if public-only). */
  solSig: string;
  /** Concise 1-line summary (<= 220 chars) used to steer Gemini away from repeating prior scenarios. */
  summary: string;
  /** ISO-8601 timestamp when first encountered. */
  seenAt: string;
}

export interface DuplicateComparisonResult {
  duplicate: boolean;
  reason?:
    | 'same_id'
    | 'same_title'
    | 'same_public_hash'
    | 'same_canonical_hash'
    | 'substantial_content_overlap'
    | 'substantial_mechanism_overlap'
    | 'substantial_public_overlap';
  similarityScore: number;
  objectiveSimilarity: number;
  evidenceSimilarity: number;
  solutionSimilarity: number;
}

export const MAX_ENCOUNTER_HISTORY_ENTRIES = 300;

/**
 * Words that appear across virtually all cybersecurity investigations or generic prose
 * and therefore should not drive mechanism/evidence similarity scores.
 */
const GENERIC_SCENARIO_STOPWORDS = new Set<string>([
  'a', 'about', 'above', 'across', 'action', 'actions', 'active', 'activity', 'actor', 'add',
  'added', 'adding', 'additional', 'address', 'addresses', 'admin', 'administrative', 'administrator',
  'affected', 'after', 'against', 'alert', 'alerts', 'all', 'allow', 'allowed', 'allowing', 'allows',
  'also', 'although', 'always', 'among', 'an', 'analysis', 'analyst', 'analysts', 'analyze', 'and',
  'any', 'appear', 'appears', 'appliance', 'application', 'applications', 'applied', 'apply',
  'appropriate', 'architecture', 'are', 'area', 'around', 'artifact', 'artifacts', 'as', 'assess',
  'associated', 'at', 'attack', 'attacker', 'attempt', 'attempted', 'attempts', 'audit', 'authored',
  'available', 'avoid', 'back', 'based', 'be', 'because', 'been', 'before', 'behavior', 'being',
  'below', 'best', 'between', 'block', 'blocked', 'blocking', 'both', 'breach', 'briefing', 'build',
  'business', 'but', 'by', 'call', 'can', 'cannot', 'capture', 'captured', 'case', 'cause', 'caused',
  'causes', 'causing', 'center', 'change', 'changed', 'changes', 'check', 'checks', 'clear', 'client',
  'clients', 'cloud', 'cluster', 'code', 'collect', 'collected', 'command', 'commands', 'common',
  'communication', 'company', 'compare', 'complete', 'completed', 'component', 'components',
  'compromise', 'compromised', 'concept', 'concepts', 'conclusion', 'condition', 'config', 'configs',
  'configuration', 'configurations', 'configure', 'configured', 'confirm', 'confirmed', 'connect',
  'connected', 'connection', 'connections', 'connectivity', 'console', 'contain', 'containment',
  'content', 'context', 'continue', 'continued', 'control', 'controls', 'core', 'corp', 'corporate',
  'correct', 'correctly', 'correlate', 'correlation', 'could', 'create', 'created', 'critical',
  'current', 'currently', 'customer', 'customers', 'cyber', 'cybersecurity', 'data', 'datacenter',
  'date', 'day', 'days', 'default', 'defect', 'defense', 'defensive', 'define', 'defined', 'deploy',
  'deployed', 'deployment', 'describe', 'design', 'detail', 'details', 'detect', 'detected',
  'detection', 'determine', 'device', 'devices', 'did', 'different', 'direct', 'directly', 'disable',
  'disabled', 'discover', 'discovered', 'do', 'document', 'does', 'domain', 'domains', 'done', 'down',
  'due', 'during', 'each', 'east', 'edge', 'effect', 'effective', 'either', 'enable', 'enabled',
  'endpoint', 'endpoints', 'enforce', 'enforced', 'enforcement', 'engineer', 'engineering', 'ensure',
  'enterprise', 'entries', 'entry', 'environment', 'error', 'errors', 'establish', 'established',
  'evaluate', 'event', 'events', 'every', 'evidence', 'exact', 'examine', 'example', 'excerpt',
  'execute', 'executed', 'execution', 'existing', 'expected', 'explain', 'exposed', 'exposure',
  'external', 'extract', 'extracted', 'fail', 'failed', 'failing', 'failure', 'false', 'field',
  'fields', 'file', 'files', 'filter', 'filtered', 'filtering', 'final', 'find', 'finding', 'findings',
  'first', 'fix', 'flow', 'flows', 'focus', 'follow', 'following', 'for', 'found', 'four', 'frame',
  'from', 'full', 'further', 'future', 'gateway', 'general', 'generate', 'generated', 'get', 'given',
  'global', 'good', 'group', 'groups', 'had', 'has', 'have', 'having', 'header', 'high', 'host',
  'hostname', 'hosts', 'hour', 'hours', 'how', 'however', 'id', 'identified', 'identifier', 'identify',
  'if', 'impact', 'impacted', 'implement', 'implemented', 'important', 'in', 'inbound', 'incident',
  'include', 'included', 'includes', 'including', 'incorrect', 'indicate', 'indicated', 'indicates',
  'indicator', 'indicators', 'info', 'information', 'infrastructure', 'initial', 'input', 'inspect',
  'inspection', 'instance', 'instances', 'instead', 'interface', 'interfaces', 'internal', 'internet',
  'into', 'intrusion', 'invalid', 'investigate', 'investigation', 'involve', 'involved', 'ip', 'ips',
  'is', 'isolate', 'issue', 'issued', 'issues', 'it', 'item', 'items', 'its', 'just', 'keep', 'key',
  'keys', 'known', 'label', 'lan', 'large', 'last', 'lateral', 'layer', 'lead', 'leading', 'least',
  'left', 'legitimate', 'level', 'like', 'limit', 'limited', 'line', 'lines', 'link', 'links', 'list',
  'listed', 'live', 'load', 'local', 'locate', 'located', 'location', 'log', 'logged', 'logging',
  'logs', 'long', 'look', 'low', 'made', 'main', 'maintain', 'major', 'make', 'malicious', 'manage',
  'managed', 'management', 'manual', 'many', 'map', 'match', 'matched', 'matches', 'matching', 'may',
  'mechanism', 'medium', 'message', 'messages', 'metadata', 'method', 'metric', 'metrics', 'might',
  'minute', 'minutes', 'misconfiguration', 'misconfigured', 'missing', 'mitigate', 'mitigation',
  'mode', 'model', 'modified', 'modify', 'module', 'monitor', 'monitoring', 'more', 'most', 'move',
  'multiple', 'must', 'name', 'named', 'names', 'near', 'necessary', 'need', 'needed', 'needs',
  'network', 'networking', 'networks', 'never', 'new', 'next', 'no', 'node', 'nodes', 'normal',
  'north', 'not', 'note', 'notes', 'notice', 'now', 'number', 'object', 'objective', 'objectives',
  'observe', 'observed', 'occur', 'occurred', 'occurring', 'of', 'off', 'office', 'often', 'old', 'on',
  'once', 'one', 'only', 'open', 'operate', 'operating', 'operation', 'operational', 'operations',
  'operator', 'operators', 'option', 'options', 'or', 'order', 'organization', 'original', 'other',
  'others', 'our', 'out', 'outbound', 'outage', 'output', 'over', 'overall', 'owner', 'packet',
  'packets', 'page', 'parameter', 'parameters', 'part', 'particular', 'partner', 'pass', 'passed',
  'path', 'paths', 'pattern', 'patterns', 'payload', 'peer', 'peers', 'perform', 'performed', 'period',
  'perimeter', 'permission', 'permissions', 'permit', 'permitted', 'persistent', 'phase', 'place',
  'plan', 'platform', 'player', 'please', 'point', 'points', 'policies', 'policy', 'pool', 'port',
  'ports', 'possible', 'post', 'potential', 'practice', 'present', 'prevent', 'preventing', 'previous',
  'previously', 'primary', 'prior', 'private', 'problem', 'process', 'processes', 'prod', 'production',
  'profile', 'proper', 'properly', 'protect', 'protected', 'protection', 'protocol', 'protocols',
  'provide', 'provided', 'provider', 'provides', 'public', 'purpose', 'query', 'question', 'questions',
  'quickly', 'range', 'raw', 'reach', 'reachable', 'read', 'real', 'reason', 'receive', 'received',
  'recent', 'recently', 'recommend', 'recommendation', 'recommendations', 'recommended', 'record',
  'recorded', 'records', 'recover', 'recovery', 'reduce', 'reference', 'region', 'regional', 'related',
  'relevant', 'remediate', 'remediation', 'remote', 'remove', 'removed', 'replace', 'replaced',
  'reply', 'report', 'reported', 'reports', 'request', 'requested', 'requests', 'require', 'required',
  'requirement', 'requirements', 'requires', 'reset', 'resolve', 'resolved', 'resource', 'resources',
  'respond', 'responder', 'response', 'responses', 'restore', 'restrict', 'restricted', 'result',
  'resulting', 'results', 'retain', 'return', 'returned', 'reveal', 'revealed', 'review', 'reviewed',
  'risk', 'role', 'roles', 'root', 'route', 'router', 'routers', 'routes', 'routing', 'row', 'rule',
  'rules', 'run', 'running', 'safe', 'safely', 'same', 'sample', 'save', 'saved', 'scan', 'scenario',
  'scope', 'score', 'search', 'second', 'seconds', 'section', 'sections', 'secure', 'security', 'see',
  'seen', 'segment', 'segmentation', 'select', 'selected', 'send', 'sent', 'separate', 'sequence',
  'server', 'servers', 'service', 'services', 'session', 'sessions', 'set', 'setting', 'settings',
  'setup', 'several', 'severe', 'severity', 'shared', 'short', 'should', 'show', 'showing', 'shown',
  'shows', 'side', 'signal', 'signals', 'similar', 'simple', 'since', 'single', 'site', 'size',
  'small', 'snippet', 'soc', 'solution', 'solve', 'some', 'source', 'sources', 'south', 'specific',
  'specifically', 'stage', 'staging', 'standard', 'start', 'started', 'state', 'statement', 'states',
  'static', 'status', 'step', 'steps', 'still', 'stop', 'storage', 'store', 'stored', 'stream',
  'strict', 'string', 'structure', 'subnet', 'subnets', 'submit', 'submitted', 'subsequent', 'success',
  'successful', 'successfully', 'such', 'sudden', 'suggest', 'summary', 'support', 'supporting',
  'suspect', 'suspected', 'suspicious', 'switch', 'switches', 'symptom', 'symptoms', 'system',
  'systems', 'table', 'take', 'taken', 'target', 'targeted', 'task', 'team', 'technical', 'telemetry',
  'temporary', 'test', 'text', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'therefore',
  'these', 'they', 'third', 'this', 'those', 'three', 'through', 'ticket', 'time', 'timeline',
  'timestamp', 'timestamps', 'title', 'to', 'today', 'together', 'token', 'tool', 'tools', 'top',
  'topic', 'topology', 'total', 'trace', 'track', 'traffic', 'training', 'transaction', 'transfer',
  'transit', 'trigger', 'triggered', 'true', 'trust', 'trusted', 'try', 'turn', 'two', 'type', 'types',
  'unable', 'unauthorized', 'under', 'unexpected', 'unique', 'unit', 'unknown', 'untrusted', 'up',
  'update', 'updated', 'updates', 'upon', 'upstream', 'url', 'usage', 'use', 'used', 'user', 'users',
  'using', 'utc', 'valid', 'validate', 'validated', 'validation', 'value', 'values', 'var', 'various',
  'vendor', 'verification', 'verified', 'verify', 'version', 'via', 'view', 'violation', 'virtual',
  'visible', 'wan', 'warn', 'warning', 'was', 'way', 'web', 'were', 'west', 'what', 'when', 'where',
  'whether', 'which', 'while', 'who', 'why', 'will', 'window', 'with', 'within', 'without', 'work',
  'workload', 'workloads', 'would', 'write', 'wrong', 'year', 'yes', 'yet', 'you', 'your', 'zone',
  'zones',
  // Volatile placeholder tokens produced during normalization
  'ipaddr', 'cidrblock', 'ipv6addr', 'macaddr', 'tsval', 'uuidval', 'hexhash', 'fqdnval', 'hostval',
]);

/**
 * Important technical tokens containing digits or short security acronyms that must NEVER be stripped.
 */
const PRESERVED_SHORT_OR_DIGIT_TOKENS = new Set<string>([
  '8021x', '8021q', 'x509', 'sha256', 'sha1', 'sha512', 'md5', 'tls12', 'tls13', 'tls10', 'tls11',
  'http2', 'http3', 'oauth2', 'saml2', 'wpa2', 'wpa3', 'aes128', 'aes256', 'rsa', 'ecdsa', 'ed25519',
  'bgp', 'ospf', 'eigrp', 'isis', 'rip', 'bfd', 'vrf', 'mpls', 'evpn', 'vxlan', 'rpki', 'roa', 'gtsm',
  'acl', 'nat', 'snat', 'dnat', 'pat', 'arp', 'dai', 'dhcp', 'dns', 'doh', 'dot', 'dnssec', 'nsec',
  'cname', 'dmarc', 'spf', 'dkim', 'tls', 'mtls', 'pki', 'crl', 'ocsp', 'san', 'ca', 'csr', 'hsts',
  'aaa', 'tacacs', 'radius', 'eap', 'peap', 'ldap', 'ldaps', 'kerberos', 'ntlm', 'oidc', 'saml', 'jwt',
  'jwks', 'mfa', 'totp', 'pam', 'sshd', 'ssh', 'rdp', 'smb', 'nfs', 'ftp', 'tftp', 'snmp', 'snmpv2',
  'snmpv3', 'ntp', 'ptp', 'cdp', 'lldp', 'stp', 'rstp', 'bpdu', 'rootguard', 'loopguard', 'udld',
  'hsrp', 'vrrp', 'glbp', 'lacp', 'pagp', 'qinq', 'dscp', 'qos', 'copp', 'urpf', 'ipsla', 'netflow',
  'ipfix', 'sflow', 'pcap', 'waf', 'ids', 'ips', 'edr', 'siem', 'soar', 'iam', 'sts', 'kms', 's3',
  'ec2', 'eks', 'aks', 'gke', 'vpc', 'sg', 'nacl', 'imds', 'imdsv1', 'imdsv2', 'rbac', 'abac', 'pod',
  'cni', 'cri', 'csi', 'etcd', 'kubelet', 'apiserver', 'coredns', 'envoy', 'istio', 'cilium', 'calico',
  'ebpf', 'seccomp', 'apparmor', 'selinux', 'cve', 'cvss', 'kev', 'cwe', 'xss', 'csrf', 'ssrf', 'sqli',
  'rce', 'lfi', 'xxe', 'idor', 'deserialization', 'log4j', 'suid', 'sudo', 'cron', 'systemd',
]);

/**
 * Fast, deterministic 64-bit FNV-1a twin digest (16 hex chars, zero platform crypto dependency).
 */
export function deterministicHexHash(input: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + (i & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const p1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const p2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${p1}${p2}`;
}

export function normalizeTitleKey(title: string): string {
  return normalizeVolatileScenarioText(title)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 140);
}

/**
 * Replaces superficial volatile identifiers (IPs, CIDRs, MACs, timestamps, UUIDs, incident IDs,
 * fictional hostnames/FQDNs, interface slot numbers, ASNs, VLAN numbers, hex digests) so
 * scenarios that merely swap identifiers normalize to the same underlying technical text.
 */
export function normalizeVolatileScenarioText(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  let text = raw.toLowerCase();

  // Canonicalize key hyphenated/dotted technical identifiers before punctuation stripping
  text = text
    .replace(/\b802\.1x\b/g, ' 8021x ')
    .replace(/\b802\.1q\b/g, ' 8021q ')
    .replace(/\bx\.509\b/g, ' x509 ')
    .replace(/\btls\s*1\.3\b/g, ' tls13 ')
    .replace(/\btls\s*1\.2\b/g, ' tls12 ')
    .replace(/\btls\s*1\.1\b/g, ' tls11 ')
    .replace(/\btls\s*1\.0\b/g, ' tls10 ')
    .replace(/\bsha-?256\b/g, ' sha256 ')
    .replace(/\bsha-?512\b/g, ' sha512 ')
    .replace(/\bsha-?1\b/g, ' sha1 ')
    .replace(/\baes-?128\b/g, ' aes128 ')
    .replace(/\baes-?256\b/g, ' aes256 ')
    .replace(/\bsnmp\s*v3\b/g, ' snmpv3 ')
    .replace(/\bsnmp\s*v2c?\b/g, ' snmpv2 ')
    .replace(/\bimds\s*v1\b/g, ' imdsv1 ')
    .replace(/\bimds\s*v2\b/g, ' imdsv2 ')
    .replace(/\bcve-\d{4}-\d{4,7}\b/g, (m) => ` ${m.replace(/[^a-z0-9]/g, '')} `);

  // Strip ISO-8601 timestamps, dates, syslog dates ("Mar 14 08:15:22"), and clock times
  text = text
    .replace(/\b\d{4}-\d{2}-\d{2}[t\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:z|[+-]\d{2}:?\d{2})?\b/g, ' tsval ')
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' tsval ')
    .replace(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)\s+\d{1,2}\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g,
      ' tsval '
    )
    .replace(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, ' tsval ');

  // Strip UUIDs and incident/challenge/request/session identifiers
  text = text
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g, ' uuidval ')
    .replace(/\b(?:inc|chal|tmp|req|sess|sid|tx|corr|alert)-[a-z0-9-]{3,32}\b/g, ' uuidval ');

  // Replace IPv4 CIDRs and IPv4 addresses
  text = text
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\/\d{1,2}\b/g, ' cidrblock ')
    .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g, ' ipaddr ');

  // Replace MAC addresses (colon, hyphen, and Cisco dotted-quad formats) & IPv6 literals
  text = text
    .replace(/\b(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}\b/g, ' macaddr ')
    .replace(/\b[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}\b/g, ' macaddr ')
    .replace(/\b(?:[0-9a-f]{1,4}:){2,7}[0-9a-f]{0,4}(?:\/\d{1,3})?\b/g, ' ipv6addr ');

  // Replace long hex hashes / digests / token blobs
  text = text.replace(/\b[0-9a-f]{16,128}\b/g, ' hexhash ');

  // Replace fictional/lab FQDNs (*.internal, *.corp, *.example, *.local, *.lan, *.example.com, etc.)
  text = text.replace(
    /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.(?:internal|corp|example|local|lan|lab|test|invalid|com|net|org|io|cloud)\b/g,
    ' fqdnval '
  );

  // Normalize numbered network interfaces while preserving interface class
  text = text
    .replace(
      /\b(?:gigabitethernet|tengigabitethernet|fastethernet|ethernet|gi|te|fa|eth|ens|enp|xe-|ge-|et-)\d+(?:[/:.]\d+)*\b/g,
      ' netiface '
    )
    .replace(/\b(?:port-channel|po|ae)\d+\b/g, ' portchannel ')
    .replace(/\bvlan\s*\d{1,4}\b/g, ' vlan ')
    .replace(/\bas\s*6[45]\d{3}\b/g, ' bgpasn ')
    .replace(/\b6[45]\d{3}\b/g, ' bgpasn ');

  // Strip numbered infrastructure hostnames (e.g., edge-rtr-01, fw-core-2, prod-web-04, k8s-node-3)
  text = text.replace(
    /\b(?:rtr|router|sw|switch|fw|firewall|gw|srv|host|node|pod|leaf|spine|core|edge|dist|border|wan|dmz|vpn|dc|dns|ns|db|app|web|api|idp|aaa|siem|proxy|lb|bastion)[-_][a-z0-9-_]*\d+[a-z0-9-_]*\b/g,
    ' hostval '
  );
  text = text.replace(
    /\b[a-z0-9]+[-_](?:rtr|sw|fw|gw|srv|node|pod|leaf|spine|core|edge|border)[-_]?\d+[a-z0-9-_]*\b/g,
    ' hostval '
  );

  return text;
}

/**
 * Extracts sorted, deduplicated technical security tokens after volatile-identifier stripping.
 */
export function extractTechnicalTokens(
  raw: string | null | undefined,
  maxTokens = 32,
  extraExclude?: Set<string>
): string[] {
  const normalized = normalizeVolatileScenarioText(raw);
  if (!normalized) return [];

  const rawWords = normalized
    .replace(/[^a-z0-9_-]+/g, ' ')
    .split(/\s+/)
    .map((w) => w.replace(/^[-_]+|[-_]+$/g, ''))
    .filter(Boolean);

  const counts = new Map<string, number>();

  const considerToken = (tok: string) => {
    if (!tok) return;
    if (GENERIC_SCENARIO_STOPWORDS.has(tok)) return;
    if (extraExclude?.has(tok)) return;
    if (PRESERVED_SHORT_OR_DIGIT_TOKENS.has(tok) || /^cve\d{8,}$/.test(tok)) {
      counts.set(tok, (counts.get(tok) ?? 0) + 2);
      return;
    }
    // Skip pure numbers or numbered suffixes
    if (/^\d+$/.test(tok)) return;
    const alphaOnly = tok.replace(/\d+/g, '');
    if (alphaOnly.length < 3) return;
    if (GENERIC_SCENARIO_STOPWORDS.has(alphaOnly)) return;
    if (extraExclude?.has(alphaOnly)) return;
    counts.set(alphaOnly, (counts.get(alphaOnly) ?? 0) + 1);
  };

  for (const word of rawWords) {
    if (word.includes('-') || word.includes('_')) {
      const joined = word.replace(/[-_]/g, '');
      if (PRESERVED_SHORT_OR_DIGIT_TOKENS.has(joined) || /^cve\d{8,}$/.test(joined)) {
        considerToken(joined);
        continue;
      }
      const parts = word.split(/[-_]+/).filter(Boolean);
      for (const part of parts) {
        considerToken(part);
      }
      if (parts.length === 2 && parts[0].length >= 3 && parts[1].length >= 3) {
        const bigram = `${parts[0]}_${parts[1]}`;
        if (
          !GENERIC_SCENARIO_STOPWORDS.has(parts[0]) &&
          !GENERIC_SCENARIO_STOPWORDS.has(parts[1]) &&
          bigram.length <= 28
        ) {
          counts.set(bigram, (counts.get(bigram) ?? 0) + 2);
        }
      }
    } else {
      considerToken(word);
    }
  }

  return Array.from(counts.entries())
    .sort((a, b) => {
      if (b[1] !== a[1]) return b[1] - a[1];
      if (b[0].length !== a[0].length) return b[0].length - a[0].length;
      return a[0].localeCompare(b[0]);
    })
    .slice(0, maxTokens)
    .map(([tok]) => tok)
    .sort();
}

function buildDomainWordExclusions(domain: string): Set<string> {
  const words = domain
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3);
  return new Set(words);
}

function buildCompactSummary(params: {
  domain: string;
  difficulty: FingerprintDifficulty;
  title: string;
  objective: string;
  rootCause?: string | null;
}): string {
  const cleanTitle = params.title.replace(/\s+/g, ' ').trim().slice(0, 75);
  const focusRaw = (params.rootCause && params.rootCause.trim()) || params.objective || '';
  const cleanFocus = focusRaw.replace(/\s+/g, ' ').trim().slice(0, 110);
  return `[${params.difficulty} | ${params.domain.trim().slice(0, 42)}] ${cleanTitle} — ${cleanFocus}`.slice(
    0,
    220
  );
}

/**
 * Builds a deterministic, compact `EncounterScenarioSignature` from any public or full scenario object.
 */
export function buildScenarioSignature(
  input: ScenarioFingerprintInput
): EncounterScenarioSignature {
  const domainClean = (input.domain || 'Security Operations').trim().slice(0, 80);
  const domainExclusions = buildDomainWordExclusions(domainClean);
  const titleKey = normalizeTitleKey(input.title || 'untitled');

  // Extract investigation question lines from briefing + full objective
  const briefingQuestions = (input.briefing ?? '')
    .split(/\r?\n/)
    .filter((line) => /\?|objective|determine|identify|investigate|task/i.test(line))
    .join(' ');
  const objText = `${input.objective || ''} ${briefingQuestions}`;
  const objTokens = extractTechnicalTokens(objText, 22, domainExclusions);

  // Extract technical configuration & evidence tokens + artifact format/category tags
  const evidenceItems = Array.isArray(input.evidence) ? input.evidence : [];
  const formatTags = evidenceItems
    .map((ev) => {
      const fmt = (ev.formatHint || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      const cat = (ev.category || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
      return [fmt ? `fmt_${fmt}` : '', cat ? `cat_${cat.slice(0, 14)}` : ''].filter(Boolean).join(' ');
    })
    .filter(Boolean);
  const evidenceBody = evidenceItems.map((ev) => ev.content || '').join('\n');
  const evCoreTokens = extractTechnicalTokens(evidenceBody, 28, domainExclusions);
  const evTokens = Array.from(new Set([...evCoreTokens, ...formatTags.join(' ').split(/\s+/).filter(Boolean)]))
    .slice(0, 32)
    .sort();

  // Extract canonical root cause & solution tokens when available (server-side or completed review)
  const solutionParts = [
    input.rootCause ?? '',
    input.expectedAnswer ?? '',
    ...(input.evaluationCriteria ?? []),
    ...(input.remediationSteps ?? []),
    ...(input.containmentSteps ?? []),
    ...(input.defensiveRecommendations ?? []),
  ]
    .filter(Boolean)
    .join('\n');
  const solTokens = solutionParts.trim()
    ? extractTechnicalTokens(solutionParts, 24, domainExclusions)
    : [];

  const objSig = objTokens.join(' ').slice(0, 240);
  const evSig = evTokens.join(' ').slice(0, 320);
  const solSig = solTokens.join(' ').slice(0, 240);

  const publicHash = deterministicHexHash(
    `${domainClean.toLowerCase()}|${objTokens.join(',')}|${evCoreTokens.join(',')}`
  );
  const canonicalHash =
    solTokens.length > 0
      ? deterministicHexHash(`${domainClean.toLowerCase()}|${solTokens.join(',')}`)
      : '';

  const rawId =
    typeof input.id === 'string' && /^[a-zA-Z0-9_-]{3,64}$/.test(input.id.trim())
      ? input.id.trim()
      : `sig_${publicHash}`;

  return {
    id: rawId,
    titleKey: titleKey || `untitled_${publicHash.slice(0, 8)}`,
    domain: domainClean,
    difficulty: input.difficulty,
    publicHash,
    canonicalHash,
    objSig,
    evSig,
    solSig,
    summary: buildCompactSummary({
      domain: domainClean,
      difficulty: input.difficulty,
      title: input.title || 'Untitled Incident',
      objective: input.objective || '',
      rootCause: input.rootCause,
    }),
    seenAt:
      typeof input.seenAt === 'string' && input.seenAt.trim().length >= 10
        ? input.seenAt.trim().slice(0, 64)
        : new Date().toISOString(),
  };
}

/**
 * Builds a signature directly from a Stage 1 `CanonicalScenario` blueprint so duplicate
 * incident designs can be rejected early before running Stage 2 artifact generation.
 */
export function buildSignatureFromCanonicalBlueprint(
  bp: CanonicalBlueprintFingerprintInput
): EncounterScenarioSignature {
  const domainClean = (bp.domain || 'Security Operations').trim().slice(0, 80);
  const domainExclusions = buildDomainWordExclusions(domainClean);
  const titleKey = normalizeTitleKey(bp.title || 'untitled');

  const objTokens = extractTechnicalTokens(
    `${bp.learningObjective || ''} ${(bp.requiredFindings ?? []).join(' ')}`,
    22,
    domainExclusions
  );
  const evTokens = extractTechnicalTokens(
    (bp.evidenceFacts ?? []).join('\n'),
    28,
    domainExclusions
  );
  const solTokens = extractTechnicalTokens(
    [
      bp.rootCauseCategory ?? '',
      bp.rootCauseSummary ?? '',
      ...(bp.mechanismSteps ?? []),
      bp.canonicalAnswerSummary ?? '',
      ...(bp.remediationActions ?? []),
    ].join('\n'),
    24,
    domainExclusions
  );

  const objSig = objTokens.join(' ').slice(0, 240);
  const evSig = evTokens.join(' ').slice(0, 320);
  const solSig = solTokens.join(' ').slice(0, 240);

  const publicHash = deterministicHexHash(
    `${domainClean.toLowerCase()}|${objTokens.join(',')}|${evTokens.join(',')}`
  );
  const canonicalHash =
    solTokens.length > 0
      ? deterministicHexHash(`${domainClean.toLowerCase()}|${solTokens.join(',')}`)
      : '';

  const rawBpId =
    typeof bp.incidentId === 'string' && /^[a-zA-Z0-9_-]{2,64}$/.test(bp.incidentId.trim())
      ? bp.incidentId.trim()
      : `bp_${publicHash}`;

  return {
    id: rawBpId,
    titleKey: titleKey || `untitled_${publicHash.slice(0, 8)}`,
    domain: domainClean,
    difficulty: bp.difficulty,
    publicHash,
    canonicalHash,
    objSig,
    evSig,
    solSig,
    summary: buildCompactSummary({
      domain: domainClean,
      difficulty: bp.difficulty,
      title: bp.title,
      objective: bp.learningObjective,
      rootCause: bp.rootCauseSummary,
    }),
    seenAt: new Date().toISOString(),
  };
}

function parseSigSet(sig: string): Set<string> {
  if (!sig || typeof sig !== 'string') return new Set();
  return new Set(
    sig
      .trim()
      .split(/\s+/)
      .filter(Boolean)
  );
}

function parseCoreEvidenceSet(sig: string): Set<string> {
  const all = parseSigSet(sig);
  const core = new Set<string>();
  for (const tok of all) {
    if (!tok.startsWith('fmt_') && !tok.startsWith('cat_')) {
      core.add(tok);
    }
  }
  return core.size > 0 ? core : all;
}

/**
 * Computes Sorensen-Dice similarity (2 * |A ∩ B| / (|A| + |B|)) blended with
 * containment (|A ∩ B| / min(|A|, |B|)) when both sets have sufficient tokens.
 */
function tokenSetSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  if (intersection === 0) return 0;
  const dice = (2 * intersection) / (a.size + b.size);
  const minSize = Math.min(a.size, b.size);
  if (minSize >= 7 && intersection >= 4) {
    const containment = intersection / minSize;
    return dice * 0.7 + containment * 0.3;
  }
  return dice;
}

function areDomainsComparableForOverlap(aDomain: string, bDomain: string): boolean {
  const a = aDomain.trim().toLowerCase();
  const b = bDomain.trim().toLowerCase();
  if (
    !a ||
    !b ||
    a === 'general' ||
    b === 'general' ||
    a === 'security operations' ||
    b === 'security operations'
  ) {
    return true;
  }
  return a === b;
}

/**
 * Compares a candidate scenario signature against a previously encountered signature.
 *
 * Rejects:
 * - Identical IDs, normalized titles, or exact content/canonical hashes.
 * - Substantially identical scenarios that merely change titles, IDs, IP addresses,
 *   hostnames, or timestamps.
 *
 * Allows:
 * - Genuinely different investigations covering the same security domain or concept
 *   (different root cause, evidence commands/logs, objective focus, and remediation).
 */
export function compareScenarioSignatures(
  candidate: EncounterScenarioSignature,
  prior: EncounterScenarioSignature
): DuplicateComparisonResult {
  if (
    candidate.id &&
    prior.id &&
    !candidate.id.startsWith('sig_') &&
    !candidate.id.startsWith('bp_') &&
    !prior.id.startsWith('sig_') &&
    !prior.id.startsWith('bp_') &&
    candidate.id === prior.id
  ) {
    return {
      duplicate: true,
      reason: 'same_id',
      similarityScore: 1,
      objectiveSimilarity: 1,
      evidenceSimilarity: 1,
      solutionSimilarity: 1,
    };
  }

  if (
    candidate.titleKey &&
    prior.titleKey &&
    candidate.titleKey.length >= 4 &&
    candidate.titleKey === prior.titleKey
  ) {
    return {
      duplicate: true,
      reason: 'same_title',
      similarityScore: 1,
      objectiveSimilarity: 1,
      evidenceSimilarity: 1,
      solutionSimilarity: 1,
    };
  }

  // Legacy title-only record (`legacy::<difficulty>::<title>`) has empty hashes & token sigs
  const priorIsLegacyTitleOnly = !prior.objSig && !prior.evSig && !prior.solSig && !prior.publicHash;
  if (priorIsLegacyTitleOnly) {
    return {
      duplicate: false,
      similarityScore: 0,
      objectiveSimilarity: 0,
      evidenceSimilarity: 0,
      solutionSimilarity: 0,
    };
  }

  if (candidate.publicHash && prior.publicHash && candidate.publicHash === prior.publicHash) {
    return {
      duplicate: true,
      reason: 'same_public_hash',
      similarityScore: 1,
      objectiveSimilarity: 1,
      evidenceSimilarity: 1,
      solutionSimilarity: 1,
    };
  }

  if (
    candidate.canonicalHash &&
    prior.canonicalHash &&
    candidate.canonicalHash === prior.canonicalHash
  ) {
    return {
      duplicate: true,
      reason: 'same_canonical_hash',
      similarityScore: 1,
      objectiveSimilarity: 1,
      evidenceSimilarity: 1,
      solutionSimilarity: 1,
    };
  }

  if (!areDomainsComparableForOverlap(candidate.domain || '', prior.domain || '')) {
    return {
      duplicate: false,
      similarityScore: 0,
      objectiveSimilarity: 0,
      evidenceSimilarity: 0,
      solutionSimilarity: 0,
    };
  }

  const candObj = parseSigSet(candidate.objSig);
  const priorObj = parseSigSet(prior.objSig);
  const candEv = parseCoreEvidenceSet(candidate.evSig);
  const priorEv = parseCoreEvidenceSet(prior.evSig);
  const candSol = parseSigSet(candidate.solSig);
  const priorSol = parseSigSet(prior.solSig);

  const objectiveSimilarity = tokenSetSimilarity(candObj, priorObj);
  const evidenceSimilarity = tokenSetSimilarity(candEv, priorEv);
  const hasBothSolutions = candSol.size >= 3 && priorSol.size >= 3;
  const hasBothEvidence = candEv.size >= 3 && priorEv.size >= 3;
  const solutionSimilarity = hasBothSolutions ? tokenSetSimilarity(candSol, priorSol) : 0;

  const isBlueprintComparison =
    candidate.id.startsWith('bp_') || prior.id.startsWith('bp_');

  // Mode 1: Full scenario-to-scenario comparison (objective + raw evidence + canonical root cause/solution)
  if (!isBlueprintComparison && hasBothSolutions && hasBothEvidence) {
    const weighted =
      0.26 * objectiveSimilarity + 0.37 * evidenceSimilarity + 0.37 * solutionSimilarity;
    const isDup =
      weighted >= 0.56 ||
      (evidenceSimilarity >= 0.68 && (solutionSimilarity >= 0.44 || objectiveSimilarity >= 0.44)) ||
      (solutionSimilarity >= 0.68 && (evidenceSimilarity >= 0.44 || objectiveSimilarity >= 0.46));

    return {
      duplicate: isDup,
      ...(isDup ? { reason: 'substantial_content_overlap' } : {}),
      similarityScore: Number(weighted.toFixed(4)),
      objectiveSimilarity: Number(objectiveSimilarity.toFixed(4)),
      evidenceSimilarity: Number(evidenceSimilarity.toFixed(4)),
      solutionSimilarity: Number(solutionSimilarity.toFixed(4)),
    };
  }

  // Mode 2: Stage 1 blueprint comparison (pre-artifact canonical blueprint vs prior scenario)
  if (hasBothSolutions) {
    const candCombined = new Set<string>([...candObj, ...candEv, ...candSol]);
    const priorCombined = new Set<string>([...priorObj, ...priorEv, ...priorSol]);
    const combinedSimilarity = tokenSetSimilarity(candCombined, priorCombined);
    const weighted =
      0.22 * objectiveSimilarity +
      0.43 * solutionSimilarity +
      0.35 * combinedSimilarity;
    const isDup =
      weighted >= 0.50 ||
      (solutionSimilarity >= 0.55 && combinedSimilarity >= 0.44) ||
      combinedSimilarity >= 0.58;

    return {
      duplicate: isDup,
      ...(isDup ? { reason: 'substantial_mechanism_overlap' } : {}),
      similarityScore: Number(weighted.toFixed(4)),
      objectiveSimilarity: Number(objectiveSimilarity.toFixed(4)),
      evidenceSimilarity: Number(evidenceSimilarity.toFixed(4)),
      solutionSimilarity: Number(solutionSimilarity.toFixed(4)),
    };
  }

  // Mode 3: Public-only comparison (client-synced unfinished/deleted challenge without private solution fields)
  if (isBlueprintComparison) {
    const candCombined = new Set<string>([...candObj, ...candEv, ...candSol]);
    const priorCombined = new Set<string>([...priorObj, ...priorEv, ...priorSol]);
    const combinedSimilarity = tokenSetSimilarity(candCombined, priorCombined);
    const weightedBpPublic = 0.3 * objectiveSimilarity + 0.7 * combinedSimilarity;
    const isBpPublicDup = weightedBpPublic >= 0.52 || combinedSimilarity >= 0.56;
    return {
      duplicate: isBpPublicDup,
      ...(isBpPublicDup ? { reason: 'substantial_mechanism_overlap' } : {}),
      similarityScore: Number(weightedBpPublic.toFixed(4)),
      objectiveSimilarity: Number(objectiveSimilarity.toFixed(4)),
      evidenceSimilarity: Number(evidenceSimilarity.toFixed(4)),
      solutionSimilarity: 0,
    };
  }

  const weightedPublic = 0.42 * objectiveSimilarity + 0.58 * evidenceSimilarity;
  const isPublicDup =
    weightedPublic >= 0.58 ||
    (evidenceSimilarity >= 0.68 && objectiveSimilarity >= 0.36) ||
    (objectiveSimilarity >= 0.74 && evidenceSimilarity >= 0.4);

  return {
    duplicate: isPublicDup,
    ...(isPublicDup ? { reason: 'substantial_public_overlap' } : {}),
    similarityScore: Number(weightedPublic.toFixed(4)),
    objectiveSimilarity: Number(objectiveSimilarity.toFixed(4)),
    evidenceSimilarity: Number(evidenceSimilarity.toFixed(4)),
    solutionSimilarity: 0,
  };
}

/**
 * Finds the first matching duplicate in an iterable of prior `EncounterScenarioSignature` entries.
 */
export function findDuplicateInHistory(
  candidate: EncounterScenarioSignature,
  history: Iterable<EncounterScenarioSignature>
): { duplicate: boolean; matched?: EncounterScenarioSignature; comparison?: DuplicateComparisonResult } {
  for (const prior of history) {
    const cmp = compareScenarioSignatures(candidate, prior);
    if (cmp.duplicate) {
      return { duplicate: true, matched: prior, comparison: cmp };
    }
  }
  return { duplicate: false };
}

/**
 * Converts a legacy `"difficulty::normalized-title"` key into a backward-compatible signature.
 */
export function legacyScenarioKeyToSignature(legacyKey: string): EncounterScenarioSignature | null {
  if (typeof legacyKey !== 'string' || !legacyKey.includes('::')) return null;
  const [rawDiff, ...rest] = legacyKey.trim().split('::');
  const titlePart = rest.join(' ').trim();
  if (!titlePart) return null;
  const diffMap: Record<string, FingerprintDifficulty> = {
    easy: 'Easy',
    medium: 'Medium',
    hard: 'Hard',
    expert: 'Expert',
  };
  const difficulty = diffMap[rawDiff.toLowerCase()] ?? 'Medium';
  const titleKey = normalizeTitleKey(titlePart);
  if (!titleKey) return null;
  return {
    id: `legacy_${deterministicHexHash(`${difficulty}::${titleKey}`)}`,
    titleKey,
    domain: 'General',
    difficulty,
    publicHash: '',
    canonicalHash: '',
    objSig: '',
    evSig: '',
    solSig: '',
    summary: `[${difficulty}] ${titlePart}`.slice(0, 220),
    seenAt: '2026-01-01T00:00:00.000Z',
  };
}

/**
 * Validates and sanitizes an untrusted `EncounterScenarioSignature` object (e.g., from client sync
 * or localStorage) so malformed fields never corrupt server/Firestore ledgers.
 */
export function sanitizeEncounterSignature(raw: unknown): EncounterScenarioSignature | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const rawTitleKey = typeof rec.titleKey === 'string' ? normalizeTitleKey(rec.titleKey) : '';
  const rawPublicHash =
    typeof rec.publicHash === 'string' && /^[0-9a-f]{8,32}$/i.test(rec.publicHash.trim())
      ? rec.publicHash.trim().toLowerCase()
      : '';
  if (!rawTitleKey && !rawPublicHash) return null;

  const rawDiff = typeof rec.difficulty === 'string' ? rec.difficulty.trim() : 'Medium';
  const difficulty: FingerprintDifficulty =
    rawDiff === 'Easy' || rawDiff === 'Medium' || rawDiff === 'Hard' || rawDiff === 'Expert'
      ? rawDiff
      : 'Medium';

  const rawId =
    typeof rec.id === 'string' && /^[a-zA-Z0-9_-]{2,64}$/.test(rec.id.trim())
      ? rec.id.trim()
      : `sig_${rawPublicHash || deterministicHexHash(rawTitleKey)}`;

  const domain =
    typeof rec.domain === 'string' && rec.domain.trim()
      ? rec.domain.trim().slice(0, 120)
      : 'Security Operations';

  const canonicalHash =
    typeof rec.canonicalHash === 'string' && /^[0-9a-f]{8,32}$/i.test(rec.canonicalHash.trim())
      ? rec.canonicalHash.trim().toLowerCase()
      : '';

  const cleanSigField = (val: unknown, maxLen: number) =>
    typeof val === 'string'
      ? val
          .toLowerCase()
          .replace(/[^a-z0-9_ -]+/g, ' ')
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, maxLen)
      : '';

  const objSig = cleanSigField(rec.objSig, 240);
  const evSig = cleanSigField(rec.evSig, 320);
  const solSig = cleanSigField(rec.solSig, 240);

  const summary =
    typeof rec.summary === 'string' && rec.summary.trim()
      ? rec.summary.replace(/\s+/g, ' ').trim().slice(0, 260)
      : `[${difficulty} | ${domain}] ${rawTitleKey}`.slice(0, 260);

  const seenAt =
    typeof rec.seenAt === 'string' && rec.seenAt.trim().length >= 10
      ? rec.seenAt.trim().slice(0, 64)
      : new Date().toISOString();

  return {
    id: rawId,
    titleKey: rawTitleKey || `untitled_${rawPublicHash.slice(0, 8)}`,
    domain,
    difficulty,
    publicHash: rawPublicHash,
    canonicalHash,
    objSig,
    evSig,
    solSig,
    summary,
    seenAt,
  };
}

/**
 * Merges two lists of `EncounterScenarioSignature`, upgrading partial/public-only entries
 * when a richer server-side signature (with `solSig` / `canonicalHash`) arrives, and capping
 * at `maxEntries` (most recent kept).
 */
export function mergeEncounterSignatures(
  existing: Iterable<EncounterScenarioSignature>,
  incoming: Iterable<EncounterScenarioSignature>,
  maxEntries = MAX_ENCOUNTER_HISTORY_ENTRIES
): EncounterScenarioSignature[] {
  const result: EncounterScenarioSignature[] = [];

  const upsert = (entry: EncounterScenarioSignature) => {
    const idx = result.findIndex(
      (r) =>
        (entry.publicHash && r.publicHash && entry.publicHash === r.publicHash) ||
        (entry.canonicalHash && r.canonicalHash && entry.canonicalHash === r.canonicalHash) ||
        (entry.titleKey && r.titleKey && entry.titleKey === r.titleKey) ||
        (!entry.id.startsWith('sig_') &&
          !entry.id.startsWith('legacy_') &&
          !r.id.startsWith('sig_') &&
          !r.id.startsWith('legacy_') &&
          entry.id === r.id)
    );
    if (idx === -1) {
      result.push(entry);
      return;
    }
    const prev = result[idx];
    result[idx] = {
      id: !prev.id.startsWith('legacy_') && !prev.id.startsWith('sig_') ? prev.id : entry.id,
      titleKey: entry.titleKey.length >= prev.titleKey.length ? entry.titleKey : prev.titleKey,
      domain:
        prev.domain && prev.domain !== 'General' ? prev.domain : entry.domain || prev.domain,
      difficulty: entry.difficulty || prev.difficulty,
      publicHash: entry.publicHash || prev.publicHash,
      canonicalHash: entry.canonicalHash || prev.canonicalHash,
      objSig: entry.objSig.length >= prev.objSig.length ? entry.objSig : prev.objSig,
      evSig: entry.evSig.length >= prev.evSig.length ? entry.evSig : prev.evSig,
      solSig: entry.solSig.length >= prev.solSig.length ? entry.solSig : prev.solSig,
      summary: entry.summary.length >= prev.summary.length ? entry.summary : prev.summary,
      seenAt:
        prev.seenAt && prev.seenAt !== '2026-01-01T00:00:00.000Z'
          ? prev.seenAt
          : entry.seenAt || prev.seenAt,
    };
  };

  for (const item of existing) upsert(item);
  for (const item of incoming) upsert(item);

  if (result.length > maxEntries) {
    return result.slice(result.length - maxEntries);
  }
  return result;
}

export interface PrepareEncounterPayloadOptions {
  targetDomain?: string;
  targetDifficulty?: FingerprintDifficulty;
  maxEntries?: number;
  maxBytes?: number;
  summaryCount?: number;
}

export const DEFAULT_CLIENT_ENCOUNTER_PAYLOAD_MAX_BYTES = 180_000;

export function compactEncounterSignatureForTransport(
  sig: EncounterScenarioSignature,
  options: { includeSummary?: boolean; minimalTokenSigs?: boolean } = {}
): EncounterScenarioSignature {
  const includeSummary = options.includeSummary === true;
  const minimalTokenSigs = options.minimalTokenSigs === true;
  const safeSummary = typeof sig.summary === 'string' ? sig.summary : '';
  return {
    id: typeof sig.id === 'string' ? sig.id : '',
    titleKey: typeof sig.titleKey === 'string' ? sig.titleKey : '',
    domain: typeof sig.domain === 'string' ? sig.domain : '',
    difficulty: sig.difficulty,
    publicHash: typeof sig.publicHash === 'string' ? sig.publicHash : '',
    canonicalHash: typeof sig.canonicalHash === 'string' ? sig.canonicalHash : '',
    objSig: minimalTokenSigs ? '' : typeof sig.objSig === 'string' ? sig.objSig : '',
    evSig: minimalTokenSigs ? '' : typeof sig.evSig === 'string' ? sig.evSig : '',
    solSig: minimalTokenSigs ? '' : typeof sig.solSig === 'string' ? sig.solSig : '',
    summary: includeSummary ? safeSummary.slice(0, 180) : '',
    seenAt: typeof sig.seenAt === 'string' ? sig.seenAt : '',
  };
}

/**
 * Optimizes encounter history for transmission on Dynamic generation requests:
 * prioritizes matching domain/difficulty entries, retains up to 300 entries, strips
 * redundant verbose summaries beyond top prompt context and off-domain token vectors,
 * and respects a strict serialized JSON byte ceiling without dropping saved history.
 */
export function prepareEncounterSignaturesForRequest(
  signatures: Iterable<EncounterScenarioSignature>,
  options: PrepareEncounterPayloadOptions = {}
): EncounterScenarioSignature[] {
  const maxEntries = Math.max(1, Math.min(MAX_ENCOUNTER_HISTORY_ENTRIES, options.maxEntries ?? MAX_ENCOUNTER_HISTORY_ENTRIES));
  const maxBytes = Math.max(4_096, options.maxBytes ?? DEFAULT_CLIENT_ENCOUNTER_PAYLOAD_MAX_BYTES);
  const summaryCount = Math.max(0, Math.min(24, options.summaryCount ?? 16));
  const targetDomainLower = options.targetDomain?.trim().toLowerCase() || '';

  const deduped = mergeEncounterSignatures([], signatures, maxEntries);
  if (deduped.length === 0) return [];

  const getDomainLower = (sig: EncounterScenarioSignature): string =>
    typeof sig.domain === 'string' ? sig.domain.trim().toLowerCase() : '';

  const prioritized = [...deduped].sort((a, b) => {
    const aDomain = targetDomainLower && getDomainLower(a) === targetDomainLower ? 1 : 0;
    const bDomain = targetDomainLower && getDomainLower(b) === targetDomainLower ? 1 : 0;
    if (aDomain !== bDomain) return bDomain - aDomain;
    const aDiff = options.targetDifficulty && a.difficulty === options.targetDifficulty ? 1 : 0;
    const bDiff = options.targetDifficulty && b.difficulty === options.targetDifficulty ? 1 : 0;
    if (aDiff !== bDiff) return bDiff - aDiff;
    return (typeof b.seenAt === 'string' ? b.seenAt : '').localeCompare(
      typeof a.seenAt === 'string' ? a.seenAt : ''
    );
  });

  const estimateBytes = (entries: EncounterScenarioSignature[]): number => {
    const serialized = JSON.stringify(entries);
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(serialized).length;
    }
    return serialized.length * 2;
  };

  let packed = prioritized.map((sig, idx) => {
    const domLower = getDomainLower(sig);
    const isOffDomain =
      Boolean(targetDomainLower) &&
      Boolean(domLower) &&
      domLower !== targetDomainLower &&
      domLower !== 'general' &&
      domLower !== 'security operations';
    return compactEncounterSignatureForTransport(sig, {
      includeSummary: idx < summaryCount && !isOffDomain,
      minimalTokenSigs: isOffDomain,
    });
  });

  if (estimateBytes(packed) <= maxBytes) {
    return packed;
  }

  // Pass 2: strip token signatures on older non-priority tail entries first
  for (let i = packed.length - 1; i >= summaryCount; i--) {
    packed[i] = compactEncounterSignatureForTransport(prioritized[i], {
      includeSummary: false,
      minimalTokenSigs: true,
    });
    if (i % 10 === 0 && estimateBytes(packed) <= maxBytes) {
      return packed;
    }
  }
  if (estimateBytes(packed) <= maxBytes) {
    return packed;
  }

  // Pass 3: trim to fit strict byte cap while preserving highest-priority entries
  while (packed.length > 0 && estimateBytes(packed) > maxBytes) {
    packed.pop();
  }
  return packed;
}

