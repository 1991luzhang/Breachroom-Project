// @vitest-environment jsdom
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EvidenceExplorer } from '../src/components/EvidenceExplorer';
import type { DynamicEvidenceItem } from '../src/types/game';
import { parseEvidenceArtifact } from '../src/utils/evidenceParser';
import { normalizeGeneratedEvidenceContent } from '../server/gemini';

const SYSLOG_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-syslog',
  label: 'Edge Firewall & Auth Syslog',
  category: 'Syslog',
  sourceDevice: 'edge-fw-01',
  timezone: 'UTC',
  content: [
    '2026-11-04T09:15:00Z core-sw-01 %SYS-5-CONFIG_I: Configured from console by netops on vty0 (198.51.100.20)',
    '2026-11-04T09:12:10Z edge-fw-01 %SEC_LOGIN-4-LOGIN_FAILED: Login failed [user: admin] [Source: 203.0.113.44] [localport: 22] with extended diagnostic payload: ' +
      'x'.repeat(160),
    '2026-11-04T09:14:30Z auth-srv-01 sshd[4821]: ERROR Failed publickey for svc-deploy from 198.51.100.99 port 51204 ssh2',
    '  StackTrace: PAM module pam_tacplus returned auth_err (code=7)',
    '  SessionId: sess-99201a8b',
  ].join('\n'),
};

const CONFIG_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-config',
  label: 'Core Router Running Config',
  category: 'Router Config',
  sourceDevice: 'core-rtr-01',
  content: [
    'hostname core-rtr-01',
    '!',
    'aaa new-model',
    'aaa authentication login default group tacacs+ local',
    '!',
    'interface GigabitEthernet0/0',
    ' description Uplink to Edge Firewall',
    ' ip address 10.10.0.1 255.255.255.252',
    ' no shutdown',
    '!',
    'router bgp 65100',
    ' neighbor 10.10.0.2 remote-as 65200',
    '!',
    'snmp-server community prod-ro RO',
    'ntp server 10.99.0.5',
    'logging host 10.99.0.10',
  ].join('\n'),
};

const FIREWALL_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-fw',
  label: 'Perimeter Inbound ACL',
  category: 'Firewall ACL',
  content: [
    'ip access-list extended OUTSIDE_IN',
    ' 10 permit tcp 198.51.100.0 0.0.0.255 host 10.20.1.10 eq 443',
    ' 20 deny tcp any host 10.20.1.10 eq 22 log',
    ' 30 permit udp 10.20.0.0/16 host 10.20.1.53 eq 53',
    ' 40 deny ip any any log',
  ].join('\n'),
};

const PCAP_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-pcap',
  label: 'DMZ Mirror Capture',
  category: 'Packet Capture',
  content: [
    '09:14:22.104112 IP 10.10.2.15.51234 > 198.51.100.44.443: Flags [S], seq 1001, win 64240, length 0',
    '09:14:22.105991 IP 198.51.100.44.443 > 10.10.2.15.51234: Flags [S.], seq 5001, ack 1002, length 0',
    '09:14:22.118004 IP 10.10.2.15.51234 > 198.51.100.44.443: Flags [P.], seq 1002:1182, ack 5002, length 180',
    '  0x0000: 1603 0100 b401 0000 b003 03a1 b2c3 d4e5',
  ].join('\n'),
};

const JSON_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-json',
  label: 'IAM Policy API Response',
  category: 'Cloud IAM JSON',
  content: [
    'HTTP/1.1 200 OK',
    'Content-Type: application/json',
    '',
    '{"policyName":"ci-deployer","effect":"Allow","nested":{"actions":["s3:GetObject","iam:PassRole"],"mfaRequired":false}}',
  ].join('\n'),
};

const YAML_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-yaml',
  label: 'Kubernetes NetworkPolicy',
  category: 'YAML Manifest',
  content: [
    'apiVersion: networking.k8s.io/v1',
    'kind: NetworkPolicy',
    'metadata:',
    '  name: db-ingress',
    '  namespace: prod',
    'spec:',
    '  podSelector:',
    '    matchLabels:',
    '      app: postgres',
  ].join('\n'),
};

const MALFORMED_ARTIFACT: DynamicEvidenceItem = {
  id: 'ev-malformed',
  label: 'Partial Corrupted Dump',
  category: 'Raw Notes',
  content: '{broken json without closing\nrandom unstructured analyst note 42\nno consistent columns here',
};

function ControlledExplorer({ evidence }: { evidence: DynamicEvidenceItem[] }) {
  const [activeId, setActiveId] = useState<string | null>(evidence[0]?.id ?? null);
  const [bookmarks, setBookmarks] = useState<string[]>([]);
  const [marked, setMarked] = useState<Record<string, number[]>>({});

  return (
    <EvidenceExplorer
      evidence={evidence}
      activeArtifactId={activeId}
      onSelectArtifact={setActiveId}
      bookmarkedIds={bookmarks}
      onToggleBookmark={(id) =>
        setBookmarks((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
      }
      markedLines={marked}
      onToggleMarkLine={(artifactId, line) =>
        setMarked((prev) => {
          const cur = prev[artifactId] ?? [];
          return {
            ...prev,
            [artifactId]: cur.includes(line)
              ? cur.filter((x) => x !== line)
              : [...cur, line].sort((a, b) => a - b),
          };
        })
      }
    />
  );
}

describe('Evidence Explorer — Parsers, Visualization, Investigation Tools & Integrity', () => {
  it('parses syslog with severity, facility, hostname, event type, and multiline continuation lines without inventing missing fields', () => {
    const parsed = parseEvidenceArtifact(SYSLOG_ARTIFACT);
    expect(parsed.format).toBe('syslog');
    if (parsed.format !== 'syslog') return;

    expect(parsed.entries).toHaveLength(3);
    expect(parsed.entries[0].hostname).toBe('core-sw-01');
    expect(parsed.entries[0].severity).toBe('notice');
    expect(parsed.entries[0].facility).toBe('SYS');
    expect(parsed.entries[0].eventType).toBe('CONFIG_I');

    expect(parsed.entries[1].severity).toBe('warning');
    expect(parsed.entries[1].hostname).toBe('edge-fw-01');

    // Multiline stack trace stays attached to the 3rd event (lines 3..5)
    expect(parsed.entries[2].hostname).toBe('auth-srv-01');
    expect(parsed.entries[2].severity).toBe('error');
    expect(parsed.entries[2].lineNumber).toBe(3);
    expect(parsed.entries[2].endLineNumber).toBe(5);
    expect(parsed.entries[2].continuationLines).toEqual([
      '  StackTrace: PAM module pam_tacplus returned auth_err (code=7)',
      '  SessionId: sess-99201a8b',
    ]);
  });

  it('renders syslog table with chronological sorting, hostname/severity filtering, expandable multiline rows, and reset filters', () => {
    render(<ControlledExplorer evidence={[SYSLOG_ARTIFACT]} />);

    // Defaults to Formatted View table
    const table = screen.getByRole('table');
    expect(table).toBeInTheDocument();
    expect(within(table).getByText('Timestamp')).toBeInTheDocument();
    expect(within(table).getByText('Hostname')).toBeInTheDocument();
    expect(within(table).getByText('Severity')).toBeInTheDocument();

    // Expand multiline entry on line 3
    fireEvent.click(within(table).getByRole('button', { name: 'Expand row 3' }));
    expect(
      within(table).getByText(/PAM module pam_tacplus returned auth_err/)
    ).toBeInTheDocument();

    // Open expandable Filters & Display Settings drawer for secondary filtering/sorting controls
    fireEvent.click(screen.getByRole('button', { name: 'Filters and display settings' }));

    // Chronological sort toggles from Original -> Oldest First (09:12:10 moves first)
    fireEvent.click(screen.getByRole('button', { name: 'Sort logs chronologically' }));
    const rowsAfterSort = within(table).getAllByRole('row').slice(1);
    expect(rowsAfterSort[0].textContent).toContain('09:12:10Z');

    // Filter by hostname
    fireEvent.change(screen.getByLabelText('Filter by hostname'), {
      target: { value: 'auth-srv-01' },
    });
    expect(within(table).getAllByRole('row').slice(1)).toHaveLength(1);

    // Filter by severity
    fireEvent.change(screen.getByLabelText('Filter by severity'), {
      target: { value: 'warning' },
    });
    expect(screen.getAllByText('No log entries match the active filters.').length).toBeGreaterThan(0);

    // Reset Filters restores all 3 rows and original order
    fireEvent.click(screen.getByRole('button', { name: 'Reset Filters' }));
    const restoredRows = within(screen.getByRole('table')).getAllByRole('row').slice(1);
    expect(restoredRows).toHaveLength(3);
    expect(restoredRows[0].textContent).toContain('09:15:00Z');
  });

  it('formats network device configs into collapsible sections while preserving exact line numbers and indentation', () => {
    const parsed = parseEvidenceArtifact(CONFIG_ARTIFACT);
    expect(parsed.format).toBe('config');
    if (parsed.format !== 'config') return;

    const categories = parsed.sections.map((s) => s.category);
    expect(categories).toContain('AAA');
    expect(categories).toContain('Interfaces');
    expect(categories).toContain('Routing');
    expect(categories).toContain('SNMP');
    expect(categories).toContain('NTP');
    expect(categories).toContain('Logging');

    render(<ControlledExplorer evidence={[CONFIG_ARTIFACT]} />);

    expect(screen.getByText('aaa new-model')).toBeInTheDocument();
    expect(screen.getByText('ip address 10.10.0.1 255.255.255.252')).toBeInTheDocument();

    // Collapse the interface section
    const ifaceHeader = screen.getByRole('button', { name: /^interface GigabitEthernet0\/0/i });
    fireEvent.click(ifaceHeader);
    expect(screen.queryByText('ip address 10.10.0.1 255.255.255.252')).not.toBeInTheDocument();

    // Re-expand section
    fireEvent.click(ifaceHeader);
    expect(screen.getByText('ip address 10.10.0.1 255.255.255.252')).toBeInTheDocument();
  });

  it('parses firewall rules into a structured table preserving strict rule order and permit/deny styling', () => {
    const parsed = parseEvidenceArtifact(FIREWALL_ARTIFACT);
    expect(parsed.format).toBe('firewall');
    if (parsed.format !== 'firewall') return;

    expect(parsed.rules.map((r) => r.sequence)).toEqual(['10', '20', '30', '40']);
    expect(parsed.rules.map((r) => r.action)).toEqual(['permit', 'deny', 'permit', 'deny']);
    expect(parsed.rules[0].port).toBe('eq 443');

    render(<ControlledExplorer evidence={[FIREWALL_ARTIFACT]} />);
    const table = screen.getByRole('table');
    const bodyRows = within(table).getAllByRole('row').slice(1);
    expect(bodyRows).toHaveLength(4);
    expect(bodyRows[0].textContent).toContain('10');
    expect(bodyRows[0].textContent).toContain('PERMIT');
    expect(bodyRows[1].textContent).toContain('20');
    expect(bodyRows[1].textContent).toContain('DENY');
    expect(bodyRows[3].textContent).toContain('40');
  });

  it('parses packet captures into structured rows with expandable packet details', () => {
    const parsed = parseEvidenceArtifact(PCAP_ARTIFACT);
    expect(parsed.format).toBe('pcap');
    if (parsed.format !== 'pcap') return;

    expect(parsed.packets).toHaveLength(3);
    expect(parsed.packets[2].length).toBe('180');
    expect(parsed.packets[2].details).toHaveLength(1);

    render(<ControlledExplorer evidence={[PCAP_ARTIFACT]} />);
    const table = screen.getByRole('table');
    expect(within(table).getByText('Protocol')).toBeInTheDocument();
    expect(within(table).getByText('Length')).toBeInTheDocument();

    fireEvent.click(within(table).getByRole('button', { name: 'Expand packet 3' }));
    expect(within(table).getByText(/0x0000: 1603 0100 b401/)).toBeInTheDocument();
  });

  it('formats HTTP+JSON and YAML with collapsible nested objects and preserves exact Raw View', () => {
    render(<ControlledExplorer evidence={[JSON_ARTIFACT, YAML_ARTIFACT]} />);

    // HTTP+JSON starts in Formatted View with collapsible nested node
    expect(screen.getByText('HTTP/1.1 200 OK')).toBeInTheDocument();
    expect(screen.getByText(/"ci-deployer"/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse nested' }));
    expect(screen.queryByText(/"iam:PassRole"/)).not.toBeInTheDocument();

    // Switch to Raw View via Filters & Display Settings drawer -> exact unmodified content preserved
    fireEvent.click(screen.getByRole('button', { name: 'Filters and display settings' }));
    fireEvent.click(screen.getByRole('button', { name: 'Raw View' }));
    expect(
      screen.getByText(
        '{"policyName":"ci-deployer","effect":"Allow","nested":{"actions":["s3:GetObject","iam:PassRole"],"mfaRequired":false}}'
      )
    ).toBeInTheDocument();

    // Switch to YAML artifact -> collapsible nested spec
    fireEvent.click(screen.getByRole('tab', { name: /Kubernetes NetworkPolicy/i }));
    expect(screen.getByText('postgres')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Collapse spec' }));
    expect(screen.queryByText('postgres')).not.toBeInTheDocument();
  });

  it('gracefully falls back to readable Raw View for malformed evidence without inventing fields', () => {
    const parsed = parseEvidenceArtifact(MALFORMED_ARTIFACT);
    expect(parsed.format).toBe('raw');

    render(<ControlledExplorer evidence={[MALFORMED_ARTIFACT]} />);
    expect(screen.queryByRole('button', { name: 'Formatted View' })).not.toBeInTheDocument();
    expect(screen.getByText('{broken json without closing')).toBeInTheDocument();
    expect(screen.getByText('random unstructured analyst note 42')).toBeInTheDocument();
  });

  it('supports search highlighting, Prev/Next navigation, card layout, copy, and preserves bookmarks & marked lines across Formatted, Raw, and Fullscreen views', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<ControlledExplorer evidence={[SYSLOG_ARTIFACT, CONFIG_ARTIFACT]} />);

    // Open Filters & Display Settings drawer to verify progressive disclosure and zero auto-marked lines
    fireEvent.click(screen.getByRole('button', { name: 'Filters and display settings' }));

    // Investigation integrity: zero lines auto-marked initially
    expect(screen.getByRole('button', { name: 'Marked (0)' })).toBeInTheDocument();

    // Mark line 2 and bookmark artifact via Artifact actions overflow menu
    fireEvent.click(screen.getAllByRole('button', { name: 'Mark line 2 suspicious' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Artifact actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Bookmark Artifact' }));
    expect(screen.getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bookmarked (1)' })).toBeInTheDocument();

    // Switch to Card Layout (mobile/tablet alternative) -> marks & bookmarks preserved
    fireEvent.click(screen.getByRole('button', { name: 'Card Layout' }));
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();

    // Search with match counts and Next/Prev navigation
    fireEvent.change(screen.getByLabelText('Search evidence lines'), {
      target: { value: '198.51.100' },
    });
    expect(screen.getByText('1 / 2 matches')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Next search match' }));
    expect(screen.getByText('2 / 2 matches')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Previous search match' }));
    expect(screen.getByText('1 / 2 matches')).toBeInTheDocument();

    // Open Fullscreen View -> preserves marked lines, bookmarks, and search
    fireEvent.click(screen.getByRole('button', { name: 'Open fullscreen view' }));
    expect(screen.getByRole('dialog', { name: 'Evidence Explorer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Bookmarked (1)' })).toBeInTheDocument();

    // Copy complete artifact via overflow menu preserves exact original raw text verbatim
    fireEvent.click(screen.getByRole('button', { name: 'Artifact actions' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy Artifact' }));
    expect(writeText).toHaveBeenCalledWith(SYSLOG_ARTIFACT.content);

    // Switch to Raw View inside fullscreen -> marks still preserved
    fireEvent.click(screen.getByRole('button', { name: 'Raw View' }));
    expect(screen.getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();

    // Escape exits fullscreen cleanly
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Evidence Explorer' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Marked (1)' })).toBeInTheDocument();
  });

  it('normalizes double-escaped newline sequences in generated artifacts without altering real multiline text', () => {
    expect(normalizeGeneratedEvidenceContent('line1\\nline2\\n\\tindented', 1000)).toBe(
      'line1\nline2\n\tindented'
    );
    const alreadyMultiline = 'line1\n{"msg":"keep\\\\nliteral"}';
    expect(normalizeGeneratedEvidenceContent(alreadyMultiline, 1000)).toBe(alreadyMultiline);
  });

  it('recovers multiline structure for flattened single-line firewall configs, timestamped logs, and minified JSON', () => {
    const flatPanConfig =
      'set rulebase security rules allow-web from untrust to dmz action allow set rulebase security rules deny-all from any to any action deny';
    expect(normalizeGeneratedEvidenceContent(flatPanConfig, 2000).split('\n')).toHaveLength(2);

    const flatTrafficLog =
      '1,2026/12/12 10:00:01,001801,TRAFFIC,end,198.51.100.10,10.20.30.5,deny 1,2026/12/12 10:00:05,001801,TRAFFIC,end,198.51.100.10,10.20.30.5,allow';
    expect(normalizeGeneratedEvidenceContent(flatTrafficLog, 2000).split('\n')).toHaveLength(2);

    const flatSyslog =
      'Dec 12 10:00:01 fw-edge-01 SYSTEM commit succeeded Dec 12 10:00:09 fw-edge-01 SYSTEM policy reload complete';
    expect(normalizeGeneratedEvidenceContent(flatSyslog, 2000).split('\n')).toHaveLength(2);

    const minifiedJson = '{"device":"fw-edge-01","rules":[{"name":"allow-web","action":"allow"}]}';
    const prettyJson = normalizeGeneratedEvidenceContent(minifiedJson, 2000);
    expect(prettyJson.split('\n').length).toBeGreaterThanOrEqual(4);
    expect(() => JSON.parse(prettyJson)).not.toThrow();
  });
});
