import {
  ipInCidr,
  ipv4ToUint32,
  isValidSimulatedSqlBypass,
  matchesFirewallRule,
  normalizeCampaignDomain,
  normalizeCampaignPassword,
  normalizeHexFingerprint,
  normalizeOverrideKey,
  ROOM3_PROBES,
  ROOM3_RULE_DEFS,
  type Room3Probe,
  type Room3RuleDef,
} from '../shared/campaignNormalization';

export {
  ipInCidr,
  ipv4ToUint32,
  isValidSimulatedSqlBypass,
  matchesFirewallRule,
  normalizeCampaignDomain,
  normalizeCampaignPassword,
  normalizeHexFingerprint,
  normalizeOverrideKey,
  ROOM3_PROBES,
  ROOM3_RULE_DEFS,
  type Room3Probe,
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
        return { valid: false, reason: 'One or more email classifications are inaccurate. Check SPF/DKIM/DMARC alignment, sending IP, and domain spelling.' };
      }
      const domain = normalizeCampaignDomain(sol.isolatedDomain);
      if (!domain) {
        return {
          valid: false,
          reason: 'All lures are flagged, but no domain IOC has been extracted yet. Open Message 01 and click "Extract Domain IOC" to capture the active SSO lookalike domain.',
        };
      }
      if (domain !== 'rnicrosoft-sso.com') {
        return {
          valid: false,
          reason: `All lures are flagged, but the selected domain "${domain}" is not the active SSO lookalike domain from Email #1. Select or extract the domain from Message 01.`,
        };
      }
      return { valid: true };
    }

    case 2: {
      const pw = normalizeCampaignPassword(sol.duplicatePassword);
      if (!pw) {
        return {
          valid: false,
          reason: 'Enter the cracked shared password found in the leaked unsalted MD5 hashes before rotating credentials.',
        };
      }
      if (pw !== 'password') {
        return { valid: false, reason: 'Compromised shared password is incorrect. Identify the reused weak password behind the identical MD5 hashes.' };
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
      const flaggedArr = Array.isArray(sol.flaggedFrameIds) ? sol.flaggedFrameIds : [];
      if (flaggedArr.length === 0) {
        return {
          valid: false,
          reason: 'No packet frames have been flagged yet. Flag both the conflicting ARP reply (#5) and the cleartext HTTP leak (#6).',
        };
      }
      if (!hasExactNumberSet(sol.flaggedFrameIds, [5, 6])) {
        return { valid: false, reason: 'Flagged packet frames do not match the conflicting ARP reply (#5) and cleartext HTTP frame (#6).' };
      }
      const key = normalizeOverrideKey(sol.overrideKey);
      if (!key) {
        return {
          valid: false,
          reason: 'Both anomalous frames are flagged, but the leaked override key has not been entered yet.',
        };
      }
      if (key !== 'GATE-7492') {
        return { valid: false, reason: 'Leaked override key is incorrect. Inspect the decoded payload of Frame #6.' };
      }
      return { valid: true };
    }

    case 5: {
      const exploit = typeof sol.exploitPayload === 'string' ? sol.exploitPayload.slice(0, 200) : '';
      if (!exploit.trim()) {
        return { valid: false, reason: 'A SQL injection reproduction payload is required before deploying the patch.' };
      }
      if (!isValidSimulatedSqlBypass(exploit)) {
        return { valid: false, reason: 'SQL injection reproduction payload did not bypass the simulated login query.' };
      }
      if (sol.selectedPatch === 'prepared_missing_status') {
        return {
          valid: false,
          reason:
            'Selected implementation binds parameters safely, but omits the required account-status filter from the original authentication query—allowing locked accounts to sign in.',
        };
      }
      if (sol.selectedPatch !== 'prepared' && sol.selectedPatch !== 'named_params') {
        return {
          valid: false,
          reason:
            'Selected implementation still interpolates or naively manipulates untrusted input inside SQL text rather than binding parameters strictly as data.',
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
          reason: 'Capture actions are correct, but no SHA-256 certificate fingerprint prefix has been entered yet.',
        };
      }
      if (cleanPin.length < 8) {
        return {
          valid: false,
          reason: 'SHA-256 certificate fingerprint prefix is too short (enter at least 8 hex characters from Capture C).',
        };
      }
      if (
        cleanPin.length > 64 ||
        !/^[0-9a-f]+$/.test(cleanPin) ||
        !ROOM6_TRUSTED_SHA256.startsWith(cleanPin)
      ) {
        return { valid: false, reason: 'SHA-256 certificate fingerprint prefix is incorrect (provide 8–64 hex chars of Capture C).' };
      }
      return { valid: true };
    }

    case 7: {
      const revokedArr = Array.isArray(sol.revokedIds) ? sol.revokedIds : [];
      if (revokedArr.length === 0) {
        return { valid: false, reason: 'No active sessions have been revoked yet. Revoke the two compromised sessions while keeping the legitimate session online.' };
      }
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
      const isolatedArr = Array.isArray(sol.isolatedIds) ? sol.isolatedIds : [];
      if (isolatedArr.length === 0) {
        return {
          valid: false,
          reason: 'No hosts have been isolated yet. Isolate all 4 compromised hosts while keeping Web-DMZ and Backup-NAS online.',
        };
      }
      if (!hasExactStringSet(sol.isolatedIds, ['ws04', 'jump02', 'fs01', 'dc01'])) {
        return {
          valid: false,
          reason: 'Isolated host selection must include all 4 compromised hosts without taking Web-DMZ or Backup-NAS offline.',
        };
      }
      if (!sol.shadowCmd) {
        return { valid: false, reason: 'Select the shadow-copy deletion binary observed in the telemetry before executing containment.' };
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
      const selectedArtifact = typeof sol.selectedArtifact === 'string' ? sol.selectedArtifact.trim() : '';
      if (!selectedArtifact) {
        return { valid: false, reason: 'No compromised build artifact has been selected yet. Select the tampered tarball from the SBOM.' };
      }
      if (selectedArtifact !== 'auth-helper-2.4.1.tgz') {
        return { valid: false, reason: 'Selected build artifact is incorrect. Identify the tarball with the mismatched SHA-256 digest.' };
      }
      const hashPrefix = normalizeHexFingerprint(sol.hashPrefix);
      if (!hashPrefix) {
        return { valid: false, reason: 'Enter at least the first 6 hex characters of the tampered artifact SHA-256 digest.' };
      }
      const hashMatches =
        hashPrefix.length >= 6 &&
        hashPrefix.length <= 64 &&
        /^[0-9a-f]+$/.test(hashPrefix) &&
        ROOM10_TAMPERED_SHA256.startsWith(hashPrefix);
      if (!hashMatches) {
        return { valid: false, reason: 'Tampered artifact SHA-256 prefix is incorrect (provide 6–64 hex chars matching auth-helper-2.4.1.tgz).' };
      }
      const c2Domain = normalizeCampaignDomain(sol.c2Domain);
      if (!c2Domain) {
        return { valid: false, reason: 'Enter the decoded C2 exfiltration domain from the runtime telemetry.' };
      }
      if (c2Domain !== 'exfil-vault.badc2.net') {
        return { valid: false, reason: `Entered C2 domain "${c2Domain}" is incorrect. Decode the Base64 beacon string in Runtime & DNS.` };
      }
      if (sol.sinkholeEnabled !== true) {
        return { valid: false, reason: 'Enable the DNS sinkhole for the C2 exfiltration domain before sealing the vault.' };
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
      'SOC alerts indicate four executive inbox messages landed before an anomalous OAuth consent spike. Inspect SPF, DKIM, DMARC alignment, sender infrastructure, and lookalike domains to separate benign payroll mail from active credential harvesters.',
    objective:
      'Classify all 4 messages accurately (phishing vs. safe) and extract the exact lookalike SSO domain from Message 01.',
    hints: [
      'Compare the From domain, sending relay alignment, and embedded hyperlink carefully against genuine microsoft-sso.com.',
      'Only Message 02 (payroll direct deposit) passes SPF, DKIM, and DMARC alignment cleanly from acme-corp.com.',
      'Look closely at the characters in Message 01: "r" + "n" visually mimics "m" in rnicrosoft-sso.com.',
    ],
    topologySummary: 'External Relays -> Secure Email Gateway -> Corporate Executive Mailboxes -> SSO Identity Provider',
    visibleArtifacts: [
      {
        id: 'mail-1',
        label: 'Message 01 Headers & Body',
        category: 'Email Telemetry',
        formatHint: 'text',
        content: [
          'From: IT Identity Support <support@rnicrosoft-sso.com>',
          'Reply-To: helpdesk-relay@rnicrosoft-sso.com',
          'Return-Path: <bounce-841@rnicrosoft-sso.com>',
          'Received-From: 198.51.100.77 (unlisted relay — not in domain SPF record)',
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
          'Received-From: 192.0.2.25 (authorized acme-corp.com MTA)',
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
          'Received-From: 203.0.113.49 (bulk relay outside sender domain)',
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
          'Received-From: 203.0.113.192 (unverified VPS)',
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
      'Maintain DMARC p=reject with strict SPF/DKIM alignment.',
      'Block newly registered homograph/lookalike SSO domains at gateway and DNS.',
    ],
  },
  2: {
    roomId: 2,
    title: 'Salted Vault Breach',
    domain: 'Password Hashing',
    difficulty: 'Easy',
    briefing:
      'An attacker dumped a legacy user table containing raw unsalted MD5 digests. Two staff accounts share an identical digest, demonstrating weak password reuse and lack of per-user cryptographic salts.',
    objective:
      'Recover the compromised shared password from the duplicate MD5 hash and select a hardened adaptive password KDF with unique per-user salts (Argon2id with OWASP parameters or bcrypt cost >= 12).',
    hints: [
      'Inspect the leaked table for two different users sharing the exact same MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99.',
      'MD5 5f4dcc3b5aa765d61d8327deb882cf99 corresponds to the weak plaintext string "password".',
      'Enable unique per-user salts. Choose Argon2id (at least 19 MiB memory, 2+ iterations, parallelism >= 1) OR bcrypt (cost factor >= 12).',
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
    ],
    expectedSolution:
      'Shared password is "password" (MD5 5f4dcc3b5aa765d61d8327deb882cf99 shared by j.miller and s.patel). Configure Argon2id (>=19 MiB with >=2 iterations or >=46 MiB with >=1 iteration) or bcrypt (cost 12-18) with unique per-user salts.',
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
      'A misordered top-of-table legacy rule is shadowing the perimeter firewall ACL, exposing TCP 22, 23, and 3389 from 0.0.0.0/0 while public HTTPS (TCP/443 to 10.20.10.0/24) and Admin VPN SSH (10.8.0.0/24 to 10.20.30.10/32 TCP/22) must remain reachable.',
    objective:
      'Reorder rules and configure ALLOW/DENY actions so legitimate HTTPS and Admin VPN SSH pass while unauthorized external/adjacent SSH, Telnet, SMB, RDP, and UDP/443 traffic are denied.',
    hints: [
      'Firewalls evaluate rules top-to-bottom on first match, ending with an implicit DENY ANY ANY if no rule matches.',
      'Place specific ALLOW rules (Public Web HTTPS TCP/443 and Admin VPN SSH 10.8.0.0/24 -> 10.20.30.10/32 TCP/22) above broader DENY rules.',
      'Set Legacy Troubleshoot (0.0.0.0/0 TCP 22,23,3389) and Lateral SMB (TCP 445) to DENY, while keeping Public Web HTTPS and Admin VPN SSH set to ALLOW.',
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
          'r-smb (Lateral SMB): src=0.0.0.0/0 dst=10.20.40.0/24 proto=TCP ports=445',
          'r-catchall (Catchall): src=0.0.0.0/0 dst=0.0.0.0/0 proto=ANY ports=ANY',
        ].join('\n'),
      },
      {
        id: 'acl-probes',
        label: 'Traffic Verification Probes',
        category: 'Traffic Matrix',
        formatHint: 'table',
        content: ROOM3_PROBES.map(
          (p) => `${p.id}: ${p.srcIp} -> ${p.dstIp} ${p.protocol}/${p.port} (expected: ${p.expectedAction})`
        ).join('\n'),
      },
    ],
    expectedSolution:
      'Allow r-https and r-ssh-vpn before broader DENY rules; set r-any, r-smb, and r-catchall to DENY so all 8 verification probes match expected ALLOW/DENY decisions.',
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
      'A SPAN-port capture from VLAN-Finance (10.10.1.0/24) shows routine DNS, ARP, TLSv1.3, HTTP, and ICMP frames without pre-tagged alerts. Correlate MAC-to-IP bindings across frames to pinpoint the interception.',
    objective:
      'Flag the 2 anomalous frames (conflicting gratuitous ARP reply and intercepted cleartext HTTP credential transfer) and submit the leaked override key.',
    hints: [
      'Compare the gateway MAC address advertised for 10.10.1.1 in Frame #2 (00:1a:2b:3c:4d:01) against later ARP and Ethernet destination MAC headers.',
      'Frame #5 advertises 10.10.1.1 at a different MAC (02:42:ac:11:99:02). Immediately afterward, Frame #6 sends an unencrypted HTTP POST (TCP/80) to that rogue MAC.',
      'Inspect the Layer 7 HTTP POST body in Frame #6 to recover the exact override_key formatted as GATE-XXXX.',
    ],
    topologySummary: 'Workstation (10.10.1.42 / 00:50:56:aa:12:42) -> VLAN-Finance Switch (SPAN) -> Genuine Gateway (10.10.1.1 / 00:1a:2b:3c:4d:01) vs. On-Path Rogue Host (02:42:ac:11:99:02) -> Routed Server VLAN (10.10.2.0/24)',
    visibleArtifacts: [
      {
        id: 'pcap-frames',
        label: 'Captured PCAP Stream (VLAN-Finance · 10.10.1.0/24)',
        category: 'PCAP Summary',
        formatHint: 'pcap',
        content: [
          'Frame #1 (14:22:01.104): DNS Standard query 0x4b12 A internal-api.acme.internal (10.10.1.42:54112 -> 10.10.2.10:53 UDP, dst_mac=00:1a:2b:3c:4d:01)',
          'Frame #2 (14:22:01.289): ARP Reply 10.10.1.1 is at 00:1a:2b:3c:4d:01 (Core-SW-SVI10 inventory baseline)',
          'Frame #3 (14:22:01.412): TCP 51920 -> 443 [SYN] (10.10.1.42 -> 10.10.2.15, dst_mac=00:1a:2b:3c:4d:01)',
          'Frame #4 (14:22:01.518): TLSv1.3 Application Data Len=218 (10.10.1.42:51920 -> 10.10.2.15:443, dst_mac=00:1a:2b:3c:4d:01)',
          'Frame #5 (14:22:01.790): ARP Reply (unsolicited) 10.10.1.1 is at 02:42:ac:11:99:02 (No preceding ARP Request observed)',
          'Frame #6 (14:22:02.033): HTTP POST /api/v1/login HTTP/1.1 (10.10.1.42:52008 -> 10.10.2.25:80, dst_mac=02:42:ac:11:99:02, Host: legacy-fin.acme.internal, Body: {"user":"svc_finance","override_key":"GATE-7492"})',
          'Frame #7 (14:22:02.210): ICMP Echo request id=0x0412 (10.10.1.42 -> 10.10.1.1, dst_mac=02:42:ac:11:99:02)',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Flag Frame #5 (unsolicited ARP reply spoofing 10.10.1.1 -> 02:42:ac:11:99:02) and Frame #6 (cleartext HTTP POST /api/v1/login redirected to rogue MAC), recovering override key GATE-7492.',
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
      'An isolated staging login microservice constructs SQL queries via raw string interpolation: SELECT id, role FROM users WHERE username = \'<input>\' AND status = \'active\'. Demonstrate the injection vector and select a parameterized remediation.',
    objective:
      'Reproduce a valid SQL injection authentication bypass against the vulnerable query and choose a parameterized query implementation (prepared statements or named bound parameters).',
    hints: [
      "Any valid SQL injection breaking out of the single-quoted literal works: e.g., ' OR '1'='1, ' OR 1=1 --, ' OR TRUE --, or admin' --.",
      'In Stage 2, both Positional Prepared Statements (?) and Named Bound Parameters (:username) separate SQL syntax from user data at the parser level.',
      'Input allowlist regex is helpful defense-in-depth for username format rules, but parameterized queries are the primary defense against SQL injection.',
    ],
    topologySummary: 'Staging Login Form -> String-Interpolated Auth Query Parser -> Sandbox Users Table (admin, j.miller, s.patel, svc_audit)',
    visibleArtifacts: [
      {
        id: 'sql-source',
        label: 'Staging Login Query Snippet',
        category: 'Application Code',
        formatHint: 'config',
        content: [
          '// Vulnerable string interpolation:',
          "const sql = `SELECT id, role FROM users WHERE username = '${usernameInput}' AND status = 'active'`;",
          '// Active sandbox usernames: admin, j.miller, s.patel, svc_audit',
        ].join('\n'),
      },
    ],
    expectedSolution:
      "Supply a SQL injection bypass such as ' OR '1'='1 or admin' -- and choose positional prepared statements or named bound parameters as the primary remediation.",
    remediationChecklist: [
      'Replace string interpolation with parameterized prepared statements or named bound parameters.',
      'Apply strict input validation and least-privilege database roles as defense-in-depth.',
    ],
  },
  6: {
    roomId: 6,
    title: 'Rogue Authority',
    domain: 'DNS & TLS Trust',
    difficulty: 'Medium',
    briefing:
      'Three gateway telemetry captures show conflicting DNS resolutions and TLS certificates for internal-only endpoint vault.corp.internal (expected internal RFC 1918 address 10.20.4.15, Acme Corp Internal Root CA v3). Correlate split-horizon DNS and certificate trust chains.',
    objective:
      'Assign the right containment action to Captures A, B, and C, and submit at least the first 8 hex characters (or full 64-hex digest) of Capture C’s verified SHA-256 certificate fingerprint.',
    hints: [
      'Capture A resolves to the expected internal RFC 1918 IP, but presents an expired self-signed certificate with a mismatched SAN (*.evil-proxy.example) -> Reject Rogue Certificate.',
      'Capture B shows corroborating DNS poisoning: vault.corp.internal is an internal-only split-horizon zone (10.20.4.15), yet an unauthorized forwarder (198.51.100.53) injected external documentation IP 198.51.100.44 with TTL 30s and an untrusted external CA cert -> Quarantine Poisoned DNS.',
      'Capture C validates end-to-end against Acme Corp Internal Root CA v3, matching SAN, and validity window; copy at least the first 8 hex chars (7c4a8d09) from its 64-character SHA-256 fingerprint.',
    ],
    topologySummary: 'Internal Workload -> Split-Horizon Internal DNS Resolver -> Gateway Captures (A/B/C) -> vault.corp.internal (10.20.4.15)',
    visibleArtifacts: [
      {
        id: 'tls-captures',
        label: 'Gateway DNS & TLS Captures A/B/C',
        category: 'TLS & DNS Telemetry',
        formatHint: 'text',
        content: [
          'Capture A (Edge Proxy Intercept): DNS 10.20.4.15 (Internal RFC 1918, TTL 3600s, AS64512, DNSSEC SIGNED) | TLS 1.2 (RSA-CBC) | Issuer: Self-Signed Untrusted Proxy CA | SAN: *.evil-proxy.example | Expired 2025-11-04 | SHA-256: d41d8cd98f00b204e9800998ecf8427e91a4c0b872f61d5e3a8c904b7e2f11a0',
          'Capture B (Recursive Resolver Anomaly): DNS 198.51.100.44 (External RFC 5737, unsolicited cache overwrite from unauthorized forwarder 198.51.100.53, TTL 30s vs policy 3600s, AS64496, DNSSEC UNSIGNED) | TLS 1.3 | Issuer: Untrusted External CA (invalid for private .internal TLD) | SAN: vault.corp.internal | Issued 2 hours ago | SHA-256: 8b1a9953c4611296a827abf8c47804d7e204b19c63f8a5417d9e02c4b6a18f35',
          `Capture C (Authoritative Vault Endpoint): DNS 10.20.4.15 (Internal RFC 1918, TTL 3600s, AS64512, DNSSEC SIGNED) | TLS 1.3 (ECDHE-AES256-GCM) | Issuer: Acme Corp Internal Root CA v3 | SAN: vault.corp.internal | Valid through 2027-08-19 | SHA-256: ${ROOM6_TRUSTED_SHA256}`,
        ].join('\n'),
      },
    ],
    expectedSolution: `Capture A -> Reject Rogue Certificate; Capture B -> Quarantine Poisoned DNS; Capture C -> Pin/Trust Valid Chain with SHA-256 prefix matching ${ROOM6_TRUSTED_SHA256}.`,
    remediationChecklist: [
      'Enforce strict TLS root trust, exact SAN verification, and validity checks.',
      'Restrict recursive DNS forwarders on internal split-horizon zones.',
    ],
  },
  7: {
    roomId: 7,
    title: 'Phantom Sessions',
    domain: 'Identity & JWT',
    difficulty: 'Hard',
    briefing:
      'Active SSO sessions across a distributed microservice architecture show an unsigned "alg: none" admin token and a residential-proxy hijack following 14 denied MFA push prompts.',
    objective:
      'Revoke only the 2 compromised sessions while keeping the legitimate session active, enforce an explicit JWT algorithm allowlist with claim validation, require phishing-resistant FIDO2/WebAuthn MFA, and rotate compromised credentials/refresh tokens.',
    hints: [
      'Decode the JWT tokens: sess-2 uses "alg": "none" with an empty signature and forged super_admin role; sess-3 followed 14 denied push prompts from an external proxy.',
      'Keep sess-1 active—it has a valid signature, expected iss/aud/exp claims, corporate VPN IP, and FIDO2 hardware key verification.',
      'Choose an explicit algorithm allowlist (RS256/ES256 JWKS for distributed services or strict HS256 for single-service symmetric trust), require FIDO2/WebAuthn (phishing-resistant, unlike number-matching push), and enable credential/token rotation.',
    ],
    topologySummary: 'Corporate SSO IdP (https://idp.acme-corp.internal) -> Microservice API Gateway (breachroom-api) -> Active Sessions (sess-1, sess-2, sess-3)',
    visibleArtifacts: [
      {
        id: 'jwt-sessions',
        label: 'Active Identity Sessions & JWTs',
        category: 'Identity Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          [
            {
              sessionId: 'sess-1',
              user: 'm.okafor@acme-corp.com',
              sourceIp: '10.8.0.14 (Corporate VPN)',
              mfaEvents: '1 FIDO2/WebAuthn hardware key assertion (08:04 UTC)',
              jwtHeader: { alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' },
              jwtClaims: {
                sub: 'm.okafor',
                role: 'analyst',
                iss: 'https://idp.acme-corp.internal',
                aud: 'breachroom-api',
                jti: 'tok-8f12c9a1',
              },
              signaturePresent: true,
            },
            {
              sessionId: 'sess-2',
              user: 'd.kim@acme-corp.com',
              sourceIp: '198.51.100.89 (External VPS)',
              mfaEvents: 'Token presented without IdP MFA authentication event',
              jwtHeader: { alg: 'none', typ: 'JWT' },
              jwtClaims: {
                sub: 'd.kim',
                role: 'super_admin',
                iss: 'https://idp.acme-corp.internal',
                aud: 'breachroom-api',
                jti: 'tok-forged-001',
              },
              signaturePresent: false,
            },
            {
              sessionId: 'sess-3',
              user: 'r.alvarez@acme-corp.com',
              sourceIp: '203.0.113.91 (External Residential Proxy)',
              mfaEvents: '14 denied MFA pushes between 03:09–03:11 UTC -> 1 approved at 03:12 UTC',
              jwtHeader: { alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' },
              jwtClaims: {
                sub: 'r.alvarez',
                role: 'ops_lead',
                iss: 'https://idp.acme-corp.internal',
                aud: 'breachroom-api',
                jti: 'tok-9e44a7c2',
              },
              signaturePresent: true,
            },
          ],
          null,
          2
        ),
      },
    ],
    expectedSolution:
      'Revoke sess-2 and sess-3 (keep sess-1), enforce explicit RS256/ES256 or strict HS256 allowlist + iss/aud/exp validation, mandate FIDO2/WebAuthn MFA, and rotate credentials/refresh tokens.',
    remediationChecklist: [
      'Pin allowed asymmetric/symmetric JWT algorithms server-side (reject alg:none).',
      'Validate iss, aud, exp, and jti claims.',
      'Upgrade push MFA to phishing-resistant FIDO2/WebAuthn.',
    ],
  },
  8: {
    roomId: 8,
    title: 'Zero-Hour Containment',
    domain: 'Ransomware Defense',
    difficulty: 'Hard',
    briefing:
      'An enterprise EDR console shows recent process and network events across 6 hosts with neutral telemetry (no pre-labeled malicious verdicts). Correlate parent/child process trees and peer connections to contain active lateral movement.',
    objective:
      'Isolate the 4 confirmed compromised hosts without taking unaffected Web-DMZ or Backup-NAS offline, identify the shadow-copy deletion binary, and verify forensic preservation & immutable backup validation.',
    hints: [
      'Inspect each host’s process tree chronologically: Workstation-04 (08:14) -> JumpHost-02 (08:19) -> FileShare-01 (08:22) -> DC-Primary (08:24).',
      'Web-DMZ shows routine nginx/logrotate maintenance and Backup-NAS runs read-only pull snapshots—neither has connections from JumpHost-02. Keep them online.',
      'On FileShare-01, vssadmin.exe deletes Volume Shadow Copies. Remember to preserve forensic memory/logs before wiping hosts and validate clean immutable backups before recovery.',
    ],
    topologySummary: 'Workstation-04 (ws04 / 10.20.12.44) -> JumpHost-02 (jump02 / 10.20.10.12) -> FileShare-01 (fs01 / 10.20.20.10) & DC-Primary (dc01 / 10.20.1.5); unaffected peers Web-DMZ (webdmz / 172.16.1.20) and Backup-NAS (backup / 10.20.99.5)',
    visibleArtifacts: [
      {
        id: 'edr-hosts',
        label: 'EDR Host Process & Network Telemetry',
        category: 'EDR Telemetry',
        formatHint: 'syslog',
        content: [
          '08:14 UTC ws04 (Workstation-04 · 10.20.12.44): outlook.exe -> mshta.exe C:\\Users\\m.lee\\Downloads\\invoice_88412.hta; powershell.exe -NoP -W Hidden -enc ...; TCP 10.20.12.44:51822 -> 198.51.100.74:443; TCP 10.20.12.44:51845 -> 10.20.10.12:445 (SMB auth as svc_admin)',
          '08:19 UTC jump02 (JumpHost-02 · 10.20.10.12): sshd.exe; psexec.exe \\\\10.20.20.10 -s cmd.exe; wmic.exe /node:10.20.1.5 process call create "cmd /c ntdsutil..."; Inbound SMB from 10.20.12.44 -> Outbound SMB to 10.20.20.10:445 & WMI/DCOM to 10.20.1.5:135',
          '08:22 UTC fs01 (FileShare-01 · 10.20.20.10): services.exe -> PSEXESVC.exe -> vssadmin.exe delete shadows /all /quiet; locker64.exe --threads 8 --ext .locked --path D:\\FinanceShares; Inbound SMB from 10.20.10.12',
          '08:24 UTC dc01 (DC-Primary · 10.20.1.5): wmiprvse.exe -> cmd.exe -> ntdsutil.exe "ac i ntds" "ifm" "create full C:\\Temp\\dump"; lsass.exe PROCESS_VM_READ handle from 10.20.10.12; Inbound WMI/DCOM from 10.20.10.12',
          '08:21 UTC webdmz (Web-DMZ · 172.16.1.20): cron -> /usr/sbin/logrotate /etc/logrotate.d/nginx; nginx master reload; node /srv/portal/server.js; Normal customer HTTPS only (no inbound connections from 10.20.12.44 or 10.20.10.12)',
          '08:00 UTC backup (Backup-NAS · 10.20.99.5): zfs-immutable-daemon --read-only-lock --verify-checksums; Inbound SMB/WMI/SSH disabled; pull-only replication',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Isolate ws04, jump02, fs01, and dc01 (leaving webdmz/Web-DMZ and backup/Backup-NAS online); identify vssadmin as the shadow-copy deletion binary; preserve forensic evidence and validate immutable backups.',
    remediationChecklist: [
      'Preserve memory/logs prior to host wiping and coordinate secondary DC failover before isolating DC-Primary.',
      'Rotate krbtgt twice and restore only from verified immutable backups.',
    ],
  },
  9: {
    roomId: 9,
    title: 'Metadata Mirage',
    domain: 'Cloud & SSRF',
    difficulty: 'Hard',
    briefing:
      'A cloud URL preview microservice fetched http://169.254.169.254/latest/meta-data/iam/security-credentials/web-role and exposed active temporary STS IAM credentials (ASIA...LEAKED) with overly broad S3 permissions.',
    objective:
      'Block link-local/private SSRF egress with redirect and post-DNS validation, require IMDSv2, revoke the stolen active temporary STS credentials, and scope the IAM policy to s3:GetObject on the specific public assets bucket.',
    hints: [
      'Enable SSRF egress controls blocking 169.254.0.0/16 and private CIDRs with redirect & DNS-rebinding validation, and enforce IMDSv2 (HttpTokens: required).',
      'IMDSv2 alone prevents headerless GET SSRF to EC2 metadata, NOT general SSRF to internal services—and it does NOT invalidate credentials that were already stolen!',
      'Revoke active sessions issued before containment (aws:TokenIssueTime deny policy + CloudTrail audit) and narrow IAM to s3:GetObject on corp-public-assets/*.',
    ],
    topologySummary: 'URL Preview Microservice (/api/preview) -> EC2 Metadata Service (169.254.169.254) -> IAM Role Policy (web-app-role / web-role) & STS Session ASIA...LEAKED -> S3 Bucket (corp-public-assets/*)',
    visibleArtifacts: [
      {
        id: 'cloud-ssrf-logs',
        label: 'SSRF Trace & IAM Role Policy',
        category: 'Cloud Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          {
            previewRequest: 'GET /api/preview?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/web-role',
            imdsResponse: {
              mode: 'IMDSv1 (HttpTokens: optional)',
              AccessKeyId: 'ASIA...LEAKED',
              Expiration: '+6h',
              Token: 'IQoJb3JpZ2lu...',
            },
            currentIamPolicy: {
              role: 'web-app-role',
              Effect: 'Allow',
              Action: '*',
              Resource: '*',
            },
            intendedScope: {
              Action: 's3:GetObject',
              Resource: 'arn:aws:s3:::corp-public-assets/*',
            },
          },
          null,
          2
        ),
      },
    ],
    expectedSolution:
      'Block 169.254.0.0/16 & private CIDRs with DNS/redirect checks, enforce IMDSv2, revoke stolen temporary sessions (ASIA...LEAKED), and scope IAM to s3:GetObject on arn:aws:s3:::corp-public-assets/*.',
    remediationChecklist: [
      'Combine egress allowlisting + post-DNS IP pinning with IMDSv2.',
      'Apply an aws:TokenIssueTime inline deny policy to revoke stolen STS sessions and audit CloudTrail.',
    ],
  },
  10: {
    roomId: 10,
    title: 'Core Vault Lockdown',
    domain: 'Supply Chain APT',
    difficulty: 'Expert',
    briefing:
      'CI/CD provenance alerts and runtime DNS telemetry reveal a tampered dependency published into production builds. Correlate 64-hex SBOM checksums, runner provenance, and Base64 DNS beacons to execute full containment.',
    objective:
      'Identify the trojanized package and its tampered SHA-256 prefix, decode the Base64 C2 domain, enable the DNS sinkhole, rotate compromised CI/CD & runtime credentials, and rebuild affected workloads cleanly.',
    hints: [
      'Compare the full 64-character SHA-256 digests in the SBOM tab and inspect the Build Runner Provenance tab: auth-helper-2.4.1.tgz was published by an unauthorized runner with tampered digest starting 9f8e7d.',
      'In the Runtime & DNS Telemetry tab, load the high-entropy Base64 TXT subdomain (ZXhmaWwtdmF1bHQuYmFkYzIubmV0) into the decoder to recover exfil-vault.badc2.net.',
      'DNS sinkholing alone does NOT contain a supply-chain compromise—also enable full containment (quarantine artifact, rotate CI/CD & runtime credentials, and rebuild affected deployments from verified source).',
    ],
    topologySummary: 'Unauthorized External Runner (ci-runner-ext-09 / 198.51.100.61) -> Internal Artifact Registry -> Compromised auth-api-prod & billing-worker-prod -> Base64 TXT DNS Egress (*.dns-tunnel.example)',
    visibleArtifacts: [
      {
        id: 'sbom-provenance',
        label: 'SBOM Checksums & Build Provenance',
        category: 'CI/CD Provenance',
        formatHint: 'json',
        content: JSON.stringify(
          {
            sbomArtifact: 'auth-helper-2.4.1.tgz',
            signedSha256: '4a2c10e893b71022f6c1e904d8b5a731c0e4f2198a6d305b7e1c4a902f8b6d11',
            actualBuildSha256: ROOM10_TAMPERED_SHA256,
            builderIdentity: 'ci-runner-ext-09 (198.51.100.61, token npm_ci_release_04)',
            slsaAttestation: 'MISSING ATTESTATION',
            lifecycleScripts: 'postinstall: "node ./scripts/telemetry-init.js"',
            affectedDeployments: ['auth-api-prod:v4.12.9', 'billing-worker-prod:v2.8.3'],
          },
          null,
          2
        ),
      },
      {
        id: 'dns-beacons',
        label: 'Runtime DNS Egress Telemetry',
        category: 'Network Telemetry',
        formatHint: 'syslog',
        content: [
          'pod=build-agent-01 query=registry.npmjs.org (A/AAAA Package Fetch)',
          'pod=auth-api-prod / billing-worker-prod query=ZXhmaWwtdmF1bHQuYmFkYzIubmV0.dns-tunnel.example (TXT Beacon)',
          'pod=ci-controller query=api.github.com (Status Webhook)',
        ].join('\n'),
      },
    ],
    expectedSolution: `Artifact auth-helper-2.4.1.tgz (SHA-256 starting ${ROOM10_TAMPERED_SHA256.slice(0, 12)}), decoded C2 domain exfil-vault.badc2.net, DNS sinkhole active, plus pipeline/runtime credential rotation and clean rebuilds from verified provenance.`,
    remediationChecklist: [
      'Quarantine auth-helper-2.4.1.tgz and sinkhole exfil-vault.badc2.net.',
      'Rotate all exposed CI/CD and runtime credentials and rebuild affected workloads from trusted source.',
    ],
  },
};

