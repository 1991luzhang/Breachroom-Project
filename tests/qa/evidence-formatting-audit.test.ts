import { describe, expect, it } from 'vitest';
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
});
