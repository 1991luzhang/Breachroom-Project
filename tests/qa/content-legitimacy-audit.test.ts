import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOMS } from '../../src/data/levels';
import {
  CAMPAIGN_ROOM_SPECS,
  CAMPAIGN_TUTOR_SPECS,
  ROOM6_TRUSTED_SHA256,
  ROOM10_TAMPERED_SHA256,
  calculateCampaignRoomScore,
  verifyCampaignRoomSolution,
} from '../../server/campaignSpecs';
import {
  ROOM3_PROBES,
  evaluateSimulatedSqlSandbox,
} from '../../shared/campaignNormalization';
import { getAllAcademyChallenges } from '../../server/academy';
import { gradeAcademySubmission } from '../../server/academy/grader';
import { validateAcademyChallenges } from '../../server/academy/validator';
import { SEED_FALLBACK_POOL_SCENARIOS } from '../../server/fallbackPool';
import { ALL_DYNAMIC_DOMAINS } from '../../shared/dynamicDomains';
import {
  EVIDENCE_CONTENT_SPOILER_PATTERN,
  EVIDENCE_LABEL_SPOILER_PATTERN,
  validateScenarioQuality,
} from '../../server/scenarioQuality';
import {
  computeScenarioQualityScore,
  evaluateQualityGate,
  runDeterministicQualityChecks,
  type QualityIssue,
} from '../../server/scenarioPipeline';

const WORKSPACE_ROOT = path.resolve(__dirname, '../..');

describe('Comprehensive Cybersecurity Content Accuracy & Legitimacy Audit', () => {
  describe('1. Campaign Mode (All 10 Rooms)', () => {
    it('preserves all 10 campaign room definitions and historical scoring constants', () => {
      expect(ROOMS).toHaveLength(10);
      expect(Object.keys(CAMPAIGN_ROOM_SPECS)).toHaveLength(10);
      expect(Object.keys(CAMPAIGN_TUTOR_SPECS)).toHaveLength(10);

      // Verify historical competitive scoring formula is untouched
      expect(calculateCampaignRoomScore({ roomId: 1, hintsUsed: 0, mistakes: 0 })).toBe(1000);
      expect(calculateCampaignRoomScore({ roomId: 1, hintsUsed: 1, mistakes: 0 })).toBe(925);
      expect(calculateCampaignRoomScore({ roomId: 1, hintsUsed: 0, mistakes: 1 })).toBe(960);
      expect(calculateCampaignRoomScore({ roomId: 10, hintsUsed: 0, mistakes: 0 })).toBe(2500);
    });

    it('contains zero pre-submission answer leakage in threatIntel briefings', () => {
      const forbiddenPerRoom: Record<number, RegExp[]> = {
        1: [/rnicrosoft-sso\.com/i],
        2: [/"password"/i],
        4: [/GATE-7492/i],
        6: [/7c4a8d09/i],
        8: [/vssadmin/i],
        10: [/9f8e7d6c/i, /exfil-vault\.badc2\.net/i, /auth-helper-2\.4\.1\.tgz/i],
      };

      for (const room of ROOMS) {
        const serializedIntel = JSON.stringify(room.threatIntel);
        const patterns = forbiddenPerRoom[room.id] ?? [];
        for (const pattern of patterns) {
          expect(
            serializedIntel,
            `Room ${room.id} threatIntel must not leak answer token matching ${pattern}`
          ).not.toMatch(pattern);
        }
      }
    });

    it('maintains Room 4 L2/L3 subnet/gateway consistency and valid DNS query syntax', () => {
      const room4Source = fs.readFileSync(
        path.join(WORKSPACE_ROOT, 'src/components/puzzles/Room04PacketForensics.tsx'),
        'utf8'
      );
      expect(room4Source).toContain('10.10.2.10');
      expect(room4Source).toContain('10.10.2.15');
      expect(room4Source).not.toMatch(/Standard query[^\n]*Answer:/i);

      const tutorSpec4 = CAMPAIGN_TUTOR_SPECS[4];
      const pcapArtifact = tutorSpec4.visibleArtifacts.find((a) => a.id === 'pcap-frames');
      expect(pcapArtifact?.content).toContain('10.10.2.10');
      expect(pcapArtifact?.content).toContain('10.10.2.15');
      expect(pcapArtifact?.content).not.toMatch(/Standard query[^\n]*Answer:/i);
    });

    it('uses unrelated placeholder examples in Room 6 and Room 10 fingerprint inputs', () => {
      const room6Source = fs.readFileSync(
        path.join(WORKSPACE_ROOT, 'src/components/puzzles/Room06DnsTls.tsx'),
        'utf8'
      );
      const room10Source = fs.readFileSync(
        path.join(WORKSPACE_ROOT, 'src/components/puzzles/Room10SupplyChain.tsx'),
        'utf8'
      );

      expect(room6Source).not.toMatch(/placeholder\s*=\s*["'`][^"'`]*7c4a8d09/i);
      expect(room10Source).not.toMatch(/placeholder\s*=\s*["'`][^"'`]*9f8e7d6c/i);
    });

    it('removes answer-disclosing option labels across Campaign puzzles and accepts both prepared and named_params in Room 5', () => {
      const puzzleDir = path.join(WORKSPACE_ROOT, 'src/components/puzzles');
      const puzzleFiles = fs
        .readdirSync(puzzleDir)
        .filter((f) => /^Room\d+.*\.tsx$/.test(f))
        .sort();
      expect(puzzleFiles).toHaveLength(10);

      for (const file of puzzleFiles) {
        const src = fs.readFileSync(path.join(puzzleDir, file), 'utf8');
        expect(
          src,
          `${file} must not include correctness tags in option labels`
        ).not.toMatch(/\(\s*(?:Vulnerable(?:\s+to\b[^)]*)?|Bypassable|Recommended\s+for\b[^)]*|Valid\s+for\b[^)]*|Stops\s+fatigue[^)]*)\s*\)/i);
      }

      const room5Source = fs.readFileSync(path.join(puzzleDir, 'Room05SqlInjection.tsx'), 'utf8');
      for (const neutralLabel of [
        'Implementation A',
        'Implementation B',
        'Implementation C',
        'Implementation D',
      ]) {
        expect(room5Source).toContain(neutralLabel);
      }

      const room2Source = fs.readFileSync(path.join(puzzleDir, 'Room02Hashing.tsx'), 'utf8');
      expect(room2Source).not.toMatch(/Recommended:\s*cost\s*12/i);
      expect(room2Source).not.toMatch(/OWASP baseline:.*19 MiB/i);

      expect(
        verifyCampaignRoomSolution(5, {
          exploitPayload: "' OR 1=1 --",
          selectedPatch: 'prepared',
          strictValidation: false,
        }).valid
      ).toBe(true);
      expect(
        verifyCampaignRoomSolution(5, {
          exploitPayload: "admin' --",
          selectedPatch: 'named_params',
          strictValidation: true,
        }).valid
      ).toBe(true);
      expect(
        verifyCampaignRoomSolution(5, {
          exploitPayload: "' OR 1=1 --",
          selectedPatch: 'concat',
          strictValidation: true,
        }).valid
      ).toBe(false);
      expect(
        verifyCampaignRoomSolution(5, {
          exploitPayload: "' OR 1=1 --",
          selectedPatch: 'escape-naive',
          strictValidation: true,
        }).valid
      ).toBe(false);
    });

    it('authoritatively validates canonical solutions and rejects defective submissions across all 10 rooms', () => {
      const canonicalPayloads: Record<number, Record<string, unknown>> = {
        1: {
          verdicts: {
            'mail-1': 'phishing',
            'mail-2': 'safe',
            'mail-3': 'phishing',
            'mail-4': 'phishing',
          },
          isolatedDomain: 'rnicrosoft-sso.com',
        },
        2: {
          duplicatePassword: 'password',
          algorithm: 'argon2id',
          perUserSalt: true,
          argon2MemoryMiB: 64,
          argon2Iterations: 3,
          argon2Parallelism: 1,
        },
        3: {
          rules: [
            { id: 'r-https', action: 'ALLOW' },
            { id: 'r-ssh-vpn', action: 'ALLOW' },
            { id: 'r-any', action: 'DENY' },
            { id: 'r-smb', action: 'DENY' },
            { id: 'r-catchall', action: 'DENY' },
          ],
        },
        4: {
          flaggedFrameIds: [5, 6],
          overrideKey: 'GATE-7492',
        },
        5: {
          exploitPayload: "' OR '1'='1",
          selectedPatch: 'prepared',
        },
        6: {
          actions: { A: 'reject_cert', B: 'quarantine_dns', C: 'pin_trust' },
          pinPrefix: ROOM6_TRUSTED_SHA256.slice(0, 8),
        },
        7: {
          revokedIds: ['sess-2', 'sess-3'],
          jwtPolicy: 'strict_rs256_es256',
          validateClaims: true,
          mfaPolicy: 'fido2_webauthn',
          rotateCredentials: true,
        },
        8: {
          isolatedIds: ['ws04', 'jump02', 'fs01', 'dc01'],
          shadowCmd: 'vssadmin',
          preserveEvidence: true,
          validateBackups: true,
        },
        9: {
          blockLinkLocal: true,
          imdsVersion: 'v2',
          iamAction: 's3_get',
          iamResource: 'specific_bucket',
          revokeCompromisedCreds: true,
        },
        10: {
          selectedArtifact: 'auth-helper-2.4.1.tgz',
          hashPrefix: ROOM10_TAMPERED_SHA256.slice(0, 8),
          c2Domain: 'exfil-vault.badc2.net',
          sinkholeEnabled: true,
          rotatePipelineSecrets: true,
          rebuildAffectedDeployments: true,
        },
      };

      for (let roomId = 1; roomId <= 10; roomId++) {
        const pass = verifyCampaignRoomSolution(roomId, canonicalPayloads[roomId]);
        expect(pass.valid, `Room ${roomId} canonical solution should pass: ${pass.reason}`).toBe(
          true
        );

        const failEmpty = verifyCampaignRoomSolution(roomId, {});
        expect(failEmpty.valid, `Room ${roomId} empty payload should fail`).toBe(false);
      }
    });

    it('enforces zero pre-submission spoilers across Rooms 01–10 briefings, objectives, failed feedback, and validates domain accuracy invariants', () => {
      const byId = new Map(ROOMS.map((r) => [r.id, r]));

      // Briefings & objectives must not prematurely reveal answers
      expect(`${byId.get(1)!.briefing} ${byId.get(1)!.objective}`).not.toMatch(/payroll.*benign|rnicrosoft-sso\.com|Message 01/i);
      expect(byId.get(2)!.objective).not.toMatch(/Argon2id|bcrypt|cost\s*12|19 MiB|64 MiB/i);
      expect(`${byId.get(3)!.briefing} ${byId.get(3)!.objective}`).not.toMatch(/Legacy Troubleshoot|r-any/i);
      expect(`${byId.get(6)!.briefing} ${byId.get(6)!.objective}`).not.toMatch(/Capture B.*poisoned|Capture C.*trusted/i);
      expect(`${byId.get(8)!.briefing} ${byId.get(8)!.objective}`).not.toMatch(/Web-DMZ|Backup-NAS|\b4\s+compromised\b/i);
      expect(byId.get(9)!.objective).not.toMatch(/s3:GetObject|corp-public-assets|ASIA\.\.\.LEAKED/i);
      expect(`${byId.get(10)!.briefing} ${byId.get(10)!.objective}`).not.toMatch(/auth-helper-2\.4\.1\.tgz|npm_ci_release_04|auth-api-prod|billing-worker-prod/i);

      // Room 06 & Room 10 SHA-256 digests are exact 64-hex characters
      expect(ROOM6_TRUSTED_SHA256).toMatch(/^[0-9a-f]{64}$/);
      expect(ROOM10_TAMPERED_SHA256).toMatch(/^[0-9a-f]{64}$/);

      // Room 03 includes comprehensive boundary probes (13 total)
      expect(ROOM3_PROBES.length).toBeGreaterThanOrEqual(13);

      // Room 05 distinguishes unauthorized retrieval (j.miller' OR '1'='1) from authentication bypass
      const retrievalRes = evaluateSimulatedSqlSandbox("j.miller' OR '1'='1");
      expect(retrievalRes.outcome).toBe('unauthorized_retrieval');
      expect(retrievalRes.bypassed).toBe(false);
      expect(retrievalRes.rows.length).toBeGreaterThan(1);

      // Failed-submission messages must not disclose target answers
      expect(
        verifyCampaignRoomSolution(2, { duplicatePassword: 'wrong', algorithm: 'argon2id', perUserSalt: true, argon2MemoryMiB: 64, argon2Iterations: 3, argon2Parallelism: 1 }).reason
      ).not.toMatch(/j\.miller|s\.patel|"password"/i);
      expect(
        verifyCampaignRoomSolution(4, { flaggedFrameIds: [1, 2], overrideKey: 'WRONG' }).reason
      ).not.toMatch(/Frame #5|Frame #6|HTTP POST|Layer 7|GATE-7492/i);
      expect(
        verifyCampaignRoomSolution(6, { actions: { A: 'pin_trust', B: 'pin_trust', C: 'pin_trust' }, pinPrefix: 'deadbeef' }).reason
      ).not.toMatch(/Capture A|Capture B|Capture C|7c4a8d09/i);
      expect(
        verifyCampaignRoomSolution(7, { revokedIds: ['sess-1'], jwtPolicy: 'allow_none', validateClaims: false, mfaPolicy: 'sms', rotateCredentials: false }).reason
      ).not.toMatch(/sess-2|sess-3|RS256|FIDO2/i);
      expect(
        verifyCampaignRoomSolution(8, { isolatedIds: ['webdmz'], shadowCmd: 'certutil', preserveEvidence: false, validateBackups: false }).reason
      ).not.toMatch(/Web-DMZ|Backup-NAS|FileShare-01|vssadmin/i);
      expect(
        verifyCampaignRoomSolution(9, { blockLinkLocal: false, imdsVersion: 'v1', revokeCompromisedCreds: false, iamAction: 'wildcard', iamResource: 'all_buckets' }).reason
      ).not.toMatch(/s3:GetObject|corp-public-assets|ASIA\.\.\.LEAKED/i);
      expect(
        verifyCampaignRoomSolution(10, { selectedArtifact: 'ui-icons-1.0.0.tgz', hashPrefix: '000000', c2Domain: 'wrong.example', sinkholeEnabled: false, rotatePipelineSecrets: false, rebuildAffectedDeployments: false }).reason
      ).not.toMatch(/auth-helper-2\.4\.1\.tgz|9f8e7d6c|exfil-vault/i);
    });
  });

  describe('2. Training Academy (All 100 Predefined Challenges)', () => {
    const challenges = getAllAcademyChallenges();

    it('passes full 100-challenge validator with zero errors and zero warnings', () => {
      expect(challenges).toHaveLength(100);
      const report = validateAcademyChallenges(challenges, { enforceFullCatalogCount: true });
      expect(report.totalChallenges).toBe(100);
      expect(report.errors).toEqual([]);
      expect(report.warnings).toEqual([]);
      expect(report.valid).toBe(true);
    });

    it('grades all 100 canonical solutions at 100% and accepts all verified alternatives', () => {
      for (const ch of challenges) {
        const canonicalAnswers: Record<string, string | string[]> = {};
        for (const r of ch.gradingRules) {
          canonicalAnswers[r.fieldId] = r.canonicalAnswer;
        }
        const canonicalResult = gradeAcademySubmission(ch, canonicalAnswers);
        expect(
          canonicalResult.correct,
          `${ch.challengeId} canonical submission failed: ${canonicalResult.feedbackSummary}`
        ).toBe(true);
        expect(canonicalResult.scorePercent, `${ch.challengeId} canonical scorePercent`).toBe(100);

        for (let idx = 0; idx < (ch.verifiedAlternativeSubmissions ?? []).length; idx++) {
          const alt = ch.verifiedAlternativeSubmissions![idx];
          const merged = { ...canonicalAnswers, ...alt };
          const altResult = gradeAcademySubmission(ch, merged);
          expect(
            altResult.correct,
            `${ch.challengeId} alternative #${idx + 1} failed: ${altResult.feedbackSummary}`
          ).toBe(true);
        }
      }
    });

    it('enforces k8s-08 boolean flag accuracy (rejects allow-snippet-annotations: "true", accepts "false")', () => {
      const k8s08 = challenges.find((c) => c.challengeId === 'k8s-08');
      expect(k8s08).toBeDefined();
      const base: Record<string, string | string[]> = {};
      for (const r of k8s08!.gradingRules) base[r.fieldId] = r.canonicalAnswer;

      const wrongTrue = gradeAcademySubmission(k8s08!, {
        ...base,
        controller_cm_flag: 'allow-snippet-annotations: "true"',
      });
      const flagField = wrongTrue.fieldResults.find((r) => r.fieldId === 'controller_cm_flag');
      expect(flagField?.status).toBe('incorrect');
      expect(wrongTrue.correct).toBe(false);

      const validFalse = gradeAcademySubmission(k8s08!, {
        ...base,
        controller_cm_flag: 'allow-snippet-annotations: "false"',
      });
      expect(validFalse.correct).toBe(true);
    });

    it('accepts legacy Cisco IOS ip vrf forwarding syntax in l2-09', () => {
      const l209 = challenges.find((c) => c.challengeId === 'l2-09');
      expect(l209).toBeDefined();
      const base: Record<string, string | string[]> = {};
      for (const r of l209!.gradingRules) base[r.fieldId] = r.canonicalAnswer;

      const legacyResult = gradeAcademySubmission(l209!, {
        ...base,
        remediation:
          'Assign interface Gi0/12 to VRF_DEV using ip vrf forwarding VRF_DEV and isolate the development tenant route table from PROD_CORP',
      });
      expect(legacyResult.correct).toBe(true);
    });

    it('rejects Cisco CLI polarity-inverted "no <command>" remediation answers', () => {
      const l201 = challenges.find((c) => c.challengeId === 'l2-01');
      expect(l201).toBeDefined();
      const base: Record<string, string | string[]> = {};
      for (const r of l201!.gradingRules) base[r.fieldId] = r.canonicalAnswer;

      const remRule = l201!.gradingRules.find((r) => r.fieldId === 'fix_access_cmd');
      expect(remRule).toBeDefined();
      const canonicalStr = Array.isArray(remRule!.canonicalAnswer)
        ? remRule!.canonicalAnswer.join(' ')
        : remRule!.canonicalAnswer;
      const inverted = gradeAcademySubmission(l201!, {
        ...base,
        fix_access_cmd: `no ${canonicalStr}`,
      });
      const remRes = inverted.fieldResults.find((r) => r.fieldId === 'fix_access_cmd');
      expect(remRes?.status).toBe('incorrect');
      expect(inverted.correct).toBe(false);
    });

    it('prevents bypassing critical fields even when non-critical fields are correct (aaa-06)', () => {
      const aaa06 = challenges.find((c) => c.challengeId === 'aaa-06');
      expect(aaa06).toBeDefined();
      const base: Record<string, string | string[]> = {};
      for (const r of aaa06!.gradingRules) base[r.fieldId] = r.canonicalAnswer;

      const badCritical = gradeAcademySubmission(aaa06!, {
        ...base,
        matched_rule_order: 'Rule 99 — nonexistent',
      });
      expect(badCritical.correct).toBe(false);
      expect(badCritical.criticalGateFailed).toBe(true);
    });

    it('explicitly labels simulated CVE-2026-* identifiers in Vulnerability & Patch Management briefings', () => {
      const vpmChallenges = challenges.filter((c) => c.challengeId.startsWith('vpm-'));
      expect(vpmChallenges).toHaveLength(10);
      for (const ch of vpmChallenges) {
        const combinedText = [
          ch.briefing,
          ...ch.evidence.map((e) => e.content),
        ].join('\n');
        if (/CVE-2026-/i.test(combinedText)) {
          expect(
            ch.briefing,
            `${ch.challengeId} uses simulated CVE-2026-* and must clearly note simulated training CVE framing`
          ).toMatch(/fictional training scenario|simulated training cve/i);
        }
      }
    });
  });

  describe('3. Prevalidated Dynamic Fallback Pool (All 92 Scenarios Across 23 Domains × 4 Difficulties)', () => {
    it('contains 92 scenarios covering every (difficulty, domain) pair that all pass deterministic validation and score >= 95/100', () => {
      expect(SEED_FALLBACK_POOL_SCENARIOS).toHaveLength(92);

      const coveredPairs = new Set(
        SEED_FALLBACK_POOL_SCENARIOS.map(
          (s) => `${s.difficulty}::${s.domain.trim()}`
        )
      );
      for (const diff of ['Easy', 'Medium', 'Hard', 'Expert'] as const) {
        for (const domain of ALL_DYNAMIC_DOMAINS) {
          expect(
            coveredPairs.has(`${diff}::${domain}`),
            `Missing prevalidated seed fallback scenario for (${diff}, ${domain})`
          ).toBe(true);
        }
      }

      for (const scenario of SEED_FALLBACK_POOL_SCENARIOS) {
        const quality = validateScenarioQuality(scenario, {
          enforceDifficultyArtifactBounds: true,
        });
        expect(
          quality.valid,
          `${scenario.incidentId ?? scenario.id} failed validateScenarioQuality: ${quality.errors.join('; ')}`
        ).toBe(true);
        expect(quality.errors).toEqual([]);

        for (const ev of scenario.evidence) {
          expect(
            EVIDENCE_LABEL_SPOILER_PATTERN.test(ev.label),
            `${scenario.incidentId ?? scenario.id} evidence label "${ev.label}" must not contain spoilers`
          ).toBe(false);
        }

        const det = runDeterministicQualityChecks(scenario);
        expect(det.issues, `${scenario.incidentId ?? scenario.id} deterministic issues`).toEqual(
          []
        );

        const rubricScore = computeScenarioQualityScore({ issues: det.issues });
        expect(rubricScore.totalScore).toBeGreaterThanOrEqual(95);
        expect(rubricScore.autoRejected).toBe(false);
      }
    });

    it('tracks contentVersion 2.0 on revised pool scenarios and 1.0 on unchanged scenarios', () => {
      const byIncidentId = new Map(
        SEED_FALLBACK_POOL_SCENARIOS.map((s) => [s.incidentId ?? s.id, s.contentVersion ?? '1.0'])
      );
      expect(byIncidentId.get('INC-REF-H01')).toBe('2.0');
      expect(byIncidentId.get('INC-REF-X01')).toBe('2.0');
      expect(byIncidentId.get('INC-POOL-X02')).toBe('2.0');
      expect(byIncidentId.get('INC-REF-E01')).toBe('1.0');
    });
  });

  describe('4. Dynamic Generation Quality Gate & Rubric Hardening', () => {
    it('flags spoiler evidence labels and inline editorial spoiler comments in validateScenarioQuality', () => {
      const base = structuredClone(SEED_FALLBACK_POOL_SCENARIOS[0]);
      base.evidence[0].label = `${base.evidence[0].label} (Root Cause)`;
      const res = validateScenarioQuality(base, { enforceDifficultyArtifactBounds: true });
      expect(res.valid).toBe(false);
      expect(res.errors.some((e) => /spoiler/i.test(e))).toBe(true);

      const inlineSpoiler = structuredClone(SEED_FALLBACK_POOL_SCENARIOS[0]);
      inlineSpoiler.evidence[0].content = `${inlineSpoiler.evidence[0].content}\n// BUG: checks protocol only`;
      expect(EVIDENCE_CONTENT_SPOILER_PATTERN.test(inlineSpoiler.evidence[0].content)).toBe(true);
      const res2 = validateScenarioQuality(inlineSpoiler, { enforceDifficultyArtifactBounds: true });
      expect(res2.valid).toBe(false);
      expect(res2.errors.some((e) => /editorial spoiler comment/i.test(e))).toBe(true);
    });

    it('auto-rejects scenarios with critical technical errors, unsafe remediation, or failed blind solve', () => {
      const techIssue: QualityIssue = {
        id: 'det-tech-1',
        severity: 'critical',
        criterion: 'technical_accuracy',
        targetSection: 'evidence',
        description: 'Invalid subnet /33 mask in firewall config',
        suggestedFix: 'Use valid IPv4 CIDR /0-/32',
        source: 'deterministic',
      };
      const techScore = computeScenarioQualityScore({ issues: [techIssue] });
      expect(techScore.autoRejected).toBe(true);
      expect(techScore.totalScore).toBeLessThan(95);

      const unsolvableScore = computeScenarioQualityScore({
        issues: [],
        blindSolve: {
          derivedRootCause: 'Unknown',
          supportingEvidenceCitations: [],
          proposedRemediation: 'None',
          competingHypotheses: [],
          missingInformationGaps: ['Missing firewall ACL'],
          solvableFromEvidenceAlone: false,
          confidence: 'low',
          tokensUsed: 100,
        },
      });
      expect(unsolvableScore.autoRejected).toBe(true);
      expect(unsolvableScore.totalScore).toBeLessThan(95);

      const gate = evaluateQualityGate({
        deterministicIssues: [techIssue],
        blindSolve: null,
        technicalReview: null,
      });
      expect(gate.passed).toBe(false);
    });

    it('never bypasses strictQualityGate on Stage 3B unavailability in server/gemini.ts', () => {
      const geminiSource = fs.readFileSync(
        path.join(WORKSPACE_ROOT, 'server/gemini.ts'),
        'utf8'
      );
      // Ensure the old unsafe skip-bypass comment/branch is not present
      expect(geminiSource).not.toMatch(/skipQualityGate\s*=\s*true/);
    });
  });
});
