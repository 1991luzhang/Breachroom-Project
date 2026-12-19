import crypto from 'crypto';
import { describe, expect, it } from 'vitest';
import { ROOMS } from '../../src/data/levels';
import { getCampaignRoomSolutionAnalysis } from '../../server/campaignSolutions';
import {
  CAMPAIGN_TUTOR_SPECS,
  ROOM3_PROBES,
  verifyCampaignRoomSolution,
  type Room3Probe,
} from '../../server/campaignSpecs';
import {
  evaluateSimulatedSqlSandbox,
  matchesFirewallRule,
  ROOM3_RULE_DEFS,
} from '../../shared/campaignNormalization';
import {
  ROOM7_SYNTHETIC_JWKS_PUBLIC_JWK,
  SESSIONS as ROOM7_SESSIONS,
} from '../../src/components/puzzles/Room07JwtMfa';

describe('Campaign Rooms 01–10 technical accuracy regression suite', () => {
  it('Room 01: distinguishes observed mail headers from uncorroborated OAuth consent spike', () => {
    const analysis1 = getCampaignRoomSolutionAnalysis(1)!;
    expect(analysis1.rootCause).toMatch(/does not establish whether any executive interacted/i);
    expect(analysis1.verification.join(' ')).not.toMatch(/zero residual unauthorized OAuth grants/i);
  });

  it('Room 02: validates MD5 hashes, accepts OWASP 5th Argon2id profile (m>=7, t>=5), and rejects m=8 t=4', () => {
    expect(crypto.createHash('md5').update('password').digest('hex')).toBe('5f4dcc3b5aa765d61d8327deb882cf99');
    expect(crypto.createHash('md5').update('123456').digest('hex')).toBe('e10adc3949ba59abbe56e057f20f883e');

    expect(
      verifyCampaignRoomSolution(2, {
        duplicatePassword: 'password',
        algorithm: 'argon2id',
        perUserSalt: true,
        argon2MemoryMiB: 7,
        argon2Iterations: 5,
        argon2Parallelism: 1,
      }).valid
    ).toBe(true);

    expect(
      verifyCampaignRoomSolution(2, {
        duplicatePassword: 'password',
        algorithm: 'argon2id',
        perUserSalt: true,
        argon2MemoryMiB: 8,
        argon2Iterations: 5,
        argon2Parallelism: 1,
      }).valid
    ).toBe(true);

    expect(
      verifyCampaignRoomSolution(2, {
        duplicatePassword: 'password',
        algorithm: 'argon2id',
        perUserSalt: true,
        argon2MemoryMiB: 8,
        argon2Iterations: 4,
        argon2Parallelism: 1,
      }).valid
    ).toBe(false);
  });

  it('Room 03: exhaustive evaluation of all 3,840 ACL permutations has 0 false positives and 0 false negatives', () => {
    const ids = Object.keys(ROOM3_RULE_DEFS);
    const perms = (arr: string[]): string[][] => {
      if (arr.length <= 1) return [arr];
      const out: string[][] = [];
      for (let i = 0; i < arr.length; i++) {
        const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
        for (const p of perms(rest)) out.push([arr[i], ...p]);
      }
      return out;
    };

    const fullPolicyProbes: Room3Probe[] = [
      ...ROOM3_PROBES,
      { id: 'x1', label: 'VPN SSH to Web-DMZ', srcIp: '10.8.0.42', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
      { id: 'x2', label: 'VPN Telnet to Bastion', srcIp: '10.8.0.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 23, expectedAction: 'DENY' },
      { id: 'x3', label: 'VPN RDP to Bastion', srcIp: '10.8.0.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 3389, expectedAction: 'DENY' },
      { id: 'x4', label: 'VPN SMB to Internal', srcIp: '10.8.0.42', dstIp: '10.20.40.15', dstLabel: 'Internal', protocol: 'TCP', port: 445, expectedAction: 'DENY' },
      { id: 'x5', label: 'External HTTPS to Bastion', srcIp: '198.51.100.14', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 443, expectedAction: 'DENY' },
      { id: 'x6', label: 'UDP 443 to Web-DMZ', srcIp: '198.51.100.14', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'UDP', port: 443, expectedAction: 'DENY' },
      { id: 'x7', label: 'UDP 53 to Web-DMZ', srcIp: '198.51.100.14', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'UDP', port: 53, expectedAction: 'DENY' },
    ];

    let mismatches = 0;
    for (const order of perms(ids)) {
      for (let mask = 0; mask < 32; mask++) {
        const rules = order.map((id, i) => ({
          id,
          action: mask & (1 << i) ? ('ALLOW' as const) : ('DENY' as const),
        }));
        const expectedFullPass = fullPolicyProbes.every((probe) => {
          const matched = rules.find((r) => matchesFirewallRule(ROOM3_RULE_DEFS[r.id], probe));
          return (matched ? matched.action : 'DENY') === probe.expectedAction;
        });
        const actualServerPass = verifyCampaignRoomSolution(3, { rules }).valid;
        if (actualServerPass !== expectedFullPass) mismatches++;
      }
    }
    expect(mismatches).toBe(0);

    const level3 = ROOMS.find((l) => l.id === 3)!;
    const analysis3 = getCampaignRoomSolutionAnalysis(3)!;
    expect(analysis3.rootCause).not.toMatch(/narrower downstream deny rules/i);
    expect(JSON.stringify(level3)).not.toMatch(/Lateral SMB/i);
    expect(JSON.stringify(analysis3)).not.toMatch(/Lateral SMB/i);
    expect(JSON.stringify(CAMPAIGN_TUTOR_SPECS[3])).not.toMatch(/Lateral SMB/i);
  });

  it('Room 04: accepts both primary frames [5, 6] and primary + corroborating [5, 6, 7], while rejecting invalid sets', () => {
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [5, 6], overrideKey: 'GATE-7492' }).valid).toBe(true);
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [5, 6, 7], overrideKey: 'GATE-7492' }).valid).toBe(true);
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [7, 5, 6], overrideKey: 'GATE-7492' }).valid).toBe(true);
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [5, 7], overrideKey: 'GATE-7492' }).valid).toBe(false);
    expect(verifyCampaignRoomSolution(4, { flaggedFrameIds: [5, 6, 4], overrideKey: 'GATE-7492' }).valid).toBe(false);
  });

  it('Room 05: enforces ISO SQL 3-valued logic (NULL/UNKNOWN) and accurate AST-based bypass summaries', () => {
    // 3VL: 1 = NULL -> UNKNOWN; NOT UNKNOWN -> UNKNOWN -> 0 rows
    const notNullEq = evaluateSimulatedSqlSandbox("' OR NOT (1 = NULL) --");
    expect(notNullEq.rows).toHaveLength(0);
    expect(notNullEq.bypassed).toBe(false);

    // 3VL: (1 = NULL) IS FALSE -> FALSE -> 0 rows
    const isFalseNullEq = evaluateSimulatedSqlSandbox("' OR (1 = NULL) IS FALSE --");
    expect(isFalseNullEq.rows).toHaveLength(0);
    expect(isFalseNullEq.bypassed).toBe(false);

    // 3VL: (1 = NULL) IS NULL -> TRUE -> all 4 rows
    const isNullNullEq = evaluateSimulatedSqlSandbox("' OR (1 = NULL) IS NULL --");
    expect(isNullNullEq.rows).toHaveLength(4);
    expect(isNullNullEq.bypassed).toBe(true);

    // 3VL: TRUE AND UNKNOWN -> UNKNOWN; FALSE OR UNKNOWN -> UNKNOWN; NOT (FALSE AND UNKNOWN) -> TRUE
    expect(evaluateSimulatedSqlSandbox("' OR (TRUE AND (1 = NULL)) --").rows).toHaveLength(0);
    expect(evaluateSimulatedSqlSandbox("' OR (FALSE OR (1 = NULL)) --").rows).toHaveLength(0);
    expect(evaluateSimulatedSqlSandbox("' OR NOT (FALSE AND (1 = NULL)) --").rows).toHaveLength(4);

    // Accurate explanation when comment truncates trailing AND status = 'active' even if user mentions status
    const lockedComment = evaluateSimulatedSqlSandbox("admin' OR status = 'locked' --");
    expect(lockedComment.bypassed).toBe(true);
    expect(lockedComment.technique).toBe('comment_truncation');
    expect(lockedComment.summary).not.toMatch(/operator precedence/i);

    const neqComment = evaluateSimulatedSqlSandbox("' OR status != 'active' --");
    expect(neqComment.bypassed).toBe(true);
    expect(neqComment.technique).toBe('comment_truncation');
    expect(neqComment.summary).not.toMatch(/operator precedence/i);

    // Genuine operator precedence bypass
    const prec = evaluateSimulatedSqlSandbox("admin' OR '1'='1");
    expect(prec.bypassed).toBe(true);
    expect(prec.technique).toBe('precedence_bypass');
    expect(prec.summary).toMatch(/operator precedence/i);
  });

  it('Room 06: uses RFC 8446 TLS 1.3 cipher-suite naming without nonstandard ECDHE-AES256-GCM', () => {
    const spec6 = JSON.stringify(CAMPAIGN_TUTOR_SPECS[6]);
    expect(spec6).toContain('TLS_AES_256_GCM_SHA384');
    expect(spec6).not.toContain('ECDHE-AES256-GCM');
  });

  it('Room 07: synthetic RS256 JWTs have valid 342-char signatures verifiable against synthetic JWKS public key and aligned timestamps', () => {
    const pubKey = crypto.createPublicKey({
      key: ROOM7_SYNTHETIC_JWKS_PUBLIC_JWK as unknown as crypto.JsonWebKey,
      format: 'jwk',
    });

    const s1 = ROOM7_SESSIONS.find((s) => s.id === 'sess-1')!;
    const s2 = ROOM7_SESSIONS.find((s) => s.id === 'sess-2')!;
    const s3 = ROOM7_SESSIONS.find((s) => s.id === 'sess-3')!;

    for (const signed of [s1, s3]) {
      const [h, p, sig] = signed.token.split('.');
      expect(sig.length).toBe(342);
      const valid = crypto.verify(
        'RSA-SHA256',
        Buffer.from(`${h}.${p}`, 'utf8'),
        pubKey,
        Buffer.from(sig, 'base64url')
      );
      expect(valid).toBe(true);
    }

    // sess-1 iat aligns with 2026-12-16T08:04:12Z
    const s1Payload = JSON.parse(Buffer.from(s1.token.split('.')[1], 'base64url').toString('utf8'));
    expect(new Date(s1Payload.iat * 1000).toISOString()).toBe('2026-12-16T08:04:12.000Z');
    // sess-2 remains unsigned alg:none
    expect(s2.token.endsWith('.')).toBe(true);
  });

  it('Rooms 08–10: telemetry, CloudTrail eventName, and frontend/backend Room 10 artifacts are technically accurate and aligned', () => {
    const spec8 = JSON.stringify(CAMPAIGN_TUTOR_SPECS[8]);
    expect(spec8).toMatch(/rundll32\.exe.*PROCESS_VM_READ.*lsass\.exe/);
    expect(spec8).toContain('(simulated ransomware binary)');
    expect(spec8).toContain('(simulated appliance WORM snapshot-lock service)');

    const spec9 = JSON.stringify(CAMPAIGN_TUTOR_SPECS[9]);
    expect(spec9).toContain('ListBuckets');
    expect(spec9).toContain('s3:ListAllMyBuckets');

    const spec10 = JSON.stringify(CAMPAIGN_TUTOR_SPECS[10]);
    expect(spec10).toContain('zod-validator-3.23.8.tgz');
    expect(spec10).toContain('71e84d91a04c221f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f');
    expect(spec10).toContain('npm_ci_release_01');
  });
});
