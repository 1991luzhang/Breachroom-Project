import { describe, expect, it } from 'vitest';
import {
  DETERMINISTIC_REFERENCE_SCENARIOS,
  validateScenarioQuality,
} from '../../server/scenarioQuality';

/**
 * Deterministic reproduction of a real production QC defect observed during live
 * Dynamic Challenge generation (`live-03`, Medium / Firewall and ACL Security):
 *
 * `server/scenarioQuality.ts:218` runs `(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})(?:\/(\d{1,3}))?`
 * over all evidence text and rejects any `/N` with `N > 32` as an invalid IPv4 CIDR prefix.
 * Authentic Cisco ASA / FTD firewall syslogs use `IP/port` syntax (e.g., `dst dmz:10.100.50.10/443`),
 * causing valid generated firewall scenarios to fail deterministic QC unnecessarily.
 */
describe('QA Deterministic QC Audit — Cisco ASA IP/Port Syslog Syntax', () => {
  it('accepts authentic Cisco ASA IP/port notation (e.g. dmz:10.100.50.10/443) without false-positive CIDR rejection', () => {
    const base = structuredClone(DETERMINISTIC_REFERENCE_SCENARIOS.Medium);
    base.evidence[0] = {
      ...base.evidence[0],
      label: 'Cisco ASA Perimeter Syslog',
      category: 'syslog',
      formatHint: 'syslog',
      content: [
        '2026-04-12T09:15:28Z FW-EDGE-01 %ASA-4-106023: Deny tcp src outside:198.51.100.22/54112 dst dmz:10.100.50.10/443 by access-group "OUTSIDE-IN" [0x0, 0x0]',
        '2026-04-12T09:15:31Z FW-EDGE-01 %ASA-6-302013: Built inbound TCP connection 44120 for outside:198.51.100.22/542 (198.51.100.22/542) to dmz:10.100.50.10/443 (10.100.50.10/443)',
      ].join('\n'),
    };

    const qc = validateScenarioQuality(base, { enforceDifficultyArtifactBounds: true });
    expect(qc.errors).toEqual([]);
    expect(qc.valid).toBe(true);
  });

  it('still rejects genuinely invalid CIDR prefixes and out-of-range firewall ports', () => {
    const badCidr = structuredClone(DETERMINISTIC_REFERENCE_SCENARIOS.Medium);
    badCidr.evidence[0] = {
      ...badCidr.evidence[0],
      content: 'ip route 10.100.50.0/33 10.0.0.1\nip route 192.168.1.0/24 10.0.0.1',
    };
    const cidrQc = validateScenarioQuality(badCidr, { enforceDifficultyArtifactBounds: true });
    expect(cidrQc.valid).toBe(false);
    expect(cidrQc.errors.some((e) => e.includes('10.100.50.0/33'))).toBe(true);

    const badPort = structuredClone(DETERMINISTIC_REFERENCE_SCENARIOS.Medium);
    badPort.evidence[0] = {
      ...badPort.evidence[0],
      content:
        '2026-04-12T09:15:28Z FW-EDGE-01 %ASA-4-106023: Deny tcp src outside:198.51.100.22/70000 dst dmz:10.100.50.10/443',
    };
    const portQc = validateScenarioQuality(badPort, { enforceDifficultyArtifactBounds: true });
    expect(portQc.valid).toBe(false);
    expect(portQc.errors.some((e) => e.includes('198.51.100.22/70000'))).toBe(true);
  });
});
