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
        return { valid: false, reason: 'One or more email classifications are inaccurate. Corroborate sender and Reply-To headers, authentication results, sending infrastructure, and embedded link domains against the corporate baseline.' };
      }
      const domain = normalizeCampaignDomain(sol.isolatedDomain);
      if (!domain) {
        return {
          valid: false,
          reason: 'No domain IOC has been extracted yet. Inspect the quarantined messages and use "Extract Domain IOC" to capture the active corporate SSO spoofing domain.',
        };
      }
      if (domain !== 'rnicrosoft-sso.com') {
        return {
          valid: false,
          reason: `The selected domain "${domain}" does not match the active corporate SSO spoofing domain. Review sender headers, subjects, and link targets across the inbox.`,
        };
      }
      return { valid: true };
    }

    case 2: {
      const pw = normalizeCampaignPassword(sol.duplicatePassword);
      if (!pw) {
        return {
          valid: false,
          reason: 'Enter the shared plaintext password recovered from the duplicate unsalted digests before rotating credentials.',
        };
      }
      if (pw !== 'password') {
        return { valid: false, reason: 'The submitted shared password does not match the plaintext recovered from the duplicate unsalted digests in the leaked table.' };
      }
      if (sol.algorithm !== 'argon2id' && sol.algorithm !== 'bcrypt') {
        return { valid: false, reason: 'The selected algorithm is a fast general-purpose hash unsuitable for password storage. Review SEC-STD-204 and choose a dedicated password KDF.' };
      }
      if (sol.perUserSalt !== true) {
        return { valid: false, reason: 'Unique per-user cryptographic salting must be enabled so identical passwords never produce identical digests.' };
      }

      if (sol.algorithm === 'bcrypt') {
        const bcryptCost = Number(sol.bcryptCost ?? sol.workFactor);
        if (!Number.isInteger(bcryptCost) || bcryptCost < 12 || bcryptCost > 18) {
          return {
            valid: false,
            reason: 'The configured bcrypt logarithmic cost factor does not meet Acme Corp SEC-STD-204 policy requirements.',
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
        (memMiB >= 46 && iterations >= 1) ||
        (memMiB >= 19 && iterations >= 2) ||
        (memMiB >= 12 && iterations >= 3) ||
        (memMiB >= 9 && iterations >= 4);
      if (memMiB < 9 || memMiB > 1024 || !meetsOwaspProfile) {
        return {
          valid: false,
          reason:
            'The configured Argon2id memory or iteration parameters do not meet SEC-STD-204 requirements.',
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
          reason: 'No packet frames have been flagged yet. Inspect the capture stream and flag all frames involved in the anomaly.',
        };
      }
      if (!hasExactNumberSet(sol.flaggedFrameIds, [5, 6])) {
        return { valid: false, reason: 'The flagged frame selection is incomplete or inaccurate. Correlate Layer 2 MAC bindings, timestamps, and exposed payloads across the capture.' };
      }
      const key = normalizeOverrideKey(sol.overrideKey);
      if (!key) {
        return {
          valid: false,
          reason: 'Enter the exposed override key recovered from the capture before submitting.',
        };
      }
      if (key !== 'GATE-7492') {
        return { valid: false, reason: 'The submitted override key does not match the value exposed in the capture. Inspect the unencrypted traffic payloads carefully.' };
      }
      return { valid: true };
    }

    case 5: {
      const exploit = typeof sol.exploitPayload === 'string' ? sol.exploitPayload.slice(0, 200) : '';
      if (!exploit.trim()) {
        return { valid: false, reason: 'A SQL injection reproduction payload is required before deploying the patch.' };
      }
      if (!isValidSimulatedSqlBypass(exploit)) {
        return { valid: false, reason: 'The submitted input did not produce an authentication bypass against the simulated login query.' };
      }
      if (sol.selectedPatch === 'prepared_missing_status') {
        return {
          valid: false,
          reason:
            'That implementation binds parameters safely, but alters the intended authentication query filter and permits unauthorized account states.',
        };
      }
      if (sol.selectedPatch !== 'prepared' && sol.selectedPatch !== 'named_params') {
        return {
          valid: false,
          reason:
            'That implementation does not safely isolate untrusted input from SQL syntax. Review how each option separates query structure from data.',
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
        return { valid: false, reason: 'One or more capture response actions are incorrect. Correlate split-horizon DNS policy, resolver logs, SAN match, validity, and issuer trust chains.' };
      }
      const cleanPin = normalizeHexFingerprint(sol.pinPrefix);
      if (!cleanPin) {
        return {
          valid: false,
          reason: 'Enter the SHA-256 certificate fingerprint prefix from the trusted certificate before verifying.',
        };
      }
      if (cleanPin.length < 8) {
        return {
          valid: false,
          reason: 'SHA-256 certificate fingerprint prefix is too short (enter at least 8 hex characters from the trusted certificate).',
        };
      }
      if (
        cleanPin.length > 64 ||
        !/^[0-9a-f]+$/.test(cleanPin) ||
        !ROOM6_TRUSTED_SHA256.startsWith(cleanPin)
      ) {
        return { valid: false, reason: 'The submitted SHA-256 certificate fingerprint prefix does not match the trusted certificate (provide 8–64 hex chars of the verified capture).' };
      }
      return { valid: true };
    }

    case 7: {
      const revokedArr = Array.isArray(sol.revokedIds) ? sol.revokedIds : [];
      if (revokedArr.length === 0) {
        return { valid: false, reason: 'No active sessions have been revoked yet. Correlate JWT headers, signature verification status, claims, and IdP authentication logs to identify compromised sessions.' };
      }
      if (!hasExactStringSet(sol.revokedIds, ['sess-2', 'sess-3'])) {
        return { valid: false, reason: 'The revoked session selection is incomplete or includes an unaffected session. Correlate cryptographic verification status, token claims, and IdP authentication logs across all sessions.' };
      }
      if (sol.jwtPolicy === 'strict_hs256') {
        return {
          valid: false,
          reason: 'A symmetric HMAC allowlist is incompatible with this multi-service IdP/JWKS trust architecture, because distributing a shared signing secret allows any verifying service to mint tokens.',
        };
      }
      if (sol.jwtPolicy !== 'strict_rs256_es256') {
        return {
          valid: false,
          reason: 'Trusting the token header "alg" permits unsigned tokens and algorithm-confusion attacks. Pin an explicit server-side algorithm allowlist compatible with the IdP architecture.',
        };
      }
      if (sol.validateClaims !== true) {
        return { valid: false, reason: 'JWT claim validation (iss, aud, exp, jti) must be explicitly enforced.' };
      }
      if (sol.mfaPolicy !== 'fido2_webauthn') {
        return {
          valid: false,
          reason: 'The selected MFA control does not resist push fatigue and adversary-in-the-middle phishing proxies. Select a phishing-resistant enterprise MFA policy.',
        };
      }
      if (sol.rotateCredentials !== true) {
        return {
          valid: false,
          reason: 'Refresh-token invalidation and credential rotation for compromised accounts must be explicitly enabled.',
        };
      }
      return { valid: true };
    }

    case 8: {
      const isolatedArr = Array.isArray(sol.isolatedIds) ? sol.isolatedIds : [];
      if (isolatedArr.length === 0) {
        return {
          valid: false,
          reason: 'No hosts have been isolated yet. Inspect each host’s process tree and network flows to isolate compromised systems while preserving unaffected services.',
        };
      }
      if (!hasExactStringSet(sol.isolatedIds, ['ws04', 'jump02', 'fs01', 'dc01'])) {
        return {
          valid: false,
          reason: 'Host isolation selection is incomplete or includes an unaffected system. Correlate process chains, timestamps, and network peers across every host before isolating.',
        };
      }
      if (!sol.shadowCmd) {
        return { valid: false, reason: 'Identify the Windows utility executing shadow-copy deletion in the host telemetry before executing containment.' };
      }
      if (sol.shadowCmd !== 'vssadmin') {
        return { valid: false, reason: 'The selected utility does not match the shadow-copy deletion binary observed in the host process telemetry.' };
      }
      if (sol.preserveEvidence !== true || sol.validateBackups !== true) {
        return {
          valid: false,
          reason: 'Confirm both containment/forensic preservation safeguards and clean snapshot validation before executing containment.',
        };
      }
      return { valid: true };
    }

    case 9: {
      if (sol.blockLinkLocal !== true) {
        return { valid: false, reason: 'Outbound URL fetching still lacks comprehensive egress validation against internal, loopback, link-local, redirect, and DNS-rebinding targets.' };
      }
      if (sol.imdsVersion !== 'v2') {
        return { valid: false, reason: 'The compute instance metadata endpoint still permits unauthenticated headerless GET requests. Harden the instance metadata configuration.' };
      }
      if (sol.revokeCompromisedCreds !== true) {
        return {
          valid: false,
          reason: 'Preventive metadata hardening stops future credential theft, but previously issued temporary role credentials remain valid until expiration unless active sessions are revoked.',
        };
      }
      if (sol.iamAction !== 's3_get' || sol.iamResource !== 'specific_bucket') {
        return { valid: false, reason: 'The IAM role policy remains overly permissive relative to the application’s documented S3 access requirements. Apply least privilege to both Action and Resource.' };
      }
      return { valid: true };
    }

    case 10: {
      const selectedArtifact = typeof sol.selectedArtifact === 'string' ? sol.selectedArtifact.trim() : '';
      if (!selectedArtifact) {
        return { valid: false, reason: 'No compromised build artifact has been selected yet. Compare the artifact SHA-256 digests, provenance logs, and lifecycle scripts in the SBOM tab.' };
      }
      if (selectedArtifact !== 'auth-helper-2.4.1.tgz') {
        return { valid: false, reason: 'The selected artifact does not match the compromised package. Corroborate SHA-256 digest mismatches against the signed reference manifest alongside runner provenance and lifecycle scripts.' };
      }
      const hashPrefix = normalizeHexFingerprint(sol.hashPrefix);
      if (!hashPrefix) {
        return { valid: false, reason: 'Enter at least the first 6 hex characters (or full 64-hex digest) of the tampered build artifact’s observed SHA-256 checksum.' };
      }
      const hashMatches =
        hashPrefix.length >= 6 &&
        hashPrefix.length <= 64 &&
        /^[0-9a-f]+$/.test(hashPrefix) &&
        ROOM10_TAMPERED_SHA256.startsWith(hashPrefix);
      if (!hashMatches) {
        return { valid: false, reason: 'The submitted SHA-256 prefix does not match the tampered build artifact’s observed checksum. Enter at least the first 6 hex characters (or full 64-hex digest).' };
      }
      const c2Domain = normalizeCampaignDomain(sol.c2Domain);
      if (!c2Domain) {
        return { valid: false, reason: 'Enter the decoded C2 exfiltration domain recovered from Runtime & DNS Telemetry.' };
      }
      if (c2Domain !== 'exfil-vault.badc2.net') {
        return { valid: false, reason: `"${c2Domain}" does not match the decoded C2 domain. Inspect Runtime & DNS Telemetry and decode the suspicious query label.` };
      }
      if (sol.sinkholeEnabled !== true) {
        return { valid: false, reason: 'Enable the DNS sinkhole for the recovered C2 exfiltration domain before sealing the vault.' };
      }
      if (sol.rotatePipelineSecrets !== true || sol.rebuildAffectedDeployments !== true) {
        return {
          valid: false,
          reason: 'DNS sinkholing alone does not contain a supply-chain compromise. Enable egress sinkholing, rotate compromised pipeline and runtime credentials, and schedule trusted rebuilds of affected deployments.',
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
      'SOC alerts indicate four executive inbox messages landed shortly before an anomalous OAuth consent spike. Inspect raw headers, SPF/DKIM/DMARC telemetry, sending infrastructure, and embedded URLs against the corporate baseline to classify every message and isolate any domain spoofing corporate SSO.',
    objective:
      'Classify all 4 messages accurately (phishing vs. safe) and extract the active lookalike domain targeting the corporate SSO portal.',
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
      'Independently determine the appropriate action for Captures A, B, and C, and submit at least the first 8 hex characters (or full 64-hex digest) of the trusted certificate’s SHA-256 fingerprint for evidence verification.',
    hints: [
      'Capture A resolves to the expected internal RFC 1918 IP, but presents an expired self-signed certificate with a mismatched SAN (*.evil-proxy.example) -> Reject Rogue Certificate.',
      'Capture B shows corroborating DNS poisoning: vault.corp.internal is an internal-only split-horizon zone (10.20.4.15), yet an unauthorized forwarder (198.51.100.53) injected external documentation IP 198.51.100.44 with TTL 30s and an untrusted external CA cert -> Quarantine Poisoned DNS.',
      'Capture C validates end-to-end against Acme Corp Internal Root CA v3, matching SAN, and validity window; copy at least the first 8 hex chars (7c4a8d09) from its 64-character SHA-256 fingerprint.',
    ],
    topologySummary: 'Internal Workload -> Split-Horizon Internal DNS Resolver -> Gateway Samples (Capture A / B / C) -> vault.corp.internal (10.20.4.15)',
    visibleArtifacts: [
      {
        id: 'tls-captures',
        label: 'Gateway DNS & TLS Captures A/B/C',
        category: 'TLS & DNS Telemetry',
        formatHint: 'text',
        content: [
          'Capture A (Gateway Sample 01): DNS 10.20.4.15 (Internal RFC 1918, TTL 3600s, AS64512, RRSIG Present · AD=1 Validated) | TLS 1.2 (RSA-CBC) | Issuer: Self-Signed Local Proxy CA | SAN: *.evil-proxy.example | Expired 2025-11-04 | SHA-256: d41d8cd98f00b204e9800998ecf8427e91a4c0b872f61d5e3a8c904b7e2f11a0',
          'Capture B (Gateway Sample 02): DNS 198.51.100.44 (External RFC 5737, cache entry via unauthorized forwarder 198.51.100.53, TTL 30s vs 3600s policy, AS64496, Unsigned · No RRSIG · AD=0 Unvalidated) | TLS 1.3 | Issuer: External Demo CA | SAN: vault.corp.internal | Issued 2 hours ago | SHA-256: 8b1a9953c4611296a827abf8c47804d7e204b19c63f8a5417d9e02c4b6a18f35',
          `Capture C (Gateway Sample 03): DNS 10.20.4.15 (Internal RFC 1918, TTL 3600s, AS64512, RRSIG Present · AD=1 Validated) | TLS 1.3 (ECDHE-AES256-GCM) | Issuer: Acme Corp Internal Root CA v3 | SAN: vault.corp.internal | Valid through 2027-08-19 | SHA-256: ${ROOM6_TRUSTED_SHA256}`,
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
      'Decode each JWT and correlate signature verification status with IdP auth logs: sess-2 uses "alg": "none" with no cryptographic verification or IdP login event; sess-3 followed 14 denied MFA pushes from an external proxy.',
      'Keep sess-1 active—it has a cryptographically verified RS256 signature via JWKS, valid iss/aud/exp claims at 08:30 UTC, corporate VPN origin, and a FIDO2 hardware key assertion.',
      'Because multiple independent microservices verify IdP tokens via JWKS, enforce the asymmetric RS256/ES256 JWKS allowlist (not symmetric HS256), require phishing-resistant FIDO2/WebAuthn MFA, and enable refresh-token invalidation and credential rotation.',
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
                iat: 1797408240,
                exp: 1797411840,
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
      'Revoke sess-2 and sess-3 (keep sess-1), enforce strict asymmetric RS256/ES256 JWKS allowlist (rejecting HS256 in this distributed microservice architecture) + iss/aud/exp/jti claim validation, mandate FIDO2/WebAuthn MFA, and enable refresh-token invalidation and credential rotation.',
    remediationChecklist: [
      'Pin asymmetric RS256/ES256 JWKS verification server-side (reject alg:none and shared HS256 across independent microservices).',
      'Validate iss, aud, exp, and jti claims.',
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
      'On FileShare-01, vssadmin.exe deletes Volume Shadow Copies. Isolate compromised hosts immediately via EDR (preserving volatile memory/logs via management channel without delaying containment) and validate clean immutable backups before restoration.',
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
          '08:22 UTC fs01 (FileShare-01 · 10.20.20.10): services.exe -> PSEXESVC.exe -> cmd.exe -> vssadmin.exe delete shadows /all /quiet; locker64.exe --threads 8 --ext .locked --path D:\\FinanceShares; Inbound SMB from 10.20.10.12',
          '08:24 UTC dc01 (DC-Primary · 10.20.1.5): WmiPrvSE.exe -> cmd.exe -> ntdsutil.exe "ac i ntds" ifm "create full C:\\Temp\\dump" q q; lsass.exe PROCESS_VM_READ handle from 10.20.10.12; Inbound WMI/DCOM from 10.20.10.12',
          '08:21 UTC webdmz (Web-DMZ · 172.16.1.20): cron -> /usr/sbin/logrotate /etc/logrotate.d/nginx; nginx master reload; node /srv/portal/server.js; TCP 172.16.1.20:443 <- 198.51.100.14:52340 & 203.0.113.19:54108 (HTTPS)',
          '08:00 UTC backup (Backup-NAS · 10.20.99.5): zfs-immutable-daemon --read-only-lock --verify-checksums; Management VLAN pull-only replication (inbound SMB/WMI/SSH blocked by VLAN ACL)',
        ].join('\n'),
      },
    ],
    expectedSolution:
      'Isolate ws04, jump02, fs01, and dc01 (leaving webdmz and backup online); identify vssadmin as the shadow-copy deletion binary; confirm urgent EDR isolation with non-delaying memory/log preservation, DC-Secondary failover, and clean immutable backup validation.',
    remediationChecklist: [
      'Trigger immediate EDR isolation without delaying for full disk imaging; coordinate DC-Secondary failover during DC-Primary isolation.',
      'Rebuild compromised hosts cleanly, rotate krbtgt twice (spaced by TGT lifetime), and restore only from verified immutable backups.',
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
      'Temporary STS credentials cannot be individually deleted: attach an inline Deny on aws:TokenIssueTime to revoke active sessions issued before containment, audit CloudTrail, and narrow IAM to s3:GetObject on corp-public-assets/*.',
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
            cloudTrailAlert: '08:19:05 UTC · ASIA...LEAKED invoked s3:ListAllMyBuckets from external IP 198.51.100.92',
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
      'Enable comprehensive SSRF connected-socket IP/redirect/rebinding egress validation, enforce IMDSv2, revoke active temporary STS sessions via aws:TokenIssueTime inline Deny, and scope IAM to s3:GetObject on arn:aws:s3:::corp-public-assets/*.',
    remediationChecklist: [
      'Combine connected-socket IP validation (IPv4/IPv6 private, loopback, link-local, [fd00:ec2::254], redirects, DNS rebinding) with IMDSv2.',
      'Apply an aws:TokenIssueTime inline Deny policy to revoke stolen STS sessions and audit CloudTrail.',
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
      'Identify the compromised build artifact and its tampered SHA-256 prefix, recover the exfiltration C2 domain from runtime telemetry, and execute complete supply-chain containment (DNS sinkhole, credential rotation, and trusted workload rebuilds).',
    hints: [
      'Compare the full 64-character SHA-256 digests against the signed reference manifest and check the approved runner pool (runner-prod-01..03): auth-helper-2.4.1.tgz has a mismatched digest starting 9f8e7d, an unapproved runner (ci-runner-ext-09), and a new postinstall hook.',
      'In the Runtime & DNS Telemetry tab, load the 28-character Base64 TXT subdomain (ZXhmaWwtdmF1bHQuYmFkYzIubmV0) into the decoder to recover exfil-vault.badc2.net.',
      'DNS sinkholing alone does NOT contain a supply-chain compromise—also enable full containment (quarantine artifact, rotate CI/CD & runtime credentials, and rebuild affected deployments from verified provenance).',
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
                name: 'auth-helper-2.4.1.tgz',
                signedSha256: '4a2c10e893b71022f6c1e904d8b5a731c0e4f2198a6d305b7e1c4a902f8b6d11',
                observedSha256: ROOM10_TAMPERED_SHA256,
                provenance: 'No SLSA attestation · ci-runner-ext-09 (198.51.100.61, token npm_ci_release_04)',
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

