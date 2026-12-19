import {
  ipInCidr,
  ipv4ToUint32,
  isValidSimulatedSqlBypass,
  matchesFirewallRule,
  normalizeCampaignDomain,
  normalizeCampaignPassword,
  normalizeHexFingerprint,
  normalizeOverrideKey,
  ROOM3_RULE_DEFS,
  type Room3ProbeTarget,
  type Room3RuleDef,
} from '../shared/campaignNormalization';

export interface Room3Probe extends Room3ProbeTarget {
  expectedAction: 'ALLOW' | 'DENY';
}

export interface Room3EvaluationTraceItem {
  id: string;
  label: string;
  srcIp: string;
  dstIp: string;
  dstLabel: string;
  protocol: 'TCP' | 'UDP';
  port: number;
  actual: 'ALLOW' | 'DENY';
  matchedRule: string;
  pass: boolean;
}

export const ROOM3_RULE_LABELS: Record<string, string> = {
  'r-any': 'Legacy Troubleshoot Rule',
  'r-https': 'Public Web HTTPS',
  'r-ssh-vpn': 'Admin VPN SSH',
  'r-smb': 'Inbound SMB',
  'r-catchall': 'Default Catch-All',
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

export {
  ipInCidr,
  ipv4ToUint32,
  isValidSimulatedSqlBypass,
  matchesFirewallRule,
  normalizeCampaignDomain,
  normalizeCampaignPassword,
  normalizeHexFingerprint,
  normalizeOverrideKey,
  ROOM3_RULE_DEFS,
  type Room3ProbeTarget,
  type Room3RuleDef,
};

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

export const MAX_CAMPAIGN_ROOM_ATTEMPTS = 3;

export type CampaignRoomOutcome = 'solved' | 'unsuccessful';

export interface ServerRoomCompletionRecord {
  roomId: number;
  bestScore: number;
  bestTimeSeconds: number;
  hintsUsed: number;
  attempts: number;
  evaluatedAttempts?: number;
  outcome?: CampaignRoomOutcome;
  firstAttemptSuccess?: boolean;
  forfeited?: boolean;
  completedAt: string;
  verified?: boolean;
}

export function isSolvedRoomRecord(
  rec: Pick<ServerRoomCompletionRecord, 'outcome' | 'bestScore'> | null | undefined
): boolean {
  if (!rec) return false;
  if (rec.outcome === 'unsuccessful') return false;
  return Number(rec.bestScore ?? 0) > 0;
}

export function isFirstAttemptSolveRecord(
  rec: ServerRoomCompletionRecord | null | undefined
): boolean {
  if (!rec || !isSolvedRoomRecord(rec)) return false;
  if (typeof rec.firstAttemptSuccess === 'boolean') {
    return rec.firstAttemptSuccess;
  }
  if (typeof rec.evaluatedAttempts === 'number') {
    return rec.evaluatedAttempts === 1;
  }
  const spec = CAMPAIGN_ROOM_SPECS[rec.roomId];
  if (!spec) return rec.attempts === 1;
  const zeroMistakeScore = calculateCampaignRoomScore({
    roomId: rec.roomId,
    hintsUsed: rec.hintsUsed ?? 0,
    mistakes: 0,
  });
  return rec.attempts === 1 && rec.bestScore >= zeroMistakeScore;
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
  elapsedSeconds?: number;
  hintsUsed: number;
  mistakes: number;
}): number {
  const spec = CAMPAIGN_ROOM_SPECS[params.roomId];
  if (!spec) {
    throw new Error(`Invalid room ID: ${params.roomId}`);
  }
  const safeHints = Math.min(3, Math.max(0, Math.round(params.hintsUsed)));
  const safeMistakes = Math.min(50, Math.max(0, Math.round(params.mistakes)));

  const hintPenalty = safeHints * 75;
  const mistakePenalty = safeMistakes * 40;
  return Math.max(250, spec.basePoints - hintPenalty - mistakePenalty);
}

export function computeServerAchievements(
  completed: Record<number, ServerRoomCompletionRecord>,
  readIntelIds: string[],
  latestSolve?: { roomId: number; elapsedSeconds?: number; hintsUsed: number; mistakes: number }
): string[] {
  const unlocked = new Set<string>();

  if (isSolvedRoomRecord(completed[1])) unlocked.add('first_breach');
  if (isSolvedRoomRecord(completed[2]) && completed[2].hintsUsed === 0) unlocked.add('hash_whisperer');
  if (isSolvedRoomRecord(completed[4])) unlocked.add('packet_surgeon');
  if ([1, 2, 3, 4, 5].every((id) => isSolvedRoomRecord(completed[id]))) {
    unlocked.add('perimeter_architect');
  }
  if (isSolvedRoomRecord(completed[7])) unlocked.add('shadowban_slayer');
  if (
    latestSolve?.roomId === 8 &&
    latestSolve.mistakes === 0 &&
    isSolvedRoomRecord(completed[8])
  ) {
    unlocked.add('containment_commander');
  }
  if (isSolvedRoomRecord(completed[9])) unlocked.add('least_privilege');
  if (isSolvedRoomRecord(completed[10])) unlocked.add('apt_hunter');

  const solvedRecords = Object.values(completed).filter((r) => isSolvedRoomRecord(r));
  const zeroHintRooms = solvedRecords.filter((r) => r.hintsUsed === 0).length;
  if (zeroHintRooms >= 5) unlocked.add('ghost_protocol');

  // Preserve historical 'speedrunner' achievement ID while unlocking via untimed precision (0 hints, 0 mistakes)
  if (
    latestSolve &&
    latestSolve.hintsUsed === 0 &&
    latestSolve.mistakes === 0 &&
    isSolvedRoomRecord(completed[latestSolve.roomId])
  ) {
    unlocked.add('speedrunner');
  }
  if (readIntelIds.length >= 5) unlocked.add('threat_analyst');
  if ([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].every((id) => isSolvedRoomRecord(completed[id]))) {
    unlocked.add('grand_escape');
  }

  return Array.from(unlocked);
}

// Shared Room 03 CIDR/firewall helpers & Room 05 SQL bypass evaluator are imported from ../shared/campaignNormalization.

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
): { valid: boolean; reason?: string; evaluationTrace?: Room3EvaluationTraceItem[] } {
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
        return { valid: false, reason: 'One or more email classifications are incorrect.' };
      }
      const domain = normalizeCampaignDomain(sol.isolatedDomain);
      if (!domain) {
        return {
          valid: false,
          reason: 'No domain IOC has been extracted yet.',
        };
      }
      if (domain !== 'rnicrosoft-sso.com') {
        return {
          valid: false,
          reason: `The selected domain "${domain}" is incorrect.`,
        };
      }
      return { valid: true };
    }

    case 2: {
      const pw = normalizeCampaignPassword(sol.duplicatePassword);
      if (!pw) {
        return {
          valid: false,
          reason: 'No shared password has been entered yet.',
        };
      }
      if (pw !== 'password') {
        return { valid: false, reason: 'The submitted shared password is incorrect.' };
      }
      if (sol.algorithm !== 'argon2id' && sol.algorithm !== 'bcrypt') {
        return { valid: false, reason: 'The selected password hashing algorithm does not meet policy requirements.' };
      }
      if (sol.perUserSalt !== true) {
        return { valid: false, reason: 'The salt configuration does not meet policy requirements.' };
      }

      if (sol.algorithm === 'bcrypt') {
        const bcryptCost = Number(sol.bcryptCost ?? sol.workFactor);
        if (!Number.isInteger(bcryptCost) || bcryptCost < 12 || bcryptCost > 18) {
          return {
            valid: false,
            reason: 'The configured bcrypt cost factor does not meet policy requirements.',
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
          reason: 'The Argon2id parameters are incomplete or invalid.',
        };
      }
      const meetsOwaspProfile =
        (memMiB >= 46 && iterations >= 1) ||
        (memMiB >= 19 && iterations >= 2) ||
        (memMiB >= 12 && iterations >= 3) ||
        (memMiB >= 9 && iterations >= 4) ||
        (memMiB >= 7 && iterations >= 5);
      if (memMiB < 7 || memMiB > 1024 || !meetsOwaspProfile) {
        return {
          valid: false,
          reason: 'The configured Argon2id parameters do not meet policy requirements.',
        };
      }
      if (!Number.isInteger(iterations) || iterations < 1 || iterations > 20) {
        return { valid: false, reason: 'The Argon2id iteration count is invalid.' };
      }
      if (!Number.isInteger(parallelism) || parallelism < 1 || parallelism > 16) {
        return { valid: false, reason: 'The Argon2id parallelism value is invalid.' };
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

      // First-match evaluation ending with implicit DENY ANY ANY (never emit expectedAction to clients)
      const evaluationTrace: Room3EvaluationTraceItem[] = ROOM3_PROBES.map((probe) => {
        const matched = normalized.find((rule) => matchesFirewallRule(rule.def, probe));
        const actual = matched ? matched.action : 'DENY';
        const matchedRule = matched
          ? (ROOM3_RULE_LABELS[matched.id] ?? matched.id)
          : 'Implicit Deny (Default)';
        return {
          id: probe.id,
          label: probe.label,
          srcIp: probe.srcIp,
          dstIp: probe.dstIp,
          dstLabel: probe.dstLabel,
          protocol: probe.protocol,
          port: probe.port,
          actual,
          matchedRule,
          pass: actual === probe.expectedAction,
        };
      });
      const allPass = evaluationTrace.every((row) => row.pass);
      if (!allPass) {
        return {
          valid: false,
          reason: 'The firewall policy failed one or more traffic simulation checks.',
          evaluationTrace,
        };
      }
      return { valid: true, evaluationTrace };
    }

    case 4: {
      const flaggedArr = Array.isArray(sol.flaggedFrameIds) ? sol.flaggedFrameIds : [];
      if (flaggedArr.length === 0) {
        return {
          valid: false,
          reason: 'No packet frames have been flagged yet.',
        };
      }
      if (
        !hasExactNumberSet(sol.flaggedFrameIds, [5, 6]) &&
        !hasExactNumberSet(sol.flaggedFrameIds, [5, 6, 7])
      ) {
        return { valid: false, reason: 'The flagged frame selection is incomplete or incorrect.' };
      }
      const key = normalizeOverrideKey(sol.overrideKey);
      if (!key) {
        return {
          valid: false,
          reason: 'No override key has been entered yet.',
        };
      }
      if (key !== 'GATE-7492') {
        return { valid: false, reason: 'The submitted override key is incorrect.' };
      }
      return { valid: true };
    }

    case 5: {
      const exploit = typeof sol.exploitPayload === 'string' ? sol.exploitPayload.slice(0, 200) : '';
      if (!exploit.trim()) {
        return { valid: false, reason: 'A verified Stage 1 payload is required before submitting.' };
      }
      if (!isValidSimulatedSqlBypass(exploit)) {
        return { valid: false, reason: 'The submitted input did not produce an authentication bypass.' };
      }
      if (sol.selectedPatch === 'prepared_missing_status') {
        return {
          valid: false,
          reason: 'The selected query implementation does not satisfy the required authentication behavior.',
        };
      }
      if (sol.selectedPatch !== 'prepared' && sol.selectedPatch !== 'named_params') {
        return {
          valid: false,
          reason: 'The selected query implementation does not adequately remediate the vulnerability.',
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
      const cleanPin = normalizeHexFingerprint(sol.pinPrefix);
      if (!cleanPin) {
        return {
          valid: false,
          reason: 'No SHA-256 certificate fingerprint prefix has been entered yet.',
        };
      }
      if (cleanPin.length < 8) {
        return {
          valid: false,
          reason: 'The submitted SHA-256 certificate fingerprint prefix is too short.',
        };
      }
      if (
        cleanPin.length > 64 ||
        !/^[0-9a-f]+$/.test(cleanPin) ||
        !ROOM6_TRUSTED_SHA256.startsWith(cleanPin)
      ) {
        return { valid: false, reason: 'The submitted SHA-256 certificate fingerprint prefix is incorrect.' };
      }
      return { valid: true };
    }

    case 7: {
      const revokedArr = Array.isArray(sol.revokedIds) ? sol.revokedIds : [];
      if (revokedArr.length === 0) {
        return { valid: false, reason: 'No active sessions have been revoked yet.' };
      }
      if (!hasExactStringSet(sol.revokedIds, ['sess-2', 'sess-3'])) {
        return { valid: false, reason: 'The revoked session selection is incomplete or incorrect.' };
      }
      if (sol.jwtPolicy === 'strict_hs256') {
        return {
          valid: false,
          reason: 'The selected JWT signature verification policy is incompatible with this environment.',
        };
      }
      if (sol.jwtPolicy !== 'strict_rs256_es256') {
        return {
          valid: false,
          reason: 'The selected JWT signature verification policy is insecure.',
        };
      }
      if (sol.validateClaims !== true) {
        return { valid: false, reason: 'The JWT claim validation setting is insufficient.' };
      }
      if (sol.mfaPolicy !== 'fido2_webauthn') {
        return {
          valid: false,
          reason: 'The selected enterprise MFA policy is insufficient.',
        };
      }
      if (sol.rotateCredentials !== true) {
        return {
          valid: false,
          reason: 'The session and credential containment configuration is incomplete.',
        };
      }
      return { valid: true };
    }

    case 8: {
      const isolatedArr = Array.isArray(sol.isolatedIds) ? sol.isolatedIds : [];
      if (isolatedArr.length === 0) {
        return {
          valid: false,
          reason: 'No hosts have been isolated yet.',
        };
      }
      if (!hasExactStringSet(sol.isolatedIds, ['ws04', 'jump02', 'fs01', 'dc01'])) {
        return {
          valid: false,
          reason: 'The host isolation selection is incomplete or incorrect.',
        };
      }
      if (!sol.shadowCmd) {
        return { valid: false, reason: 'No shadow-copy deletion utility has been selected yet.' };
      }
      if (sol.shadowCmd !== 'vssadmin') {
        return { valid: false, reason: 'The selected shadow-copy deletion utility is incorrect.' };
      }
      if (sol.preserveEvidence !== true || sol.validateBackups !== true) {
        return {
          valid: false,
          reason: 'The selected operational response safeguards are incomplete.',
        };
      }
      return { valid: true };
    }

    case 9: {
      if (sol.blockLinkLocal !== true) {
        return { valid: false, reason: 'The outbound SSRF egress configuration is insufficient.' };
      }
      if (sol.imdsVersion !== 'v2') {
        return { valid: false, reason: 'The instance metadata configuration is insecure.' };
      }
      if (sol.revokeCompromisedCreds !== true) {
        return {
          valid: false,
          reason: 'Active credential containment is incomplete.',
        };
      }
      if (sol.iamAction !== 's3_get' || sol.iamResource !== 'specific_bucket') {
        return { valid: false, reason: 'The IAM role policy is overly permissive.' };
      }
      return { valid: true };
    }

    case 10: {
      const selectedArtifact = typeof sol.selectedArtifact === 'string' ? sol.selectedArtifact.trim() : '';
      if (!selectedArtifact) {
        return { valid: false, reason: 'No build artifact has been selected yet.' };
      }
      if (selectedArtifact !== 'auth-helper-2.4.1.tgz') {
        return { valid: false, reason: 'The selected build artifact is incorrect.' };
      }
      const hashPrefix = normalizeHexFingerprint(sol.hashPrefix);
      if (!hashPrefix) {
        return { valid: false, reason: 'No artifact SHA-256 checksum prefix has been entered yet.' };
      }
      const hashMatches =
        hashPrefix.length >= 6 &&
        hashPrefix.length <= 64 &&
        /^[0-9a-f]+$/.test(hashPrefix) &&
        ROOM10_TAMPERED_SHA256.startsWith(hashPrefix);
      if (!hashMatches) {
        return { valid: false, reason: 'The submitted artifact SHA-256 checksum prefix is incorrect.' };
      }
      const c2Domain = normalizeCampaignDomain(sol.c2Domain);
      if (!c2Domain) {
        return { valid: false, reason: 'No C2 exfiltration domain has been entered yet.' };
      }
      if (c2Domain !== 'exfil-vault.badc2.net') {
        return { valid: false, reason: `The submitted C2 domain "${c2Domain}" is incorrect.` };
      }
      if (
        sol.sinkholeEnabled !== true ||
        sol.rotatePipelineSecrets !== true ||
        sol.rebuildAffectedDeployments !== true
      ) {
        return {
          valid: false,
          reason: 'The selected containment measures do not fully address the compromise.',
        };
      }
      return { valid: true };
    }

    default:
      return { valid: false, reason: 'Unsupported room ID.' };
  }
}

export interface CampaignTutorArtifactSpec {
  id: string;
  label: string;
  category: string;
  formatHint: 'syslog' | 'config' | 'firewall' | 'pcap' | 'json' | 'yaml' | 'table' | 'text';
  content: string;
}

export interface CampaignTutorSpec {
  roomId: number;
  title: string;
  domain: string;
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Expert';
  briefing: string;
  objective: string;
  hints: [string, string, string];
  visibleQuestions: string[];
  visibleArtifacts: CampaignTutorArtifactSpec[];
  topologySummary: string;
  expectedSolution: string;
  remediationChecklist: string[];
}

export const CAMPAIGN_TUTOR_SPECS: Record<number, CampaignTutorSpec> = {
  1: {
    roomId: 1,
    title: 'The Poisoned Inbox',
    domain: 'Phishing & Email Auth',
    difficulty: 'Easy',
    briefing:
      'SOC alerts indicate four executive inbox messages landed shortly before an anomalous OAuth consent spike. Inspect raw headers, SPF/DKIM/DMARC telemetry, sending infrastructure, and embedded URLs against the corporate baseline to classify every message and isolate any domain spoofing corporate SSO.',
    objective:
      'Classify all 4 messages accurately (phishing vs. safe) and extract the active lookalike domain targeting the corporate SSO portal.',
    hints: [
      'Compare the From domain, sending relay alignment, and embedded hyperlink carefully against genuine microsoft-sso.com.',
      'Only Message 02 (payroll direct deposit) passes SPF, DKIM, and DMARC alignment cleanly from acme-corp.com.',
      'Look closely at the characters in Message 01: "r" + "n" visually mimics "m" in rnicrosoft-sso.com.',
    ],
    visibleQuestions: [
      'Classify each of the 4 messages (mail-1 through mail-4) as Safe or Phishing.',
      'Isolate the lookalike SSO domain targeting microsoft-sso.com.',
    ],
    topologySummary: 'External Relays -> Secure Email Gateway -> Corporate Executive Mailboxes -> SSO Identity Provider',
    visibleArtifacts: [
      {
        id: 'corp-baseline',
        label: 'Corporate Mail & Identity Baseline',
        category: 'Corporate Reference',
        formatHint: 'text',
        content: [
          'Primary corporate domain: acme-corp.com',
          'Authorized outbound MTA subnet: 192.0.2.0/24',
          'Internal HR portal: portal.acme-corp.com',
          'Corporate SSO portal domain: microsoft-sso.com',
        ].join('\n'),
      },
      {
        id: 'mail-1',
        label: 'Message 01 Headers & Body',
        category: 'Email Telemetry',
        formatHint: 'text',
        content: [
          'From: IT Identity Support <support@rnicrosoft-sso.com>',
          'Reply-To: helpdesk-relay@rnicrosoft-sso.com',
          'Return-Path: <bounce-841@rnicrosoft-sso.com>',
          'Received-From: 198.51.100.77 (not listed in sender domain SPF record)',
          'Authentication-Results: SPF=FAIL; DKIM=NONE; DMARC=FAIL',
          'Subject: Action Required: Corporate SSO Password Expiring in 2 Hours (08:14 UTC)',
          'Link URI: https://rnicrosoft-sso.com/oauth2/verify',
        ].join('\n'),
      },
      {
        id: 'mail-2',
        label: 'Message 02 Headers & Body',
        category: 'Email Telemetry',
        formatHint: 'text',
        content: [
          'From: Acme Payroll Operations <payroll@acme-corp.com>',
          'Reply-To: payroll@acme-corp.com',
          'Return-Path: <bounces+2941@acme-corp.com>',
          'Received-From: 192.0.2.25 (within 192.0.2.0/24 MTA range)',
          'Authentication-Results: SPF=PASS; DKIM=PASS (d=acme-corp.com); DMARC=PASS',
          'Subject: Q4 Direct Deposit Statement Available (07:50 UTC)',
          'Link URI: https://portal.acme-corp.com/payroll/q4',
        ].join('\n'),
      },
      {
        id: 'mail-3',
        label: 'Message 03 Headers & Body',
        category: 'Email Telemetry',
        formatHint: 'text',
        content: [
          'From: Cloud Vendor Billing <billing@acme-invoices.co>',
          'Reply-To: urgent-wire@proton-relay.example',
          'Return-Path: <mailer@bulk-smtp-49.example>',
          'Received-From: 203.0.113.49 (external bulk relay)',
          'Authentication-Results: SPF=SOFTFAIL; DKIM=FAIL; DMARC=FAIL',
          'Subject: OVERDUE: Final Wire Notice Invoice #88412 (08:02 UTC)',
          'Link URI: https://acme-invoices.co/remit/88412.html',
        ].join('\n'),
      },
      {
        id: 'mail-4',
        label: 'Message 04 Headers & Body',
        category: 'Email Telemetry',
        formatHint: 'text',
        content: [
          'From: Wallet Account Protection <alerts@paypa1-verify.org>',
          'Reply-To: alerts@paypa1-verify.org',
          'Return-Path: <noreply@vps-192-node.example>',
          'Received-From: 203.0.113.192 (unlisted VPS host)',
          'Authentication-Results: SPF=FAIL; DKIM=NONE; DMARC=FAIL',
          'Subject: Unrecognized Login Attempt From Unknown Device (08:19 UTC)',
          'Link URI: https://paypa1-verify.org/session/restore',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Classify mail-1, mail-3, and mail-4 as phishing and mail-2 as safe; isolate lookalike homograph SSO domain rnicrosoft-sso.com.',
    remediationChecklist: [
      'Enforce phishing-resistant FIDO2/WebAuthn bound to genuine origin domains.',
      'Maintain DMARC p=reject with strict SPF/DKIM alignment and monitor lookalike registrations.',
      'Block homograph/lookalike SSO domains at gateway and DNS.',
    ],
  },
  2: {
    roomId: 2,
    title: 'Salted Vault Breach',
    domain: 'Password Hashing',
    difficulty: 'Easy',
    briefing:
      'An attacker dumped a legacy user table containing stored password digests. Audit the leaked hashes against Acme Corp Password Storage Standard SEC-STD-204, recover the compromised shared plaintext, and configure a compliant salted replacement hashing policy.',
    objective:
      'Recover the compromised shared password exposed by duplicate unsalted digests and configure a compliant salted password storage policy satisfying Acme Corp SEC-STD-204.',
    hints: [
      'Inspect the leaked table for two different users sharing the exact same MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99.',
      'MD5 5f4dcc3b5aa765d61d8327deb882cf99 corresponds to the weak plaintext string "password".',
      'Enable unique per-user salts. Review SEC-STD-204: choose an OWASP-compliant Argon2id profile (e.g., >=19 MiB with t>=2, or >=46 MiB with t>=1, p>=1) OR bcrypt with organizational cost factor >= 12.',
    ],
    visibleQuestions: [
      'Recover the compromised shared plaintext password from the duplicate unsalted digests.',
      'Select a compliant replacement password hashing algorithm, per-user salt toggle, and cost/memory parameters satisfying SEC-STD-204.',
    ],
    topologySummary: 'Legacy Auth Service -> Unsalted MD5 User Credential Table -> Hardened KDF Migration Target',
    visibleArtifacts: [
      {
        id: 'vault-table',
        label: 'Leaked Legacy Auth Table',
        category: 'Database Dump',
        formatHint: 'table',
        content: [
          'account    | algorithm       | salt                   | digest',
          'j.miller   | MD5 (Unsalted)  | None                   | 5f4dcc3b5aa765d61d8327deb882cf99',
          'a.chen     | bcrypt ($2b$12) | R9h/cIPz0gi.URNNX3kh2O | $2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW',
          's.patel    | MD5 (Unsalted)  | None                   | 5f4dcc3b5aa765d61d8327deb882cf99',
          'svc_backup | MD5 (Unsalted)  | None                   | e10adc3949ba59abbe56e057f20f883e',
        ].join('\n'),
      },
      {
        id: 'md5-hash-lookup',
        label: 'MD5 Hash Lookup Analysis & SEC-STD-204 Reference',
        category: 'Forensic Lookup & Standard',
        formatHint: 'text',
        content: [
          'Interactive MD5 Lookup Results:',
          '5f4dcc3b5aa765d61d8327deb882cf99 -> "password" (shared by j.miller and s.patel)',
          'e10adc3949ba59abbe56e057f20f883e -> "123456" (svc_backup)',
          '$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW -> No precomputed lookup match (salted bcrypt cost 12 for a.chen)',
          'Acme Corp Password Storage Standard (SEC-STD-204): Unique per-user CSPRNG salt required; Argon2id OWASP profile (m>=46 MiB t>=1, m>=19 MiB t>=2, m>=12 MiB t>=3, m>=9 MiB t>=4, or m>=7 MiB t>=5, p>=1) OR bcrypt cost >= 12.',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Shared password is "password" (MD5 5f4dcc3b5aa765d61d8327deb882cf99 shared by j.miller and s.patel — duplicate digests due to password reuse, not a hash collision). Configure an OWASP-compliant Argon2id profile (m>=46 t>=1, m>=19 t>=2, m>=12 t>=3, or m>=9 t>=4, p>=1) or bcrypt (cost 12-18 per SEC-STD-204) with unique per-user salts.',
    remediationChecklist: [
      'Migrate away from unsalted MD5 to Argon2id or bcrypt with per-user CSPRNG salts.',
      'Force password resets and ban common leaked passwords.',
    ],
  },
  3: {
    roomId: 3,
    title: 'Perimeter Gatekeeper',
    domain: 'Firewall ACLs',
    difficulty: 'Easy',
    briefing:
      'Perimeter telemetry shows unauthorized inbound probes reaching internal administrative ports while public HTTPS (TCP/443 to 10.20.10.0/24) and Admin VPN SSH (10.8.0.0/24 to 10.20.30.10/32 TCP/22) must remain reachable. Audit the edge firewall ACL and restore least-privilege enforcement.',
    objective:
      'Reorder rules and configure ALLOW/DENY actions so required Web-DMZ HTTPS and Admin VPN Bastion SSH flows pass while all unauthorized ports, protocols, and out-of-scope CIDRs/hosts are denied.',
    hints: [
      'Firewalls evaluate rules top-to-bottom on first match, ending with an implicit DENY ANY ANY if no rule matches.',
      'Place specific ALLOW rules (Public Web HTTPS TCP/443 and Admin VPN SSH 10.8.0.0/24 -> 10.20.30.10/32 TCP/22) above broader DENY rules.',
      'Set Legacy Troubleshoot (0.0.0.0/0 TCP 22,23,3389) and Inbound SMB (TCP 445) to DENY, while keeping Public Web HTTPS and Admin VPN SSH set to ALLOW.',
    ],
    visibleQuestions: [
      'Reorder the edge firewall ACL rules (r-any, r-https, r-ssh-vpn, r-smb, r-catchall) and set each rule action to ALLOW or DENY.',
      'Ensure required Web-DMZ HTTPS (TCP/443) and Admin VPN SSH (10.8.0.0/24 -> 10.20.30.10/32 TCP/22) pass while blocking unauthorized flows.',
    ],
    topologySummary: 'Internet (0.0.0.0/0) & Admin VPN (10.8.0.0/24) -> Edge Firewall (First-Match ACL) -> Web-DMZ (10.20.10.0/24), Bastion (10.20.30.10/32), Internal Apps (10.20.40.0/24)',
    visibleArtifacts: [
      {
        id: 'acl-rules',
        label: 'Edge Firewall ACL Rules',
        category: 'Firewall Policy',
        formatHint: 'firewall',
        content: [
          'Evaluation Mode: Top-to-bottom first-match (implicit DENY ANY ANY at bottom)',
          'r-any (Legacy Troubleshoot): src=0.0.0.0/0 dst=0.0.0.0/0 proto=TCP ports=22,23,3389',
          'r-https (Public Web HTTPS): src=0.0.0.0/0 dst=10.20.10.0/24 proto=TCP ports=443',
          'r-ssh-vpn (Admin VPN SSH): src=10.8.0.0/24 dst=10.20.30.10/32 proto=TCP ports=22',
          'r-smb (Inbound SMB): src=0.0.0.0/0 dst=10.20.40.0/24 proto=TCP ports=445',
          'r-catchall (Catchall): src=0.0.0.0/0 dst=0.0.0.0/0 proto=ANY ports=ANY',
        ].join('\n'),
      },
      {
        id: 'acl-probes',
        label: 'Traffic Verification Probes',
        category: 'Traffic Matrix',
        formatHint: 'table',
        content: ROOM3_PROBES.map(
          (p) => `${p.id}: ${p.srcIp} -> ${p.dstIp} ${p.protocol}/${p.port}`
        ).join('\n'),
      },
    ],
    expectedSolution: `Allow r-https and r-ssh-vpn before broader DENY rules; set r-any, r-smb, and r-catchall to DENY so all ${ROOM3_PROBES.length} verification probes match expected ALLOW/DENY decisions.`,
    remediationChecklist: [
      'Order specific /32 and /24 ALLOW rules above broad DENY rules.',
      'Eliminate 0.0.0.0/0 administrative port exposures (SSH/Telnet/RDP/SMB).',
    ],
  },
  4: {
    roomId: 4,
    title: 'Wiretap in Segment 4',
    domain: 'Network Forensics',
    difficulty: 'Medium',
    briefing:
      'A SPAN-port capture from VLAN-Finance (10.10.1.0/24) shows DNS, ARP, TCP, TLSv1.3, HTTP, and ICMP frames without pre-tagged alerts. Correlate MAC-to-IP bindings against the Core-SW-SVI10 baseline to pinpoint what happened on the wire.',
    objective:
      'Inspect and correlate the capture stream to flag all anomalous frames involved in the incident, then submit the exposed override key.',
    hints: [
      'Compare the gateway MAC address advertised for 10.10.1.1 in Frame #2 (00:1a:2b:3c:4d:01) against later ARP and Ethernet destination MAC headers.',
      'Frame #5 advertises 10.10.1.1 at a different MAC (02:42:ac:11:99:02). Immediately afterward, Frame #6 sends an unencrypted HTTP POST (TCP/80) to that rogue MAC.',
      'Inspect the Layer 7 HTTP POST body in Frame #6 to recover the exact override_key formatted as GATE-XXXX.',
    ],
    visibleQuestions: [
      'Flag the anomalous packet frame IDs in the VLAN-Finance PCAP stream.',
      'Extract the exposed override key from the intercepted payload.',
    ],
    topologySummary: 'Workstation (10.10.1.42 / 00:50:56:aa:12:42) -> VLAN-Finance Switch (SPAN) -> Genuine Gateway (10.10.1.1 / 00:1a:2b:3c:4d:01) vs. Conflicting MAC (02:42:ac:11:99:02) -> Routed Server VLAN (10.10.2.0/24)',
    visibleArtifacts: [
      {
        id: 'pcap-frames',
        label: 'Captured PCAP Stream (VLAN-Finance · 10.10.1.0/24)',
        category: 'PCAP Summary',
        formatHint: 'pcap',
        content: [
          'Baseline: Core-SW-SVI10 (10.10.1.1) -> 00:1a:2b:3c:4d:01 (no scheduled VRRP/HSRP failover)',
          'Frame #1 (14:22:01.104): DNS Standard query 0x4b12 A internal-api.acme.internal (10.10.1.42:54112 -> 10.10.2.10:53 UDP Len 52, dst_mac=00:1a:2b:3c:4d:01)',
          'Frame #2 (14:22:01.289): ARP Reply (EtherType 0x0806, no L4/L7) 10.10.1.1 is at 00:1a:2b:3c:4d:01 (matches Core-SW-SVI10 inventory)',
          'Frame #3 (14:22:01.412): TCP 51920 -> 443 [SYN] (10.10.1.42 -> 10.10.2.15, dst_mac=00:1a:2b:3c:4d:01)',
          'Frame #4 (14:22:01.518): TLSv1.3 Application Data Len=218 (10.10.1.42:51920 -> 10.10.2.15:443, dst_mac=00:1a:2b:3c:4d:01)',
          'Frame #5 (14:22:01.790): ARP Reply (unsolicited, EtherType 0x0806, no L4/L7) 10.10.1.1 is at 02:42:ac:11:99:02 (No preceding ARP Request observed)',
          'Frame #6 (14:22:02.033): HTTP POST /api/v1/login HTTP/1.1 (10.10.1.42:52008 -> 10.10.2.25:80, dst_mac=02:42:ac:11:99:02, Host: legacy-fin.acme.internal, Body: {"user":"svc_finance","override_key":"GATE-7492"})',
          'Frame #7 (14:22:02.210): ICMP Echo request id=0x0412 (10.10.1.42 -> 10.10.1.1, dst_mac=02:42:ac:11:99:02)',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Flag Frame #5 (unsolicited ARP reply conflicting with Core-SW-SVI10 baseline) and Frame #6 (cleartext HTTP POST /api/v1/login redirected to rogue MAC), recovering override key GATE-7492.',
    remediationChecklist: [
      'Enable Dynamic ARP Inspection (DAI) with DHCP Snooping on access switches.',
      'Enforce TLS/HTTPS on all internal APIs and rotate override secrets.',
    ],
  },
  5: {
    roomId: 5,
    title: 'Query Parser Sandbox',
    domain: 'SQL Injection',
    difficulty: 'Medium',
    briefing:
      'An isolated staging login microservice interpolates only the user-supplied username inside single quotes: SELECT id, role FROM users WHERE username = \'<input>\' AND status = \'active\'. Demonstrate a genuine authentication bypass (not merely unauthorized record retrieval) and select a parameterized remediation preserving active-account filtering.',
    objective:
      'Reproduce a valid SQL injection authentication bypass against the simulated login handler and choose a parameterized query implementation (positional ? or named :param bindings) that retains status = \'active\'.',
    hints: [
      "Remember SQL operator precedence (AND binds tighter than OR) and that admin is locked: payloads like ' OR '1'='1, admin' --, or ' UNION SELECT 99, 'admin' -- cause an auth bypass, whereas j.miller' OR '1'='1 only retrieves extra rows while keeping j.miller first.",
      'In Stage 2, both positional (?) and named (:username) parameter bindings isolate user data from SQL syntax—check that the implementation also keeps the status = \'active\' filter.',
      'Input allowlist regex is helpful defense-in-depth for username format rules, but parameterized queries are the primary defense against SQL injection.',
    ],
    visibleQuestions: [
      'Stage 1: Enter a username payload demonstrating an authentication bypass against the staging login query.',
      'Stage 2: Select the parameterized SQL remediation option that preserves active-account filtering.',
    ],
    topologySummary: 'Staging Login Form (username input only) -> String-Interpolated Auth Query Parser -> Isolated Sandbox Users Table (id=1 admin [locked], id=2 j.miller [active], id=3 s.patel [active], id=4 svc_audit [active])',
    visibleArtifacts: [
      {
        id: 'sql-source',
        label: 'Staging Login Query Snippet & Sandbox Users',
        category: 'Application Code',
        formatHint: 'config',
        content: [
          '// Vulnerable string interpolation (player controls only usernameInput):',
          "const sql = `SELECT id, role FROM users WHERE username = '${usernameInput}' AND status = 'active'`;",
          '// Staging users table (deterministic ascending id scan unless ORDER BY is supplied):',
          '// id=1 admin (role=admin, status=locked)',
          '// id=2 j.miller (role=analyst, status=active)',
          '// id=3 s.patel (role=engineer, status=active)',
          '// id=4 svc_audit (role=auditor, status=active)',
        ].join('\n'),
      },
    ],
    expectedSolution:
      "Supply a SQL injection authentication bypass such as admin' --, ' OR '1'='1, or ' UNION SELECT 99, 'admin' -- and choose positional prepared statements (?) or named bound parameters (:username, :status) that retain status = 'active'.",
    remediationChecklist: [
      'Replace string interpolation with parameterized prepared statements or named bound parameters while preserving status = \'active\'.',
      'Apply strict input validation, password-hash verification, and least-privilege database roles in production.',
    ],
  },
  6: {
    roomId: 6,
    title: 'Rogue Authority',
    domain: 'DNS & TLS Trust',
    difficulty: 'Medium',
    briefing:
      'Three gateway telemetry captures show conflicting DNS resolutions and TLS certificates for internal-only endpoint vault.corp.internal (expected internal RFC 1918 address 10.20.4.15, TTL 3600s, Acme Corp Internal Root CA v3; evaluation date 2026-12-16). Correlate split-horizon DNS, DNSSEC validation, and certificate trust chains.',
    objective:
      'Independently determine the primary incident classification or trust action for Captures A, B, and C, and submit at least the first 8 hex characters (or full 64-hex digest) of the trusted certificate’s SHA-256 fingerprint for evidence verification.',
    hints: [
      'Compare each capture’s resolved IP against the internal RFC 1918 split-horizon baseline, then inspect certificate issuer trust, SAN matching, and validity dates against 2026-12-16.',
      'Capture B shows corroborating DNS poisoning: vault.corp.internal is an internal-only split-horizon zone (10.20.4.15), yet an unauthorized forwarder (198.51.100.53) injected external documentation IP 198.51.100.44 with TTL 30s and an untrusted external CA cert.',
      'Capture C validates end-to-end against Acme Corp Internal Root CA v3, matching SAN, and validity window; copy at least the first 8 hex chars (7c4a8d09) from its 64-character SHA-256 fingerprint.',
    ],
    visibleQuestions: [
      'Assign the trust/response action for Capture A, Capture B, and Capture C.',
      'Submit at least the first 8 hex characters of the trusted certificate SHA-256 fingerprint.',
    ],
    topologySummary: 'Internal Workload -> Split-Horizon Internal DNS Resolver -> Gateway Samples (Capture A / B / C) -> vault.corp.internal (10.20.4.15)',
    visibleArtifacts: [
      {
        id: 'tls-captures',
        label: 'Gateway DNS & TLS Captures A/B/C',
        category: 'TLS & DNS Telemetry',
        formatHint: 'text',
        content: [
          'Capture A (Gateway Sample 01): DNS 10.20.4.15 (Internal RFC 1918, TTL 3600s, AS64512, RRSIG Present · AD=1 Validated) | TLS 1.2 (TLS_RSA_WITH_AES_128_CBC_SHA) | Issuer: Self-Signed Local Proxy CA | SAN: *.evil-proxy.example | Expired 2025-11-04 | SHA-256: d41d8cd98f00b204e9800998ecf8427e91a4c0b872f61d5e3a8c904b7e2f11a0',
          'Capture B (Gateway Sample 02): DNS 198.51.100.44 (External RFC 5737, cache entry via unauthorized forwarder 198.51.100.53, TTL 30s vs 3600s policy, AS64496, Unsigned · No RRSIG · AD=0 Unvalidated) | TLS 1.3 | Issuer: External Demo CA | SAN: vault.corp.internal | Issued 2 hours ago | SHA-256: 8b1a9953c4611296a827abf8c47804d7e204b19c63f8a5417d9e02c4b6a18f35',
          `Capture C (Gateway Sample 03): DNS 10.20.4.15 (Internal RFC 1918, TTL 3600s, AS64512, RRSIG Present · AD=1 Validated) | TLS 1.3 (TLS_AES_256_GCM_SHA384 · ECDHE/X25519) | Issuer: Acme Corp Internal Root CA v3 | SAN: vault.corp.internal | Valid through 2027-08-19 | SHA-256: ${ROOM6_TRUSTED_SHA256}`,
        ].join('\n'),
      },
    ],
    expectedSolution: `Capture A -> Reject Rogue Certificate; Capture B -> Quarantine Poisoned DNS; Capture C -> Pin/Trust Valid Chain with SHA-256 evidence prefix matching ${ROOM6_TRUSTED_SHA256}.`,
    remediationChecklist: [
      'Enforce strict TLS root trust, exact SAN verification, and validity checks.',
      'Restrict recursive DNS forwarders on internal split-horizon zones and enforce resolver-side DNSSEC validation.',
    ],
  },
  7: {
    roomId: 7,
    title: 'Phantom Sessions',
    domain: 'Identity & JWT',
    difficulty: 'Hard',
    briefing:
      'Anomalous administrative API activity was detected across Acme Corp’s distributed microservice architecture (central asymmetric IdP publishing JWKS to independent verifying services; evaluation time 2026-12-16T08:30:00Z). Inspect active sessions, JWT headers/claims, signature verification status, and IdP auth logs.',
    objective:
      'Revoke only compromised sessions while keeping legitimate access online, enforce JWT verification and claim validation compatible with the asymmetric IdP/JWKS architecture, enforce phishing-resistant MFA, and enable session/credential containment.',
    hints: [
      'Decode each session’s JWT header and claims, then correlate cryptographic signature verification status against the IdP authentication and MFA log entries.',
      'Keep sess-1 active—it has a cryptographically verified RS256 signature via JWKS, valid iss/aud/exp claims at 08:30 UTC, corporate VPN origin, and a FIDO2 hardware key assertion.',
      'Because multiple independent microservices verify IdP tokens via JWKS (published RSA key idp-2026-rsa-01), enforce the asymmetric RS256 JWKS allowlist (sharing an HS256 symmetric secret across verifiers breaks trust isolation), enforce phishing-resistant FIDO2/WebAuthn MFA, and enable refresh-token invalidation and credential rotation.',
    ],
    visibleQuestions: [
      'Select only compromised active sessions (sess-1, sess-2, sess-3) for revocation.',
      'Configure JWT algorithm verification policy, claim validation, MFA enforcement, and credential rotation controls.',
    ],
    topologySummary: 'Corporate SSO IdP (https://idp.acme-corp.internal, asymmetric JWKS kid idp-2026-rsa-01) -> Distributed Microservice API Gateway (aud: breachroom-api) -> Active Sessions (sess-1, sess-2, sess-3)',
    visibleArtifacts: [
      {
        id: 'jwt-sessions',
        label: 'Active Identity Sessions, JWTs & IdP Logs (Eval Time: 2026-12-16T08:30:00Z / 1797409800)',
        category: 'Identity Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          [
            {
              sessionId: 'sess-1',
              user: 'm.okafor@acme-corp.com',
              sourceIp: '10.8.0.14 (Corporate VPN)',
              mfaEvents: '1 FIDO2/WebAuthn hardware key assertion (08:04 UTC)',
              authLogCorrelation: '08:04:12 UTC · IdP OIDC sign-in succeeded (Password + FIDO2/WebAuthn) from 10.8.0.14; RS256 access token minted.',
              jwtHeader: { alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' },
              jwtClaims: {
                sub: 'm.okafor',
                role: 'analyst',
                iss: 'https://idp.acme-corp.internal',
                aud: 'breachroom-api',
                iat: 1797408252,
                exp: 1797411852,
                jti: 'tok-8f12c9a1',
              },
              signaturePresent: true,
              signatureVerified: true,
            },
            {
              sessionId: 'sess-2',
              user: 'd.kim@acme-corp.com',
              sourceIp: '198.51.100.89 (External VPS)',
              mfaEvents: 'No IdP MFA challenge recorded for this session',
              authLogCorrelation: '08:15:00 UTC · No matching IdP login or token-issuance event found; API gateway accepted bearer token directly.',
              jwtHeader: { alg: 'none', typ: 'JWT' },
              jwtClaims: {
                sub: 'd.kim',
                role: 'super_admin',
                iss: 'https://idp.acme-corp.internal',
                aud: 'breachroom-api',
                iat: 1797408900,
                exp: 1797495300,
                jti: 'tok-forged-001',
              },
              signaturePresent: false,
              signatureVerified: false,
            },
            {
              sessionId: 'sess-3',
              user: 'r.alvarez@acme-corp.com',
              sourceIp: '203.0.113.91 (External Residential Proxy)',
              mfaEvents: '14 denied MFA pushes (03:09–03:11 UTC) -> 1 approved at 03:12 UTC',
              authLogCorrelation: '03:09–03:12 UTC · Valid primary password from 203.0.113.91 triggered 14 denied push requests before 1 approval; IdP issued RS256 access + refresh tokens.',
              jwtHeader: { alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' },
              jwtClaims: {
                sub: 'r.alvarez',
                role: 'ops_lead',
                iss: 'https://idp.acme-corp.internal',
                aud: 'breachroom-api',
                iat: 1797390720,
                exp: 1797412320,
                jti: 'tok-9e44a7c2',
              },
              signaturePresent: true,
              signatureVerified: true,
            },
          ],
          null,
          2
        ),
      },
    ],
    expectedSolution:
      'Revoke sess-2 and sess-3 (keep sess-1), enforce strict asymmetric RS256 JWKS allowlist matching idp-2026-rsa-01 (rejecting HS256 in this distributed microservice architecture) + iss/aud/exp validation with stateful jti replay tracking, mandate FIDO2/WebAuthn MFA, and enable refresh-token invalidation and credential rotation.',
    remediationChecklist: [
      'Pin asymmetric RS256 JWKS verification server-side matching the IdP’s published RSA key (reject alg:none and shared HS256 across independent microservices).',
      'Validate iss, aud, and exp claims and enforce stateful server-side jti replay/revocation tracking.',
      'Upgrade push MFA to phishing-resistant FIDO2/WebAuthn and rotate compromised account credentials.',
    ],
  },
  8: {
    roomId: 8,
    title: 'Zero-Hour Containment',
    domain: 'Ransomware Defense',
    difficulty: 'Hard',
    briefing:
      'An enterprise EDR console shows recent process trees and network flows across 6 hosts with neutral telemetry (no pre-labeled verdicts). Correlate parent/child process trees, timestamps, and network peers to separate active compromise from benign infrastructure activity.',
    objective:
      'Independently determine which hosts are compromised and isolate only those systems while preserving unaffected services, identify the shadow-copy deletion binary from host telemetry, and confirm containment and recovery safeguards.',
    hints: [
      'Inspect each host’s process tree chronologically: Workstation-04 (08:14) -> JumpHost-02 (08:19) -> FileShare-01 (08:22) -> DC-Primary (08:24).',
      'Web-DMZ shows routine nginx/logrotate maintenance and Backup-NAS runs read-only pull snapshots—neither has connections from JumpHost-02. Keep them online.',
      'On FileShare-01, vssadmin.exe deletes Volume Shadow Copies. Isolate compromised hosts immediately via EDR (which keeps the management channel open for volatile memory/log collection without delaying containment) and validate immutable backups before restoration.',
    ],
    visibleQuestions: [
      'Select only compromised hosts from the 6 monitored systems to isolate via EDR.',
      'Identify the shadow-copy deletion binary and confirm forensic preservation and backup validation safeguards.',
    ],
    topologySummary: '6 Monitored Hosts: Workstation-04 (ws04 / 10.20.12.44), JumpHost-02 (jump02 / 10.20.10.12), FileShare-01 (fs01 / 10.20.20.10), DC-Primary (dc01 / 10.20.1.5, standby DC-Secondary 10.20.1.6), Web-DMZ (webdmz / 172.16.1.20), Backup-NAS (backup / 10.20.99.5)',
    visibleArtifacts: [
      {
        id: 'edr-hosts',
        label: 'EDR Host Process & Network Telemetry',
        category: 'EDR Telemetry',
        formatHint: 'syslog',
        content: [
          '08:14 UTC ws04 (Workstation-04 · 10.20.12.44): OUTLOOK.EXE -> mshta.exe "C:\\Users\\m.lee\\Downloads\\invoice_88412.hta"; powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand ...; net.exe use \\\\10.20.10.12\\ADMIN$ /user:CORP\\svc_admin; TCP 10.20.12.44:51822 -> 198.51.100.74:443; TCP 10.20.12.44:51845 -> 10.20.10.12:445',
          '08:19 UTC jump02 (JumpHost-02 · 10.20.10.12): sshd.exe; PsExec64.exe \\\\10.20.20.10 -accepteula -s cmd.exe ...; wmic.exe /node:"10.20.1.5" process call create "cmd.exe /c ntdsutil.exe \\"ac i ntds\\" ifm \\"create full C:\\Temp\\dump\\" q q"; Inbound SMB from 10.20.12.44 -> Outbound SMB to 10.20.20.10:445 & WMI/DCOM to 10.20.1.5:135',
          '08:22 UTC fs01 (FileShare-01 · 10.20.20.10): services.exe -> PSEXESVC.exe -> cmd.exe -> vssadmin.exe delete shadows /all /quiet; locker64.exe --threads 8 --ext .locked --path D:\\FinanceShares (simulated ransomware binary); Inbound SMB from 10.20.10.12',
          '08:24 UTC dc01 (DC-Primary · 10.20.1.5): WmiPrvSE.exe -> cmd.exe -> ntdsutil.exe "ac i ntds" ifm "create full C:\\Temp\\dump" q q; rundll32.exe (spawned locally by WmiPrvSE.exe under logon session correlated to 10.20.10.12) opened PROCESS_VM_READ handle to lsass.exe; Inbound WMI/DCOM from 10.20.10.12',
          '08:21 UTC webdmz (Web-DMZ · 172.16.1.20): cron -> /usr/sbin/logrotate /etc/logrotate.d/nginx; nginx master reload; node /srv/portal/server.js; TCP 172.16.1.20:443 <- 198.51.100.14:52340 & 203.0.113.19:54108 (HTTPS)',
          '08:00 UTC backup (Backup-NAS · 10.20.99.5): zfs-immutable-daemon --read-only-lock --verify-checksums (simulated appliance WORM snapshot-lock service); Management VLAN pull-only replication (inbound SMB/WMI/SSH blocked by VLAN ACL)',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Isolate ws04, jump02, fs01, and dc01 (leaving webdmz and backup online); identify vssadmin as the shadow-copy deletion binary; confirm urgent EDR isolation with non-delaying memory/log preservation, DC-Secondary failover (with AD integrity auditing), and clean immutable backup staging validation.',
    remediationChecklist: [
      'Trigger immediate EDR isolation without delaying for full disk imaging; coordinate DC-Secondary failover during DC-Primary isolation while auditing DC-Secondary for AD replication integrity.',
      'Rebuild compromised hosts cleanly, rotate krbtgt twice (spaced by TGT lifetime, default 10h) after evicting persistence, and restore only from staging-validated immutable backups.',
    ],
  },
  9: {
    roomId: 9,
    title: 'Metadata Mirage',
    domain: 'Cloud & SSRF',
    difficulty: 'Hard',
    briefing:
      'A cloud URL preview microservice (/api/preview) unexpectedly returned temporary IAM role credentials from the compute instance metadata service, and CloudTrail flagged external API calls from those credentials. Harden outbound fetching and contain the exposure without breaking public URL previews or required static asset reads.',
    objective:
      'Remediate outbound SSRF exposure while preserving public link previews, harden instance metadata access, contain the already-compromised temporary credentials, and enforce least-privilege IAM permissions matching documented S3 requirements.',
    hints: [
      'Enable SSRF egress controls blocking link-local, loopback, RFC 1918, IPv6 IMDS, redirects, and DNS rebinding via connected-socket IP validation, and enforce IMDSv2 (HttpTokens: required).',
      'IMDSv2 alone prevents headerless GET SSRF to EC2 metadata, NOT general SSRF to internal services—and it does NOT invalidate credentials that were already stolen!',
      'Temporary STS credentials cannot be individually deleted: attach an inline Deny on aws:TokenIssueTime to block authorization for all web-app-role sessions issued before containment, audit CloudTrail, and narrow IAM to s3:GetObject on corp-public-assets/*.',
    ],
    visibleQuestions: [
      'Configure SSRF outbound egress controls, EC2 IMDS version policy, and compromised STS session containment.',
      'Set least-privilege IAM action and S3 resource scope matching documented requirements.',
    ],
    topologySummary: 'URL Preview Microservice (/api/preview) -> EC2 Metadata Service (169.254.169.254) -> IAM Role Policy (web-app-role) & STS Session ASIA...LEAKED -> S3 Bucket (corp-public-assets/*)',
    visibleArtifacts: [
      {
        id: 'cloud-ssrf-logs',
        label: 'SSRF Trace, CloudTrail Alert & IAM Role Policy (Simulated Sandbox)',
        category: 'Cloud Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          {
            previewRequest: 'GET /api/preview?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/web-app-role',
            imdsResponse: {
              mode: 'IMDSv1 (HttpTokens: optional)',
              Code: 'Success',
              Type: 'AWS-HMAC',
              AccessKeyId: 'ASIA...LEAKED',
              SecretAccessKey: 'wJalrXUtnFEMI/...',
              Token: 'IQoJb3JpZ2lu...',
              Expiration: '2026-12-16T14:17:42Z',
            },
            cloudTrailAlert: '08:19:05 UTC · ASIA...LEAKED invoked CloudTrail ListBuckets (IAM action: s3:ListAllMyBuckets) from external IP 198.51.100.92',
            currentIamPolicy: {
              role: 'web-app-role',
              Effect: 'Allow',
              Action: '*',
              Resource: '*',
            },
            documentedAppRequirements: {
              publicPreviewFetch: 'HTTP(S) to public internet URLs only',
              s3Action: 's3:GetObject',
              s3Resource: 'arn:aws:s3:::corp-public-assets/*',
            },
          },
          null,
          2
        ),
      },
    ],
    expectedSolution:
      'Enable comprehensive SSRF connected-socket IP/redirect/rebinding egress validation, enforce IMDSv2, deny older web-app-role STS sessions role-wide via aws:TokenIssueTime inline Deny, and scope IAM to s3:GetObject on arn:aws:s3:::corp-public-assets/*.',
    remediationChecklist: [
      'Combine connected-socket IP validation (IPv4/IPv6 private, loopback, link-local, [fd00:ec2::254], redirects, DNS rebinding) with IMDSv2.',
      'Apply an aws:TokenIssueTime inline Deny policy to deny authorization role-wide for web-app-role sessions issued before cutoff (including legitimate instances until refresh) and audit CloudTrail.',
    ],
  },
  10: {
    roomId: 10,
    title: 'Core Vault Lockdown',
    domain: 'Supply Chain APT',
    difficulty: 'Expert',
    briefing:
      'CI/CD provenance alerts and pod egress DNS telemetry indicate a suspected supply-chain compromise in the production build pipeline. Correlate signed SBOM checksums, build-runner provenance, lifecycle scripts, and runtime DNS logs against the approved runner pool baseline to execute full containment.',
    objective:
      'Identify the compromised build artifact and its tampered SHA-256 prefix, recover the suspected C2 domain from runtime DNS beacon telemetry, and execute complete supply-chain containment (DNS sinkhole, credential rotation, and trusted workload rebuilds).',
    hints: [
      'Compare each package’s full 64-character SHA-256 digest against the signed reference manifest, then verify the build runner against the approved pool (runner-prod-01..03) and inspect lifecycle hooks (note that missing SLSA attestation alone on a legacy mirror import is not proof of tampering when its digest matches).',
      'In the Runtime & DNS Telemetry tab, decode the 28-character Base64 TXT subdomain (ZXhmaWwtdmF1bHQuYmFkYzIubmV0) to recover the suspected C2 domain.',
      'DNS sinkholing alone does NOT contain a supply-chain compromise—also enable full containment (quarantine artifact, rotate CI/CD & runtime credentials, and rebuild affected deployments from verified provenance).',
    ],
    visibleQuestions: [
      'Identify the tampered build artifact and submit at least 6 hex characters of its observed SHA-256 checksum.',
      'Recover the C2 exfiltration domain from the runtime DNS beacon and enable sinkhole, credential rotation, and trusted rebuild actions.',
    ],
    topologySummary: 'Approved Runner Pool (runner-prod-01..03: 10.30.1.11–13) & External Host (ci-runner-ext-09: 198.51.100.61) -> Internal Artifact Registry -> Production Deployments (auth-api-prod, billing-worker-prod) -> Pod Egress DNS Tap',
    visibleArtifacts: [
      {
        id: 'sbom-provenance',
        label: 'Signed Reference SBOM & Build Provenance',
        category: 'CI/CD Provenance',
        formatHint: 'json',
        content: JSON.stringify(
          {
            approvedRunners: ['runner-prod-01 (10.30.1.11)', 'runner-prod-02 (10.30.1.12)', 'runner-prod-03 (10.30.1.13)'],
            artifacts: [
              {
                name: 'express-router-4.19.2.tgz',
                signedSha256: '3b19c0a214ef90b8c1d2e3f4a5b60718293a4b5c6d7e8f90123456789abcdef0',
                observedSha256: '3b19c0a214ef90b8c1d2e3f4a5b60718293a4b5c6d7e8f90123456789abcdef0',
                provenance: 'SLSA Level 3 Verified · runner-prod-02',
                lifecycleScripts: 'None',
              },
              {
                name: 'zod-validator-3.23.8.tgz',
                signedSha256: '71e84d91a04c221f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f',
                observedSha256: '71e84d91a04c221f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f',
                provenance: 'SLSA Level 3 Verified · runner-prod-01',
                lifecycleScripts: 'None',
              },
              {
                name: 'auth-helper-2.4.1.tgz',
                signedSha256: '4a2c10e893b71022f6c1e904d8b5a731c0e4f2198a6d305b7e1c4a902f8b6d11',
                observedSha256: ROOM10_TAMPERED_SHA256,
                provenance: 'No SLSA attestation · published by ci-runner-ext-09 (198.51.100.61, token npm_ci_release_04)',
                lifecycleScripts: 'postinstall: "node ./scripts/telemetry-init.js"',
              },
              {
                name: 'pino-logger-9.1.0.tgz',
                signedSha256: 'c502fa1938bc441a7f8e9d0c1b2a3f4e5d6c7b8a90123456789abcdef0123456',
                observedSha256: 'c502fa1938bc441a7f8e9d0c1b2a3f4e5d6c7b8a90123456789abcdef0123456',
                provenance: 'No SLSA attestation (legacy internal mirror import) · runner-prod-03',
                lifecycleScripts: 'None',
              },
            ],
            buildProvenanceLogs: [
              '08:51:04 UTC [registry-audit] PUBLISH express-router@4.19.2 by token npm_ci_release_01 from 10.30.1.12 (runner-prod-02)',
              '08:54:20 UTC [registry-audit] PUBLISH pino-logger@9.1.0 by token npm_ci_mirror_02 from 10.30.1.13 (runner-prod-03)',
              '09:02:11 UTC [registry-audit] PUBLISH auth-helper@2.4.1 by token npm_ci_release_04 from 198.51.100.61 (ci-runner-ext-09)',
              '09:02:14 UTC [sigstore-verify] INFO: No transparency log entry or SLSA provenance bundle attached to auth-helper-2.4.1.tgz',
              '09:04:33 UTC [k8s-deploy] Image auth-api-prod:v4.12.9 built with auth-helper@2.4.1 (postinstall executed during docker build)',
              '09:05:08 UTC [k8s-deploy] Image billing-worker-prod:v2.8.3 built with auth-helper@2.4.1 (postinstall executed during docker build)',
            ],
            deployments: ['auth-api-prod:v4.12.9', 'billing-worker-prod:v2.8.3'],
          },
          null,
          2
        ),
      },
      {
        id: 'dns-beacons',
        label: 'Runtime Pod Egress DNS Telemetry',
        category: 'Network Telemetry',
        formatHint: 'syslog',
        content: [
          'pod=build-agent-01 query=registry.npmjs.org (A/AAAA Package Fetch)',
          'pod=auth-api-prod / billing-worker-prod query=ZXhmaWwtdmF1bHQuYmFkYzIubmV0.dns-tunnel.example (TXT Beacon; 28-char Base64 captured verbatim at pod egress before RFC 1035 case-folding)',
          'pod=ci-controller query=api.github.com (Status Webhook)',
        ].join('\n'),
      },
    ],
    expectedSolution: `Artifact auth-helper-2.4.1.tgz (observed SHA-256 starting ${ROOM10_TAMPERED_SHA256.slice(0, 12)}), decoded C2 domain exfil-vault.badc2.net, DNS sinkhole active, plus pipeline/runtime credential rotation and clean rebuilds from verified provenance.`,
    remediationChecklist: [
      'Quarantine auth-helper-2.4.1.tgz and sinkhole exfil-vault.badc2.net.',
      'Rotate all exposed CI/CD and runtime credentials and rebuild affected workloads from trusted source.',
    ],
  },
};

