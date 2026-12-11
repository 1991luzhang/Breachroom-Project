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

// Authoritative Server-Side Room Puzzle Definitions & Verification
const ROOM3_RULE_DEFS: Record<string, { src: string; dst: string; port: string }> = {
  'r-any': { src: '0.0.0.0/0', dst: 'Any', port: '22,23,3389' },
  'r-https': { src: '0.0.0.0/0', dst: 'Web-DMZ', port: '443' },
  'r-ssh-vpn': { src: '10.8.0.0/24', dst: 'Bastion', port: '22' },
  'r-smb': { src: '0.0.0.0/0', dst: 'Internal', port: '445' },
  'r-catchall': { src: '0.0.0.0/0', dst: 'Any', port: 'ANY' },
};

const ROOM3_PROBES: readonly { srcIp: string; dstTarget: string; port: number; expectedAction: 'ALLOW' | 'DENY' }[] = [
  { srcIp: '198.51.100.14', dstTarget: 'Web-DMZ', port: 443, expectedAction: 'ALLOW' },
  { srcIp: '10.8.0.42', dstTarget: 'Bastion', port: 22, expectedAction: 'ALLOW' },
  { srcIp: '45.155.205.9', dstTarget: 'Bastion', port: 22, expectedAction: 'DENY' },
  { srcIp: '185.220.101.8', dstTarget: 'Any', port: 23, expectedAction: 'DENY' },
  { srcIp: '91.199.212.5', dstTarget: 'Internal', port: 445, expectedAction: 'DENY' },
  { srcIp: '203.0.113.77', dstTarget: 'Any', port: 3389, expectedAction: 'DENY' },
];

function matchesFirewallRule(
  def: { src: string; dst: string; port: string },
  probe: { srcIp: string; dstTarget: string; port: number }
): boolean {
  const srcMatch = def.src === '0.0.0.0/0' || (def.src === '10.8.0.0/24' && probe.srcIp.startsWith('10.8.0.'));
  const dstMatch = def.dst === 'Any' || def.dst === probe.dstTarget;
  const ports = def.port === 'ANY' ? null : def.port.split(',').map((p) => Number(p.trim()));
  const portMatch = ports === null || ports.includes(probe.port);
  return srcMatch && dstMatch && portMatch;
}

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
        return { valid: false, reason: 'Selected password hashing algorithm does not meet policy.' };
      }
      if (sol.perUserSalt !== true) {
        return { valid: false, reason: 'Per-user cryptographic salting must be enabled.' };
      }
      const workFactor = Number(sol.workFactor);
      if (!Number.isFinite(workFactor) || workFactor < 12 || workFactor > 31) {
        return { valid: false, reason: 'Work factor must be at least 12.' };
      }
      return { valid: true };
    }

    case 3: {
      if (!Array.isArray(sol.rules) || sol.rules.length !== 5) {
        return { valid: false, reason: 'Firewall ACL submission must contain all 5 rules.' };
      }
      const seen = new Set<string>();
      const normalized: { id: string; action: 'ALLOW' | 'DENY'; def: { src: string; dst: string; port: string } }[] = [];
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
      if (seen.size !== Object.keys(ROOM3_RULE_DEFS).length) {
        return { valid: false, reason: 'All firewall rules must be included.' };
      }
      const allPass = ROOM3_PROBES.every((probe) => {
        const matched = normalized.find((rule) => matchesFirewallRule(rule.def, probe));
        const actual = matched ? matched.action : 'DENY';
        return actual === probe.expectedAction;
      });
      if (!allPass) {
        return { valid: false, reason: 'Firewall ACL ordering or actions failed traffic simulation checks.' };
      }
      return { valid: true };
    }

    case 4: {
      if (!hasExactNumberSet(sol.flaggedFrameIds, [5, 6])) {
        return { valid: false, reason: 'Flagged packet frames do not match the compromised frames.' };
      }
      const key = typeof sol.overrideKey === 'string' ? sol.overrideKey.trim().toUpperCase() : '';
      if (key !== 'GATE-7492') {
        return { valid: false, reason: 'Leaked override key is incorrect.' };
      }
      return { valid: true };
    }

    case 5: {
      const exploit = typeof sol.exploitPayload === 'string' ? sol.exploitPayload.slice(0, 200) : '';
      if (!/'\s*or\s*('1'\s*=\s*'1'?|1\s*=\s*1)/i.test(exploit)) {
        return { valid: false, reason: 'SQL injection reproduction payload is invalid.' };
      }
      if (sol.selectedPatch !== 'prepared' || sol.strictValidation !== true) {
        return { valid: false, reason: 'Parameterized prepared statement and strict allowlist validation are required.' };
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
      const cleanPin = typeof sol.pinPrefix === 'string' ? sol.pinPrefix.trim().toLowerCase() : '';
      if (
        cleanPin.length < 8 ||
        cleanPin.length > 64 ||
        !'7c4a8d09ca3762af61e59520943dc264'.startsWith(cleanPin)
      ) {
        return { valid: false, reason: 'SHA-256 certificate pin prefix is incorrect.' };
      }
      return { valid: true };
    }

    case 7: {
      if (!hasExactStringSet(sol.revokedIds, ['sess-2', 'sess-3'])) {
        return { valid: false, reason: 'Revoked session selection does not match compromised sessions.' };
      }
      if (sol.jwtPolicy !== 'strict_hs256' || sol.mfaPolicy !== 'fido2_number') {
        return { valid: false, reason: 'JWT allowlist and FIDO2/number-matching MFA policies are required.' };
      }
      return { valid: true };
    }

    case 8: {
      if (!hasExactStringSet(sol.isolatedIds, ['ws04', 'jump02', 'fs01', 'dc01'])) {
        return { valid: false, reason: 'Isolated host selection does not match the active kill chain.' };
      }
      if (sol.shadowCmd !== 'vssadmin') {
        return { valid: false, reason: 'Selected shadow-copy deletion binary is incorrect.' };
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
        return { valid: false, reason: 'Cloud metadata and least-privilege IAM hardening checks failed.' };
      }
      return { valid: true };
    }

    case 10: {
      const hashPrefix = typeof sol.hashPrefix === 'string' ? sol.hashPrefix.trim().toLowerCase() : '';
      const c2Domain = typeof sol.c2Domain === 'string' ? sol.c2Domain.trim().toLowerCase() : '';
      if (
        sol.selectedArtifact !== 'auth-helper-2.4.1.tgz' ||
        hashPrefix !== '9f8e7d' ||
        c2Domain !== 'exfil-vault.badc2.net' ||
        sol.sinkholeEnabled !== true
      ) {
        return { valid: false, reason: 'Supply-chain containment parameters did not pass verification.' };
      }
      return { valid: true };
    }

    default:
      return { valid: false, reason: 'Unsupported room ID.' };
  }
}
