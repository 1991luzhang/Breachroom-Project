export interface CampaignRoomSpec {
  id: number;
  basePoints: number;
  parSeconds: number;
  intelId: string;
}

export const CAMPAIGN_ROOM_SPECS: Record<number, CampaignRoomSpec> = {
  1: { id: 1, basePoints: 1000, parSeconds: 120, intelId: 'intel-01' },
  2: { id: 2, basePoints: 1100, parSeconds: 130, intelId: 'intel-02' },
  3: { id: 3, basePoints: 1200, parSeconds: 150, intelId: 'intel-03' },
  4: { id: 4, basePoints: 1350, parSeconds: 165, intelId: 'intel-04' },
  5: { id: 5, basePoints: 1450, parSeconds: 170, intelId: 'intel-05' },
  6: { id: 6, basePoints: 1600, parSeconds: 185, intelId: 'intel-06' },
  7: { id: 7, basePoints: 1750, parSeconds: 200, intelId: 'intel-07' },
  8: { id: 8, basePoints: 1900, parSeconds: 210, intelId: 'intel-08' },
  9: { id: 9, basePoints: 2050, parSeconds: 220, intelId: 'intel-09' },
  10: { id: 10, basePoints: 2500, parSeconds: 260, intelId: 'intel-10' },
};

export const VALID_INTEL_IDS = new Set<string>(
  Object.values(CAMPAIGN_ROOM_SPECS).map((spec) => spec.intelId)
);

export interface ServerRoomCompletionRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  completedAt: string;
  verified?: boolean;
}

export function getVerifiedCompletedRooms(
  completed: Record<number, ServerRoomCompletionRecord>
): Record<number, ServerRoomCompletionRecord> {
  const verified: Record<number, ServerRoomCompletionRecord> = {};
  for (const [key, rec] of Object.entries(completed)) {
    if (rec && rec.verified === true) {
      verified[Number(key)] = rec;
    }
  }
  return verified;
}

export function calculateCampaignRoomScore(params: {
  roomId: number;
  elapsedSeconds: number;
  hintsUsed: number;
  mistakes: number;
}): number {
  const spec = CAMPAIGN_ROOM_SPECS[params.roomId];
  if (!spec) {
    throw new Error(`Invalid room ID: ${params.roomId}`);
  }
  const safeElapsed = Math.min(86_400, Math.max(1, Math.round(params.elapsedSeconds)));
  const safeHints = Math.min(3, Math.max(0, Math.round(params.hintsUsed)));
  const safeMistakes = Math.min(50, Math.max(0, Math.round(params.mistakes)));

  const speedBonus = Math.max(0, (spec.parSeconds - safeElapsed) * 2);
  const hintPenalty = safeHints * 75;
  const mistakePenalty = safeMistakes * 40;
  return Math.max(250, spec.basePoints + speedBonus - hintPenalty - mistakePenalty);
}

export function computeServerAchievements(
  completed: Record<number, ServerRoomCompletionRecord>,
  readIntelIds: string[],
  latestSolve?: { roomId: number; elapsedSeconds: number; hintsUsed: number; mistakes: number }
): string[] {
  const unlocked = new Set<string>();

  if (completed[1]) unlocked.add('first_breach');
  if (completed[2] && completed[2].hintsUsed === 0) unlocked.add('hash_whisperer');
  if (completed[4]) unlocked.add('packet_surgeon');
  if ([1, 2, 3, 4, 5].every((id) => Boolean(completed[id]))) unlocked.add('perimeter_architect');
  if (completed[7]) unlocked.add('shadowban_slayer');
  if (latestSolve?.roomId === 8 && latestSolve.mistakes === 0) unlocked.add('containment_commander');
  if (completed[9]) unlocked.add('least_privilege');
  if (completed[10]) unlocked.add('apt_hunter');

  const zeroHintRooms = Object.values(completed).filter((r) => r.hintsUsed === 0).length;
  if (zeroHintRooms >= 5) unlocked.add('ghost_protocol');

  const anySub45 = Object.values(completed).some((r) => r.bestTimeSeconds < 45);
  if (anySub45 || (latestSolve && latestSolve.elapsedSeconds < 45)) unlocked.add('speedrunner');
  if (readIntelIds.length >= 5) unlocked.add('threat_analyst');
  if (Object.keys(completed).length === 10) unlocked.add('grand_escape');

  return Array.from(unlocked);
}

// --- Real IPv4 CIDR Utilities for Room 03 ---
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

// Authoritative Server-Side Room 03 Firewall ACL Definitions & Probes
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

// --- Simulated SQL Injection Parser for Room 05 ---
// Evaluates common valid SQL injection authentication-bypass patterns against:
// SELECT id, role FROM users WHERE username = '<input>' AND status = 'active'
const ACTIVE_SANDBOX_USERS = new Set(['admin', 'j.miller', 's.patel', 'svc_audit']);

export function isValidSimulatedSqlBypass(rawInput: string): boolean {
  const input = rawInput.slice(0, 200).trim();
  if (!input.includes("'")) return false;

  const quoteIdx = input.indexOf("'");
  const beforeQuote = input.slice(0, quoteIdx).trim().toLowerCase();
  const afterQuote = input.slice(quoteIdx + 1).trim();
  if (!afterQuote) return false;

  // 1. Comment-based bypass targeting an active account (e.g. admin'-- , admin' -- , admin'# , admin'/*)
  if (ACTIVE_SANDBOX_USERS.has(beforeQuote) && /^(--|#|\/\*)/.test(afterQuote)) {
    return true;
  }

  // 2. Boolean OR tautology after closing quote:
  // Examples: ' OR '1'='1, ' OR 1=1 --, ' OR TRUE --, ' OR 'a'='a, ' OR 2>1 --, ' OR 1 --, ' || 1=1 --
  const orMatch = /^(?:or|\|\|)\s+(.+)$/i.exec(afterQuote);
  if (orMatch) {
    const expr = orMatch[1].replace(/(--|#|\/\*).*$/, '').trim();
    if (/^true\b/i.test(expr)) return true;
    if (/^1\b/.test(expr) && !/^1\s*=\s*0/i.test(expr)) return true;
    if (/^not\s+false\b/i.test(expr)) return true;

    // Equality tautology: 'x'='x' or '1'='1 (handles unclosed trailing quote absorbed by outer SQL string)
    const strEq = /^'([^']*)'\s*=\s*'([^']*)'?/.exec(expr);
    if (strEq && strEq[1] === strEq[2]) return true;

    // Numeric comparison tautology: 1=1, 2=2, 2>1, 1<2, 1!=0, 1<>2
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

  // 3. UNION SELECT injection after closing quote (e.g. ' UNION SELECT 1, 'admin' --)
  if (/^union\s+(all\s+)?select\s+/i.test(afterQuote)) {
    return true;
  }

  return false;
}

// Authoritative full 64-hex SHA-256 digests for Room 06 and Room 10
export const ROOM6_TRUSTED_SHA256 =
  '7c4a8d09ca3762af61e59520943dc264e3b81f04d2a79c5601b4e8f239a6d0c1';
export const ROOM10_TAMPERED_SHA256 =
  '9f8e7d6c5b4a3210e4d3c2b1a09f8e7d6c5b4a3210f1e2d3c4b5a69788796a5b';

function hasExactStringSet(raw: unknown, expected: string[]): boolean {
  if (!Array.isArray(raw)) return false;
  const cleaned = raw.filter((v): v is string => typeof v === 'string');
  if (cleaned.length !== raw.length || cleaned.length !== expected.length) return false;
  const unique = new Set(cleaned);
  return unique.size === expected.length && expected.every((id) => unique.has(id));
}

function hasExactNumberSet(raw: unknown, expected: number[]): boolean {
  if (!Array.isArray(raw)) return false;
  const cleaned = raw.filter((v): v is number => typeof v === 'number' && Number.isInteger(v));
  if (cleaned.length !== raw.length || cleaned.length !== expected.length) return false;
  const unique = new Set(cleaned);
  return unique.size === expected.length && expected.every((id) => unique.has(id));
}

export function verifyCampaignRoomSolution(
  roomId: number,
  rawSolution: unknown
): { valid: boolean; reason?: string } {
  if (!CAMPAIGN_ROOM_SPECS[roomId]) {
    return { valid: false, reason: 'Invalid campaign room ID.' };
  }
  if (!rawSolution || typeof rawSolution !== 'object' || Array.isArray(rawSolution)) {
    return { valid: false, reason: 'A valid puzzle solution payload is required for verification.' };
  }

  const sol = rawSolution as Record<string, unknown>;

  switch (roomId) {
    case 1: {
      const verdicts = sol.verdicts;
      if (!verdicts || typeof verdicts !== 'object' || Array.isArray(verdicts)) {
        return { valid: false, reason: 'Email classifications are missing.' };
      }
      const v = verdicts as Record<string, unknown>;
      const validClassification =
        v['mail-1'] === 'phishing' &&
        v['mail-2'] === 'safe' &&
        v['mail-3'] === 'phishing' &&
        v['mail-4'] === 'phishing';
      if (!validClassification) {
        return { valid: false, reason: 'One or more email classifications are inaccurate.' };
      }
      const domain = typeof sol.isolatedDomain === 'string' ? sol.isolatedDomain.trim().toLowerCase() : '';
      if (domain !== 'rnicrosoft-sso.com') {
        return { valid: false, reason: 'Extracted SSO lookalike domain is incorrect.' };
      }
      return { valid: true };
    }

    case 2: {
      const pw = typeof sol.duplicatePassword === 'string' ? sol.duplicatePassword.trim().toLowerCase() : '';
      if (pw !== 'password') {
        return { valid: false, reason: 'Compromised shared password is incorrect.' };
      }
      if (sol.algorithm !== 'argon2id' && sol.algorithm !== 'bcrypt') {
        return { valid: false, reason: 'Selected password hashing algorithm does not meet policy (use Argon2id or bcrypt).' };
      }
      if (sol.perUserSalt !== true) {
        return { valid: false, reason: 'Unique per-user cryptographic salting must be enabled.' };
      }

      if (sol.algorithm === 'bcrypt') {
        const bcryptCost = Number(sol.bcryptCost ?? sol.workFactor);
        if (!Number.isInteger(bcryptCost) || bcryptCost < 12 || bcryptCost > 18) {
          return {
            valid: false,
            reason: 'bcrypt requires an integer logarithmic cost factor between 12 and 18 (e.g., 12–14).',
          };
        }
        return { valid: true };
      }

      // Argon2id uses independent memory cost (MiB), iterations (t), and parallelism (p) — never bcrypt workFactor!
      const memMiB = Number(sol.argon2MemoryMiB);
      const iterations = Number(sol.argon2Iterations);
      const parallelism = Number(sol.argon2Parallelism);
      if (!Number.isFinite(memMiB) || !Number.isFinite(iterations) || !Number.isFinite(parallelism)) {
        return {
          valid: false,
          reason:
            'Argon2id requires independent memory cost (MiB), iteration count, and parallelism parameters (not a bcrypt cost factor).',
        };
      }
      const meetsOwaspProfile =
        (memMiB >= 19 && iterations >= 2) ||
        (memMiB >= 46 && iterations >= 1);
      if (memMiB < 19 || memMiB > 1024 || !meetsOwaspProfile) {
        return {
          valid: false,
          reason:
            'Argon2id parameters are below OWASP baseline (require at least 19 MiB memory with >= 2 iterations, or >= 46 MiB with >= 1 iteration).',
        };
      }
      if (!Number.isInteger(iterations) || iterations < 1 || iterations > 20) {
        return { valid: false, reason: 'Argon2id iteration count must be an integer between 1 and 20.' };
      }
      if (!Number.isInteger(parallelism) || parallelism < 1 || parallelism > 16) {
        return { valid: false, reason: 'Argon2id parallelism must be an integer between 1 and 16.' };
      }
      return { valid: true };
    }

    case 3: {
      if (!Array.isArray(sol.rules) || sol.rules.length < 2 || sol.rules.length > 5) {
        return { valid: false, reason: 'Firewall ACL submission must contain valid policy rules.' };
      }
      const seen = new Set<string>();
      const normalized: { id: string; action: 'ALLOW' | 'DENY'; def: Room3RuleDef }[] = [];
      for (const item of sol.rules) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) {
          return { valid: false, reason: 'Malformed firewall rule entry.' };
        }
        const rec = item as Record<string, unknown>;
        const id = typeof rec.id === 'string' ? rec.id : '';
        const action = rec.action;
        const def = ROOM3_RULE_DEFS[id];
        if (!def || seen.has(id) || (action !== 'ALLOW' && action !== 'DENY')) {
          return { valid: false, reason: 'Invalid or duplicate firewall rule configuration.' };
        }
        seen.add(id);
        normalized.push({ id, action, def });
      }

      // First-match evaluation ending with implicit DENY ANY ANY
      const allPass = ROOM3_PROBES.every((probe) => {
        const matched = normalized.find((rule) => matchesFirewallRule(rule.def, probe));
        const actual = matched ? matched.action : 'DENY';
        return actual === probe.expectedAction;
      });
      if (!allPass) {
        return {
          valid: false,
          reason: 'Firewall ACL ordering or actions failed traffic simulation checks (check CIDR, protocol, port, and rule order).',
        };
      }
      return { valid: true };
    }

    case 4: {
      if (!hasExactNumberSet(sol.flaggedFrameIds, [5, 6])) {
        return { valid: false, reason: 'Flagged packet frames do not match the conflicting ARP reply (#5) and cleartext HTTP frame (#6).' };
      }
      const key = typeof sol.overrideKey === 'string' ? sol.overrideKey.trim().toUpperCase() : '';
      if (key !== 'GATE-7492') {
        return { valid: false, reason: 'Leaked override key is incorrect.' };
      }
      return { valid: true };
    }

    case 5: {
      const exploit = typeof sol.exploitPayload === 'string' ? sol.exploitPayload.slice(0, 200) : '';
      if (!isValidSimulatedSqlBypass(exploit)) {
        return { valid: false, reason: 'SQL injection reproduction payload did not bypass the simulated login query.' };
      }
      if (sol.selectedPatch !== 'prepared' && sol.selectedPatch !== 'named_params') {
        return {
          valid: false,
          reason: 'A parameterized query implementation (positional prepared statement or named bound parameters) is required as the primary fix.',
        };
      }
      return { valid: true };
    }

    case 6: {
      const actions = sol.actions;
      if (!actions || typeof actions !== 'object' || Array.isArray(actions)) {
        return { valid: false, reason: 'Tunnel capture actions are missing.' };
      }
      const a = actions as Record<string, unknown>;
      if (a.A !== 'reject_cert' || a.B !== 'quarantine_dns' || a.C !== 'pin_trust') {
        return { valid: false, reason: 'One or more capture response actions are incorrect.' };
      }
      const cleanPin = typeof sol.pinPrefix === 'string' ? sol.pinPrefix.trim().toLowerCase().replace(/:/g, '') : '';
      if (
        cleanPin.length < 8 ||
        cleanPin.length > 64 ||
        !/^[0-9a-f]+$/.test(cleanPin) ||
        !ROOM6_TRUSTED_SHA256.startsWith(cleanPin)
      ) {
        return { valid: false, reason: 'SHA-256 certificate fingerprint prefix is incorrect (provide 8–64 hex chars of Capture C).' };
      }
      return { valid: true };
    }

    case 7: {
      if (!hasExactStringSet(sol.revokedIds, ['sess-2', 'sess-3'])) {
        return { valid: false, reason: 'Revoked session selection does not match the two compromised sessions.' };
      }
      const validJwtPolicy = sol.jwtPolicy === 'strict_hs256' || sol.jwtPolicy === 'strict_rs256_es256';
      if (!validJwtPolicy) {
        return {
          valid: false,
          reason: 'An explicit JWT algorithm allowlist (RS256/ES256 JWKS or strict HS256) with claim validation is required.',
        };
      }
      if (sol.validateClaims !== true) {
        return { valid: false, reason: 'JWT claim validation (iss, aud, exp) must be explicitly enforced.' };
      }
      if (sol.mfaPolicy !== 'fido2_webauthn') {
        return {
          valid: false,
          reason: 'Phishing-resistant FIDO2/WebAuthn MFA is required (number-matching push mitigates fatigue but remains phishable via AiTM).',
        };
      }
      if (sol.rotateCredentials !== true) {
        return {
          valid: false,
          reason: 'Refresh token invalidation and credential rotation for compromised accounts must be explicitly enabled.',
        };
      }
      return { valid: true };
    }

    case 8: {
      if (!hasExactStringSet(sol.isolatedIds, ['ws04', 'jump02', 'fs01', 'dc01'])) {
        return {
          valid: false,
          reason: 'Isolated host selection must include all 4 compromised hosts without taking Web-DMZ or Backup-NAS offline.',
        };
      }
      if (sol.shadowCmd !== 'vssadmin') {
        return { valid: false, reason: 'Selected shadow-copy deletion binary is incorrect.' };
      }
      if (sol.preserveEvidence !== true || sol.validateBackups !== true) {
        return {
          valid: false,
          reason: 'Forensic evidence preservation and immutable backup validation must both be explicitly enabled before recovery.',
        };
      }
      return { valid: true };
    }

    case 9: {
      if (
        sol.blockLinkLocal !== true ||
        sol.imdsVersion !== 'v2' ||
        sol.iamAction !== 's3_get' ||
        sol.iamResource !== 'specific_bucket'
      ) {
        return { valid: false, reason: 'SSRF egress hardening, IMDSv2, and least-privilege IAM checks failed.' };
      }
      if (sol.revokeCompromisedCreds !== true) {
        return {
          valid: false,
          reason: 'Active temporary IAM credentials (ASIA...LEAKED) must be explicitly revoked and CloudTrail audited.',
        };
      }
      return { valid: true };
    }

    case 10: {
      const hashPrefix = typeof sol.hashPrefix === 'string' ? sol.hashPrefix.trim().toLowerCase() : '';
      const c2Domain = typeof sol.c2Domain === 'string' ? sol.c2Domain.trim().toLowerCase() : '';
      const hashMatches =
        hashPrefix.length >= 6 &&
        hashPrefix.length <= 64 &&
        /^[0-9a-f]+$/.test(hashPrefix) &&
        ROOM10_TAMPERED_SHA256.startsWith(hashPrefix);

      if (
        sol.selectedArtifact !== 'auth-helper-2.4.1.tgz' ||
        !hashMatches ||
        c2Domain !== 'exfil-vault.badc2.net' ||
        sol.sinkholeEnabled !== true
      ) {
        return { valid: false, reason: 'Supply-chain artifact, SHA-256 prefix, C2 domain, or DNS sinkhole verification failed.' };
      }
      if (sol.rotatePipelineSecrets !== true || sol.rebuildAffectedDeployments !== true) {
        return {
          valid: false,
          reason: 'DNS sinkholing alone is insufficient: explicitly rotate compromised CI/CD & runtime credentials and rebuild affected deployments from verified provenance.',
        };
      }
      return { valid: true };
    }

    default:
      return { valid: false, reason: 'Unsupported room ID.' };
  }
}
