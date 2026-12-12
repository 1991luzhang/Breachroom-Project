import { describe, expect, it } from 'vitest';
import {
  canonicalizeLabeledDigestsInScenario,
  expandDeterministicDigestHex,
} from '../../server/scenarioPipeline';
import { validateScenarioQuality } from '../../server/scenarioQuality';
import { parseEvidenceArtifact } from '../../src/utils/evidenceParser';

describe('QA Evidence Formatting & Parser Audit — Cloud Telemetry Formats', () => {
  it('parses CloudTrail NDJSON / JSONL streams into structured JSON without mutating raw text', () => {
    const raw = [
      '{"eventTime":"2026-04-12T10:15:02Z","eventSource":"sts.amazonaws.com","eventName":"AssumeRole","sourceIPAddress":"198.51.100.44"}',
      '{"eventTime":"2026-04-12T10:15:18Z","eventSource":"iam.amazonaws.com","eventName":"AttachRolePolicy","sourceIPAddress":"198.51.100.44"}',
    ].join('\n');

    const parsed = parseEvidenceArtifact({
      id: 'ev-ct',
      label: 'AWS CloudTrail Security Events',
      category: 'Cloud IAM Telemetry',
      formatHint: 'json',
      content: raw,
    });

    expect(parsed.format).toBe('json');
    if (parsed.format === 'json') {
      expect(Array.isArray(parsed.parsed)).toBe(true);
      expect((parsed.parsed as unknown[]).length).toBe(2);
    }
  });

  it('parses AWS VPC Flow Log v2 records into structured packet/flow entries', () => {
    const raw = [
      'version account-id interface-id srcaddr dstaddr srcport dstport protocol packets bytes start end action log-status',
      '2 123456789012 eni-0a1b2c3d 10.0.1.15 198.51.100.44 49152 443 6 12 4800 1712912400 1712912460 ACCEPT OK',
      '2 123456789012 eni-0a1b2c3d 10.0.1.15 203.0.113.88 53104 53 17 4 320 1712912410 1712912420 REJECT OK',
    ].join('\n');

    const parsed = parseEvidenceArtifact({
      id: 'ev-vpc',
      label: 'AWS VPC Flow Logs',
      category: 'Network Flow',
      formatHint: 'pcap',
      content: raw,
    });

    expect(parsed.format).toBe('pcap');
    if (parsed.format === 'pcap') {
      expect(parsed.packets).toHaveLength(2);
      expect(parsed.packets[0].protocol).toBe('TCP');
      expect(parsed.packets[0].source).toBe('10.0.1.15:49152');
      expect(parsed.packets[0].destination).toBe('198.51.100.44:443');
      expect(parsed.packets[0].length).toBe('4800');
      expect(parsed.packets[1].protocol).toBe('UDP');
      expect(parsed.packets[1].info).toContain('REJECT');
    }
  });

  it('gracefully falls back to raw viewer for unstructured single-line text', () => {
    const raw = 'Host executed suspicious child process from temp directory.';
    const parsed = parseEvidenceArtifact({
      id: 'ev-raw',
      label: 'Analyst Note',
      category: 'Summary',
      content: raw,
    });

    expect(parsed.format).toBe('raw');
    if (parsed.format === 'raw') {
      expect(parsed.lines).toHaveLength(1);
      expect(parsed.lines[0].raw).toBe(raw);
    }
  });

  it('deterministically canonicalizes abbreviated SHA-256, SHA-1, and MD5 digests across evidence and solution fields without mutating ellipsis-truncated hashes', () => {
    const h1 = expandDeterministicDigestHex('sha256', '7a8b9c0d1e2f');
    const h2 = expandDeterministicDigestHex('sha256', '111222333444');
    const h3 = expandDeterministicDigestHex('sha256', '999888777666');
    const hSha1 = expandDeterministicDigestHex('sha1', 'a1b2c3d4e5f6');
    const hMd5 = expandDeterministicDigestHex('md5', '001122334455');
    expect(h1).toHaveLength(64);
    expect(h2).toHaveLength(64);
    expect(h3).toHaveLength(64);
    expect(hSha1).toHaveLength(40);
    expect(hMd5).toHaveLength(32);
    expect(h1.startsWith('7a8b9c0d1e2f')).toBe(true);
    expect(h2).not.toBe(h3);

    const rawScenario = {
      difficulty: 'Expert' as const,
      title: 'Supply Chain Container Image Tampering',
      domain: 'Container & Kubernetes Security',
      briefing:
        'Production nodes deployed an unauthorized container digest from 10.20.4.12 while registry audit logs flagged digest 999888777666.',
      objective:
        'Correlate the Kubernetes deployment manifest, registry audit telemetry, and SBOM attestation to determine why the tampered image executed.',
      evidence: [
        {
          id: 'ev-1',
          label: 'Kubernetes Deployment Spec',
          category: 'Manifest',
          content: [
            'apiVersion: apps/v1',
            'kind: Deployment',
            'metadata: { name: payments-api }',
            'image: registry.corp/payments-api@sha256:7a8b9c0d1e2f',
            'nodeSelector: prod-pool',
          ].join('\n'),
        },
        {
          id: 'ev-2',
          label: 'Admission Controller Policy',
          category: 'Config',
          content: [
            'policy: image-signature-verify',
            'mode: audit-only',
            'registryHost: 10.20.4.12',
            'allowedNamespace: payments-prod',
            'truncatedPreview: sha256:deadbeefcafebabe...',
          ].join('\n'),
        },
        {
          id: 'ev-3',
          label: 'Registry Attestation Log',
          category: 'Audit Log',
          content: [
            '2026-12-12T10:01:00Z host=10.20.4.12 expected sha256: 111222333444',
            '2026-12-12T10:01:02Z host=10.20.4.12 observed sha256: 999888777666',
            '2026-12-12T10:01:03Z host=10.20.4.12 legacy_sha1=a1b2c3d4e5f6',
            '2026-12-12T10:01:04Z host=10.20.4.12 artifact_md5: 001122334455',
            '2026-12-12T10:01:05Z host=10.20.4.12 action=allow reason=audit_only',
          ].join('\n'),
        },
        {
          id: 'ev-4',
          label: 'CI Build Provenance Summary',
          category: 'Build Telemetry',
          content: [
            'pipeline: payments-release-442',
            'runnerHost: 10.20.4.12',
            'signedAttestation: verified',
            'publishedDigest: 111222333444',
            'targetNamespace: payments-prod',
          ].join('\n'),
        },
        {
          id: 'ev-5',
          label: 'Kubelet Container Runtime Events',
          category: 'Node Telemetry',
          content: [
            '2026-12-12T10:01:06Z node=prod-pool-01 pullSource=10.20.4.12',
            '2026-12-12T10:01:07Z node=prod-pool-01 imageDigest=999888777666',
            '2026-12-12T10:01:08Z node=prod-pool-01 admissionResult=warn_audit_only',
            '2026-12-12T10:01:09Z node=prod-pool-01 containerState=Running',
            '2026-12-12T10:01:10Z node=prod-pool-01 namespace=payments-prod',
          ].join('\n'),
        },
      ],
      hints: [
        'Compare the admission policy enforcement mode against the registry audit log.',
        'Check the digest recorded on 10.20.4.12 across build provenance and runtime logs.',
        'Enforce block mode and pin the verified digest.',
      ] as [string, string, string],
      expectedAnswer:
        'The admission policy was left in audit-only mode, permitting tampered digest 999888777666 instead of 111222333444 from 10.20.4.12; switch policy to enforce and pin verified digests.',
      evaluationCriteria: [
        'Identify audit-only admission policy mode',
        'Identify mismatch between 111222333444 and 999888777666',
      ],
      rubric: [
        {
          category: 'Root Cause',
          weight: 50,
          criteria: 'Identify audit-only admission policy allowing digest 999888777666',
          evidenceRefs: ['ev-2', 'ev-3', 'ev-5'],
        },
        {
          category: 'Remediation',
          weight: 50,
          criteria: 'Enforce signature verification and redeploy expected digest 111222333444',
          evidenceRefs: ['ev-1', 'ev-2', 'ev-4'],
        },
      ],
      explanation:
        'Audit-only admission control allowed unsigned digest 999888777666 to run instead of 111222333444.',
      rootCause:
        'The image-signature-verify admission policy was configured in audit-only mode rather than enforce mode, allowing tampered digest 999888777666 from 10.20.4.12 to schedule.',
    };

    // Before canonicalization, strict QC flags the 12-char SHA-256 values
    const beforeQc = validateScenarioQuality(rawScenario);
    expect(beforeQc.errors.some((e) => e.includes('7a8b9c0d1e2f'))).toBe(true);
    expect(beforeQc.errors.some((e) => e.includes('111222333444'))).toBe(true);
    expect(beforeQc.errors.some((e) => e.includes('999888777666'))).toBe(true);

    const { candidate: normalized, replacedCount } =
      canonicalizeLabeledDigestsInScenario(rawScenario);
    expect(replacedCount).toBe(5);

    // Ellipsis-truncated hash remains untouched
    expect(normalized.evidence[1].content).toContain('sha256:deadbeefcafebabe...');
    // All cross-references across briefing, evidence, expectedAnswer, rubric, and rootCause stay synchronized
    expect(normalized.evidence[0].content).toContain(h1);
    expect(normalized.evidence[2].content).toContain(h2);
    expect(normalized.evidence[2].content).toContain(h3);
    expect(normalized.evidence[2].content).toContain(hSha1);
    expect(normalized.evidence[2].content).toContain(hMd5);
    expect(normalized.evidence[3].content).toContain(h2);
    expect(normalized.evidence[4].content).toContain(h3);
    expect(normalized.briefing).toContain(h3);
    expect(normalized.expectedAnswer).toContain(h2);
    expect(normalized.expectedAnswer).toContain(h3);
    expect(normalized.rootCause).toContain(h3);

    // After canonicalization, validateScenarioQuality reports zero quality errors
    const afterQc = validateScenarioQuality(normalized);
    expect(afterQc.errors).toEqual([]);
  });
});

