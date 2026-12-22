import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { createApp } from '../../server/app';
import {
  calculateCampaignRoomScore,
  ROOM10_TAMPERED_SHA256,
  ROOM6_TRUSTED_SHA256,
  verifyCampaignRoomSolution,
} from '../../server/campaignSpecs';
import { loadServerConfig } from '../../server/config';
import { DETERMINISTIC_REFERENCE_SCENARIOS } from '../../server/scenarioQuality';
import { LocalAtomicStore } from '../../server/store';
import { seedTestUsersEligibility } from '../helpers/eligibilityBackendHelper';
import { auditGeneratedScenarioIndependently } from './independentRubric';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

interface RoomTestVector {
  roomId: number;
  name: string;
  correct: Record<string, unknown>;
  alternativeValid: Record<string, unknown>;
  partialMissingControl: Record<string, unknown>;
  incorrect: Record<string, unknown>;
}

const ALL_10_ROOM_VECTORS: RoomTestVector[] = [
  {
    roomId: 1,
    name: 'Room 01 — Phishing Triage',
    correct: {
      verdicts: { 'mail-1': 'phishing', 'mail-2': 'safe', 'mail-3': 'phishing', 'mail-4': 'phishing' },
      isolatedDomain: 'rnicrosoft-sso.com',
    },
    alternativeValid: {
      verdicts: { 'mail-1': 'phishing', 'mail-2': 'safe', 'mail-3': 'phishing', 'mail-4': 'phishing' },
      isolatedDomain: '  RNICROSOFT-SSO.COM  ',
    },
    partialMissingControl: {
      verdicts: { 'mail-1': 'phishing', 'mail-2': 'safe', 'mail-3': 'phishing', 'mail-4': 'phishing' },
      isolatedDomain: '',
    },
    incorrect: {
      verdicts: { 'mail-1': 'safe', 'mail-2': 'phishing', 'mail-3': 'safe', 'mail-4': 'safe' },
      isolatedDomain: 'microsoft.com',
    },
  },
  {
    roomId: 2,
    name: 'Room 02 — Password Hashing (Argon2id & bcrypt)',
    correct: {
      duplicatePassword: 'password',
      algorithm: 'argon2id',
      perUserSalt: true,
      argon2MemoryMiB: 64,
      argon2Iterations: 3,
      argon2Parallelism: 1,
    },
    alternativeValid: {
      duplicatePassword: 'PASSWORD',
      algorithm: 'bcrypt',
      perUserSalt: true,
      bcryptCost: 14,
    },
    partialMissingControl: {
      duplicatePassword: 'password',
      algorithm: 'argon2id',
      perUserSalt: false,
      argon2MemoryMiB: 64,
      argon2Iterations: 3,
      argon2Parallelism: 1,
    },
    incorrect: {
      duplicatePassword: 'password123',
      algorithm: 'md5',
      perUserSalt: false,
      bcryptCost: 6,
    },
  },
  {
    roomId: 3,
    name: 'Room 03 — Firewall ACL First-Match & Implicit Deny',
    correct: {
      rules: [
        { id: 'r-ssh-vpn', action: 'ALLOW' },
        { id: 'r-https', action: 'ALLOW' },
        { id: 'r-any', action: 'DENY' },
        { id: 'r-smb', action: 'DENY' },
        { id: 'r-catchall', action: 'DENY' },
      ],
    },
    alternativeValid: {
      // Minimal valid policy relying on implicit DENY ANY ANY without explicit catchall
      rules: [
        { id: 'r-https', action: 'ALLOW' },
        { id: 'r-ssh-vpn', action: 'ALLOW' },
      ],
    },
    partialMissingControl: {
      // Blocks SSH from internet, but accidentally blocks legitimate VPN SSH too
      rules: [
        { id: 'r-any', action: 'DENY' },
        { id: 'r-ssh-vpn', action: 'ALLOW' },
        { id: 'r-https', action: 'ALLOW' },
      ],
    },
    incorrect: {
      rules: [
        { id: 'r-any', action: 'ALLOW' },
        { id: 'r-smb', action: 'ALLOW' },
      ],
    },
  },
  {
    roomId: 4,
    name: 'Room 04 — Packet Forensics (ARP Spoofing & Cleartext Leak)',
    correct: { flaggedFrameIds: [5, 6], overrideKey: 'GATE-7492' },
    alternativeValid: { flaggedFrameIds: [6, 5], overrideKey: ' gate-7492 ' },
    partialMissingControl: { flaggedFrameIds: [5], overrideKey: 'GATE-7492' },
    incorrect: { flaggedFrameIds: [1, 2], overrideKey: 'GATE-0000' },
  },
  {
    roomId: 5,
    name: 'Room 05 — SQL Injection Sandbox & Parameterized Queries',
    correct: { exploitPayload: "' OR 1=1 --", selectedPatch: 'prepared' },
    alternativeValid: { exploitPayload: "admin'--", selectedPatch: 'named_params' },
    partialMissingControl: { exploitPayload: "' OR 'a'='a", selectedPatch: 'strip_quotes' },
    incorrect: { exploitPayload: 'admin', selectedPatch: 'concat' },
  },
  {
    roomId: 6,
    name: 'Room 06 — DNS Poisoning & TLS Certificate Pinning',
    correct: {
      actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' },
      pinPrefix: ROOM6_TRUSTED_SHA256.slice(0, 8),
    },
    alternativeValid: {
      actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' },
      pinPrefix: ROOM6_TRUSTED_SHA256.toUpperCase().match(/.{1,2}/g)!.join(':'),
    },
    partialMissingControl: {
      actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' },
      pinPrefix: '7c4a', // Too short (< 8 hex chars)
    },
    incorrect: {
      actions: { A: 'pin_trust', B: 'reject_cert', C: 'quarantine_dns' },
      pinPrefix: 'deadbeef',
    },
  },
  {
    roomId: 7,
    name: 'Room 07 — Identity, JWT Allowlist & FIDO2 MFA',
    correct: {
      revokedIds: ['sess-2', 'sess-3'],
      jwtPolicy: 'strict_rs256_es256',
      validateClaims: true,
      mfaPolicy: 'fido2_webauthn',
      rotateCredentials: true,
    },
    alternativeValid: {
      revokedIds: ['sess-3', 'sess-2'],
      jwtPolicy: 'strict_rs256_es256',
      validateClaims: true,
      mfaPolicy: 'fido2_webauthn',
      rotateCredentials: true,
    },
    partialMissingControl: {
      // Legacy ambiguous MFA or omitted validateClaims must be rejected
      revokedIds: ['sess-2', 'sess-3'],
      jwtPolicy: 'strict_rs256_es256',
      validateClaims: true,
      mfaPolicy: 'fido2_number',
      rotateCredentials: true,
    },
    incorrect: {
      revokedIds: ['sess-1'],
      jwtPolicy: 'allow_none',
      validateClaims: false,
      mfaPolicy: 'sms',
      rotateCredentials: false,
    },
  },
  {
    roomId: 8,
    name: 'Room 08 — Ransomware Containment & Backup Integrity',
    correct: {
      isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'],
      shadowCmd: 'vssadmin',
      preserveEvidence: true,
      validateBackups: true,
    },
    alternativeValid: {
      isolatedIds: ['dc01', 'fs01', 'jump02', 'ws04'],
      shadowCmd: 'vssadmin',
      preserveEvidence: true,
      validateBackups: true,
    },
    partialMissingControl: {
      isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'],
      shadowCmd: 'vssadmin',
      preserveEvidence: true,
      validateBackups: false,
    },
    incorrect: {
      isolatedIds: ['web-dmz', 'backup-nas'],
      shadowCmd: 'cmd',
      preserveEvidence: false,
      validateBackups: false,
    },
  },
  {
    roomId: 9,
    name: 'Room 09 — Cloud SSRF, IMDSv2 & Least-Privilege IAM',
    correct: {
      blockLinkLocal: true,
      imdsVersion: 'v2',
      iamAction: 's3_get',
      iamResource: 'specific_bucket',
      revokeCompromisedCreds: true,
    },
    alternativeValid: {
      blockLinkLocal: true,
      imdsVersion: 'v2',
      iamAction: 's3_get',
      iamResource: 'specific_bucket',
      revokeCompromisedCreds: true,
    },
    partialMissingControl: {
      blockLinkLocal: true,
      imdsVersion: 'v2',
      iamAction: 's3_get',
      iamResource: 'specific_bucket',
      // Missing revokeCompromisedCreds
    },
    incorrect: {
      blockLinkLocal: false,
      imdsVersion: 'v1',
      iamAction: 'wildcard',
      iamResource: 'all_buckets',
      revokeCompromisedCreds: false,
    },
  },
  {
    roomId: 10,
    name: 'Room 10 — Supply Chain APT & Provenance Rebuild',
    correct: {
      selectedArtifact: 'auth-helper-2.4.1.tgz',
      hashPrefix: ROOM10_TAMPERED_SHA256.slice(0, 6),
      c2Domain: 'exfil-vault.badc2.net',
      sinkholeEnabled: true,
      rotatePipelineSecrets: true,
      rebuildAffectedDeployments: true,
    },
    alternativeValid: {
      selectedArtifact: 'auth-helper-2.4.1.tgz',
      hashPrefix: ROOM10_TAMPERED_SHA256.toUpperCase(),
      c2Domain: '  EXFIL-VAULT.BADC2.NET  ',
      sinkholeEnabled: true,
      rotatePipelineSecrets: true,
      rebuildAffectedDeployments: true,
    },
    partialMissingControl: {
      selectedArtifact: 'auth-helper-2.4.1.tgz',
      hashPrefix: ROOM10_TAMPERED_SHA256.slice(0, 6),
      c2Domain: 'exfil-vault.badc2.net',
      sinkholeEnabled: true,
      rotatePipelineSecrets: true,
      rebuildAffectedDeployments: false,
    },
    incorrect: {
      selectedArtifact: 'ui-icons-1.0.0.tgz',
      hashPrefix: '000000',
      c2Domain: 'cdn.example.com',
      sinkholeEnabled: false,
      rotatePipelineSecrets: false,
      rebuildAffectedDeployments: false,
    },
  },
];

describe('QA Campaign Grading Matrix — All 10 Original Rooms (Correct, Alternative, Partial, Incorrect)', () => {
  for (const vec of ALL_10_ROOM_VECTORS) {
    it(`${vec.name}: accepts correct & alternative answers and rejects partial & incorrect answers`, () => {
      expect(verifyCampaignRoomSolution(vec.roomId, vec.correct).valid).toBe(true);
      expect(verifyCampaignRoomSolution(vec.roomId, vec.alternativeValid).valid).toBe(true);

      const partialRes = verifyCampaignRoomSolution(vec.roomId, vec.partialMissingControl);
      expect(partialRes.valid).toBe(false);
      expect(partialRes.reason).toBeTruthy();

      const incorrectRes = verifyCampaignRoomSolution(vec.roomId, vec.incorrect);
      expect(incorrectRes.valid).toBe(false);
      expect(incorrectRes.reason).toBeTruthy();
    });
  }

  it('enforces sequential progression, server-tracked hints/mistakes penalties, and replay protection across all 10 rooms via API', async () => {
    const config = loadServerConfig({ dataDir: makeTempDir('breachroom-qa-campaign-') });
    const store = new LocalAtomicStore(config);
    await seedTestUsersEligibility(store, 'qa-campaign-player');
    const { app } = await createApp({
      config,
      store,
      enableFrontendMiddleware: false,
      tokenVerifier: async (token) => {
        if (token === 'qa-player-token') {
          return {
            uid: 'qa-campaign-player',
            email: 'qa-player@breachroom.test',
            name: 'QA Player',
            emailVerified: true,
          };
        }
        throw new Error('Invalid token');
      },
    });

    // Room 02 must be locked before Room 01 is cleared
    const lockedRes = await request(app)
      .post('/api/campaign/rooms/2/session')
      .set('Authorization', 'Bearer qa-player-token');
    expect(lockedRes.status).toBe(403);

    // Clear all 10 rooms sequentially via authoritative server session endpoints
    for (const vec of ALL_10_ROOM_VECTORS) {
      const startRes = await request(app)
        .post(`/api/campaign/rooms/${vec.roomId}/session`)
        .set('Authorization', 'Bearer qa-player-token');
      expect(startRes.status).toBe(200);
      const sessionId = startRes.body.sessionId as string;

      // Test hint reveal & incorrect submission on Room 01
      if (vec.roomId === 1) {
        const hintRes = await request(app)
          .post(`/api/campaign/sessions/${sessionId}/hints`)
          .set('Authorization', 'Bearer qa-player-token');
        expect(hintRes.status).toBe(200);
        expect(hintRes.body.hintsRevealed).toBe(1);

        const wrongRes = await request(app)
          .post(`/api/campaign/rooms/1/complete`)
          .set('Authorization', 'Bearer qa-player-token')
          .send({ sessionId, solution: vec.incorrect });
        expect(wrongRes.status).toBe(422);
        expect(wrongRes.body.mistakes).toBe(1);
      }

      const completeRes = await request(app)
        .post(`/api/campaign/rooms/${vec.roomId}/complete`)
        .set('Authorization', 'Bearer qa-player-token')
        .send({
          sessionId,
          solution: vec.roomId % 2 === 0 ? vec.alternativeValid : vec.correct,
          callsign: 'QA_Operator',
        });
      expect(completeRes.status).toBe(200);
      expect(completeRes.body.roomScore).toBeGreaterThanOrEqual(250);

      // Verify hint + mistake penalty applied server-side on Room 01
      if (vec.roomId === 1) {
        expect(completeRes.body.hintsUsed).toBe(1);
        expect(completeRes.body.mistakes).toBe(1);
        const expected = calculateCampaignRoomScore({
          roomId: 1,
          elapsedSeconds: completeRes.body.elapsedSeconds,
          hintsUsed: 1,
          mistakes: 1,
        });
        expect(completeRes.body.roomScore).toBe(expected);
      }

      // Replay completion on same session must fail with 409
      const replayRes = await request(app)
        .post(`/api/campaign/rooms/${vec.roomId}/complete`)
        .set('Authorization', 'Bearer qa-player-token')
        .send({ sessionId, solution: vec.correct });
      expect(replayRes.status).toBe(409);
    }

    // Verify final progress shows all 10 rooms cleared & grand_escape unlocked
    const progRes = await request(app)
      .get('/api/account/progress')
      .set('Authorization', 'Bearer qa-player-token');
    expect(progRes.status).toBe(200);
    expect(Object.keys(progRes.body.progress.completedRooms)).toHaveLength(10);
    expect(progRes.body.progress.unlockedAchievements).toContain('grand_escape');
  });

  it('independently audits all 4 built-in deterministic reference scenarios with zero High/Critical findings', () => {
    for (const diff of ['Easy', 'Medium', 'Hard', 'Expert'] as const) {
      const scenario = DETERMINISTIC_REFERENCE_SCENARIOS[diff];
      const audit = auditGeneratedScenarioIndependently(scenario);
      expect(audit.findings.filter((f) => f.severity === 'Critical' || f.severity === 'High')).toEqual([]);
      expect(audit.passed).toBe(true);
      expect(audit.independentQualityScore).toBeGreaterThanOrEqual(90);
    }
  });
});
