import type { AcademyServerChallengeDefinition } from '../types';

export const ROUTING_BGP_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    "challengeId": "bgp-01",
    "incidentId": "INC-ACA-BGP-01",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 1,
    "title": "Unauthenticated eBGP Peer Injecting More-Specific Internal Prefix",
    "difficulty": "Easy",
    "severity": "Critical",
    "environment": "Cisco IOS-XE Edge Router (AS 65010)",
    "estimatedMinutes": 10,
    "tags": [
      "bgp",
      "prefix-hijack",
      "prefix-list",
      "authentication"
    ],
    "learningObjectives": [
      "Identify unauthenticated eBGP neighbors lacking inbound prefix filtering",
      "Recognize longest-prefix-match route preference overrides (/16 vs /24)",
      "Enforce BGP neighbor MD5/TCP-AO authentication and strict inbound prefix-lists"
    ],
    "briefing": "Internal traffic destined for Branch an internal subnet suddenly started routing out external WAN interface Gi0/0/1 instead of the MPLS core. Check the edge router BGP configuration and RIB.",
    "objective": "Identify the external eBGP neighbor injecting the more-specific route, the unauthenticated peering flaw, and the prefix being hijacked.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-edge-01 BGP Running Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-edge-01",
        "content": "router bgp 65010\n bgp log-neighbor-changes\n neighbor 198.51.100.2 remote-as 65102\n neighbor 198.51.100.2 description Partner-BGP-Gi0/0/1\n !\n address-family ipv4\n  network 10.99.0.0 mask 255.255.0.0\n  neighbor 198.51.100.2 activate\n exit-address-family"
      },
      {
        "id": "ev-2",
        "label": "show ip bgp 10.99.0.0/24 & Interface State",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-edge-01",
        "content": "BGP routing table entry for 10.99.0.0/24, version 419\nPaths: (1 available, best #1, table default)\n  65102\n    198.51.100.2 from 198.51.100.2 (198.51.100.2)\n      Origin IGP, metric 0, localpref 100, valid, external, best\nRouting entry for 10.99.0.0/24 via 198.51.100.2 (GigabitEthernet0/0/1)\nNeighbor 198.51.100.2: TCP MD5 option disabled, Prefix-list IN: none"
      }
    ],
    "topology": null,
    "hints": [
      "Inspect `show ip bgp` in ev-2 to see which prefix length and next-hop IP won best-path selection.",
      "Because 10.99.0.0/24 is more specific than the local summary 10.99.0.0/16, longest-prefix match routes branch traffic to 198.51.100.2.",
      "Secure the peer with `neighbor 198.51.100.2 password <secret>` (or TCP-AO) and apply an inbound `prefix-list` rejecting RFC1918/internal space."
    ],
    "investigationFields": [
      {
        "id": "peer_ip",
        "label": "eBGP Peer IP Advertising the Hijacked Prefix",
        "prompt": "Identify the external BGP neighbor IP advertising the hijacked branch prefix.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "peer-198-51-100-2",
            "label": "198.51.100.2"
          },
          {
            "id": "peer-10-99-0-1",
            "label": "10.99.0.1"
          },
          {
            "id": "peer-198-51-100-1",
            "label": "198.51.100.1"
          },
          {
            "id": "peer-10-99-0-254",
            "label": "10.99.0.254"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hijacked_prefix",
        "label": "More-Specific Prefix Accepted Over the External Link",
        "prompt": "Select the CIDR prefix accepted from AS 65102.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "pfx-10-99-0-0-24",
            "label": "10.99.0.0/24"
          },
          {
            "id": "pfx-10-99-0-0-16",
            "label": "10.99.0.0/16"
          },
          {
            "id": "pfx-198-51-100-0-30",
            "label": "198.51.100.0/30"
          },
          {
            "id": "pfx-0-0-0-0-0",
            "label": "0.0.0.0/0"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_controls",
        "label": "Required BGP Peering Hardening Controls",
        "prompt": "Select all controls needed to prevent unauthorized prefix injection and session spoofing.",
        "type": "multi_select",
        "weight": 40,
        "required": true,
        "options": [
          {
            "id": "inbound_prefix_list",
            "label": "Apply an inbound `prefix-list` denying internal 10.99.0.0/16 space from the external eBGP peer"
          },
          {
            "id": "bgp_auth",
            "label": "Enable BGP session authentication (`password` / TCP-AO) on the external eBGP neighbor"
          },
          {
            "id": "redistribute_connected",
            "label": "Add `redistribute connected` under OSPF to override eBGP"
          },
          {
            "id": "disable_log_changes",
            "label": "Remove `bgp log-neighbor-changes` to reduce CPU overhead"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "peer_ip",
        "canonicalAnswer": "peer-198-51-100-2",
        "optionExplanations": {
          "peer-198-51-100-2": "Both the BGP config and `show ip bgp 10.99.0.0/24` show external neighbor `198.51.100.2` (AS 65102) injecting the more-specific internal route.",
          "peer-10-99-0-1": "`10.99.0.1` is an internal branch address, not the external eBGP neighbor IP.",
          "peer-198-51-100-1": "`198.51.100.1` is the local side of the transit link rather than the remote peer advertising the hijack.",
          "peer-10-99-0-254": "`10.99.0.254` does not appear as a BGP neighbor on `rtr-edge-01`."
        },
        "missedGuidance": "Check the `from` address under AS 65102 in `show ip bgp` (ev-2)."
      },
      {
        "fieldId": "hijacked_prefix",
        "canonicalAnswer": "pfx-10-99-0-0-24",
        "optionExplanations": {
          "pfx-10-99-0-0-24": "AS 65102 advertised the more-specific `/24` (`10.99.0.0/24`), which won longest-prefix match over the internal `10.99.0.0/16` summary.",
          "pfx-10-99-0-0-16": "`10.99.0.0/16` is the legitimate internal aggregate route being overridden by the more-specific `/24`.",
          "pfx-198-51-100-0-30": "`198.51.100.0/30` is the transit peering subnet, not the hijacked branch prefix.",
          "pfx-0-0-0-0-0": "No default route hijack occurred in `show ip bgp 10.99.0.0/24`."
        },
        "missedGuidance": "Identify the /24 prefix learned from AS 65102 that overrides the /16 internal summary."
      },
      {
        "fieldId": "remediation_controls",
        "canonicalAnswer": [
          "inbound_prefix_list",
          "bgp_auth"
        ],
        "optionExplanations": {
          "inbound_prefix_list": "An inbound prefix-list rejecting RFC 1918 and internal `10.99.0.0/16` prefixes prevents external peers from hijacking internal subnets.",
          "bgp_auth": "TCP-AO / MD5 session authentication protects the eBGP TCP/179 session against spoofed resets and unauthorized injection.",
          "redistribute_connected": "OSPF redistribution does not beat a more-specific `/24` BGP route via longest-prefix match and introduces loop risks.",
          "disable_log_changes": "Turning off neighbor logging reduces visibility without blocking malicious prefix advertisements."
        },
        "missedGuidance": "Both inbound prefix filtering and TCP session authentication (MD5/TCP-AO) are required on eBGP peers."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "peer_ip": "peer-198-51-100-2",
        "hijacked_prefix": "pfx-10-99-0-0-24",
        "remediation_controls": [
          "inbound_prefix_list",
          "bgp_auth"
        ]
      },
      "incidentSummary": "External eBGP peer 198.51.100.2 (AS 65102) advertised 10.99.0.0/24 without session authentication or inbound prefix filtering, hijacking internal traffic away from 10.99.0.0/16.",
      "rootCause": "Neighbor 198.51.100.2 lacked an inbound `prefix-list` (allowing RFC 1918 internal space to be accepted) and lacked TCP MD5 / TCP-AO authentication.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-edge-01 BGP Running Config",
          "finding": "neighbor 198.51.100.2 remote-as 65102 (no password, no prefix-list)",
          "supportsConclusion": "Demonstrates unauthenticated, unfiltered eBGP neighbor."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "show ip bgp 10.99.0.0/24 & Interface State",
          "finding": "BGP routing table entry for 10.99.0.0/24 ... 198.51.100.2",
          "supportsConclusion": "Confirms /24 route installed via external neighbor."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `router bgp 65010` and notice neighbor 198.51.100.2 has neither `password` nor inbound `prefix-list`.",
        "Verify `show ip bgp 10.99.0.0/24` shows AS 65102 injecting a /24 route preferred via longest-prefix match."
      ],
      "containmentSteps": [
        "Apply an emergency inbound `ip prefix-list` denying `10.0.0.0/8 le 32` from neighbor 198.51.100.2 and run `clear ip bgp 198.51.100.2 soft in`."
      ],
      "remediationSteps": [
        "Enforce strict allow-list `prefix-list` per partner AS and configure BGP TCP-AO or strong MD5 passwords."
      ],
      "verificationSteps": [
        "Confirm `show ip bgp 10.99.0.0/24` is no longer present from AS 65102 and `show ip bgp neighbors 198.51.100.2` shows authentication active."
      ],
      "keyTakeaways": [
        "Longest-prefix match means an unfiltered eBGP /24 always beats an internal /16 summary.",
        "Every eBGP session requires explicit inbound/outbound prefix-lists and cryptographic session auth."
      ],
      "mitreTechniques": [
        "T1599.001 - Network Boundary Bridging",
        "T1557 - Adversary-in-the-Middle"
      ],
      "references": [
        {
          "title": "RFC 7454 - BGP Operations and Security",
          "identifier": "RFC 7454"
        },
        {
          "title": "NIST SP 800-53 SC-7 Boundary Protection",
          "identifier": "NIST SC-7"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-02",
    "incidentId": "INC-ACA-BGP-02",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 2,
    "title": "OSPF Plaintext Area Authentication Allowing Rogue Default Route",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Enterprise Core Router (OSPF Area 0)",
    "estimatedMinutes": 10,
    "tags": [
      "ospf",
      "routing-auth",
      "key-chain",
      "sha-256"
    ],
    "learningObjectives": [
      "Spot legacy clear-text OSPF Type 1 authentication weaknesses on shared broadcast segments",
      "Detect unexpected OSPF Type-5 External LSA injection",
      "Upgrade OSPF neighbor authentication to HMAC-SHA-256 using an IOS key chain"
    ],
    "briefing": "Hosts across Campus Core VLAN 100 suddenly lost internet egress after an unexpected OSPF External Type-2 default route (0.0.0.0/0) appeared from an untrusted host on a shared broadcast segment.",
    "objective": "Identify the affected OSPF router interface, the offending OSPF router ID injecting 0.0.0.0/0, and the cryptographic authentication replacement command.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-core-02 OSPF Interface Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-02",
        "content": "interface GigabitEthernet0/1\n ip address 10.10.10.1 255.255.255.0\n ip ospf authentication\n ip ospf authentication-key OSPFKey1\n!\nrouter ospf 10\n router-id 10.10.255.2\n passive-interface default\n no passive-interface GigabitEthernet0/1"
      },
      {
        "id": "ev-2",
        "label": "show ip ospf neighbor & Type-5 LSA Database",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-core-02",
        "content": "Neighbor ID     Pri   State           Dead Time   Address         Interface\n10.10.255.1       1   FULL/DR         00:00:34    10.10.10.2      GigabitEthernet0/1\n10.10.10.250      0   FULL/DROTHER    00:00:38    10.10.10.250    GigabitEthernet0/1\n\nType-5 AS External Link States\nLink ID         ADV Router      Age         Seq#       Checksum\n0.0.0.0         10.10.10.250    14          0x80000001 0x004a1b (External Type 2, Metric 1)"
      }
    ],
    "topology": null,
    "hints": [
      "`ip ospf authentication` without `message-digest` or `key-chain` sends the OSPF key (`OSPFKey1`) in plaintext inside every OSPF packet header.",
      "Look at the Type-5 AS External LSA table in ev-2 for the `ADV Router` advertising `0.0.0.0`.",
      "Replace plaintext auth with `ip ospf authentication key-chain <CHAIN_NAME>` backed by `cryptographic-algorithm hmac-sha-256`."
    ],
    "investigationFields": [
      {
        "id": "rogue_router_id",
        "label": "Advertising Router ID Originating 0.0.0.0/0",
        "prompt": "Select the OSPF Router ID advertising the unauthorized Type-5 default route.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "rid-10-10-10-250",
            "label": "10.10.10.250"
          },
          {
            "id": "rid-10-10-255-1",
            "label": "10.10.255.1"
          },
          {
            "id": "rid-10-10-255-2",
            "label": "10.10.255.2"
          },
          {
            "id": "rid-10-10-10-2",
            "label": "10.10.10.2"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "affected_interface",
        "label": "OSPF Interface with Plaintext Authentication",
        "prompt": "Select the router interface accepting unencrypted OSPF credentials.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "if-gi0-1",
            "label": "Gi0/1 (GigabitEthernet0/1)"
          },
          {
            "id": "if-gi0-0",
            "label": "Gi0/0 (GigabitEthernet0/0)"
          },
          {
            "id": "if-lo0",
            "label": "Loopback0"
          },
          {
            "id": "if-te0-1",
            "label": "TenGigabitEthernet0/1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "auth_fix_cmd",
        "label": "IOS-XE Interface Command for Key-Chain Cryptographic OSPF Auth",
        "prompt": "Select the IOS/IOS-XE interface command that binds a cryptographic OSPF key-chain authentication policy to the interface.",
        "type": "single_select",
        "weight": 40,
        "required": true,
        "options": [
          {
            "id": "cmd-ospf-keychain",
            "label": "ip ospf authentication key-chain OSPF-SHA256"
          },
          {
            "id": "cmd-ospf-cleartext",
            "label": "ip ospf authentication-key OSPF-SHA256"
          },
          {
            "id": "cmd-ospf-null",
            "label": "ip ospf authentication null"
          },
          {
            "id": "cmd-no-ospf-auth",
            "label": "no ip ospf authentication"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "rogue_router_id",
        "canonicalAnswer": "rid-10-10-10-250",
        "optionExplanations": {
          "rid-10-10-10-250": "The Type-5 LSA database and neighbor table identify rogue router `10.10.10.250` originating the unauthorized `0.0.0.0/0` default route.",
          "rid-10-10-255-1": "`10.10.255.1` is a legitimate core router Loopback ID, not the rogue default-route originator.",
          "rid-10-10-255-2": "`10.10.255.2` is `rtr-core-02`’s own legitimate OSPF Router ID.",
          "rid-10-10-10-2": "`10.10.10.2` is the legitimate peer interface IP on the `10.10.10.0/24` segment."
        },
        "missedGuidance": "Check the `ADV Router` column for Link ID `0.0.0.0` in ev-2."
      },
      {
        "fieldId": "affected_interface",
        "canonicalAnswer": "if-gi0-1",
        "optionExplanations": {
          "if-gi0-1": "The OSPF interface configuration shows `GigabitEthernet0/1` configured with cleartext `ip ospf authentication` and `ip ospf authentication-key`.",
          "if-gi0-0": "`GigabitEthernet0/0` is not the OSPF interface with plaintext Type-1 authentication in the evidence.",
          "if-lo0": "`Loopback0` does not form the exposed broadcast OSPF adjacency on `10.10.10.0/24`.",
          "if-te0-1": "`TenGigabitEthernet0/1` does not appear in `rtr-core-02` OSPF config."
        },
        "missedGuidance": "Verify which interface is non-passive and carries neighbor 10.10.10.250."
      },
      {
        "fieldId": "auth_fix_cmd",
        "canonicalAnswer": "cmd-ospf-keychain",
        "optionExplanations": {
          "cmd-ospf-keychain": "`ip ospf authentication key-chain OSPF-SHA256` replaces cleartext Type-1 passwords with HMAC-SHA-256 cryptographic authentication and key rotation.",
          "cmd-ospf-cleartext": "`ip ospf authentication-key` configures legacy cleartext Type-1 authentication, which can still be sniffed on the wire.",
          "cmd-ospf-null": "`ip ospf authentication null` explicitly disables OSPF neighbor authentication on the interface.",
          "cmd-no-ospf-auth": "Removing OSPF authentication allows any host on the LAN segment to inject LSAs without any password at all."
        },
        "missedGuidance": "Use `ip ospf authentication key-chain <NAME>` (with HMAC-SHA-256 in the key chain) or at minimum `message-digest`."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "rogue_router_id": "rid-10-10-10-250",
        "affected_interface": "if-gi0-1",
        "auth_fix_cmd": "cmd-ospf-keychain"
      },
      "incidentSummary": "An unauthorized host at 10.10.10.250 sniffed the plaintext OSPF Type-1 password `OSPFKey1` on Gi0/1, formed an OSPF adjacency, and injected a Type-5 default route (0.0.0.0/0).",
      "rootCause": "`ip ospf authentication` with `ip ospf authentication-key` uses cleartext Type-1 authentication, exposing the shared secret to any L2 listener on Gi0/1.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-core-02 OSPF Interface Configuration",
          "finding": "ip ospf authentication / ip ospf authentication-key OSPFKey1",
          "supportsConclusion": "Plaintext authentication exposes the password on the wire."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "show ip ospf neighbor & Type-5 LSA Database",
          "finding": "0.0.0.0 ADV Router 10.10.10.250",
          "supportsConclusion": "Confirms default route injection from 10.10.10.250."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect Gi0/1 config and confirm OSPF uses Type-1 plaintext auth instead of `key-chain` HMAC-SHA-256.",
        "Correlate `show ip ospf database` Type-5 LSA `0.0.0.0` with unexpected neighbor `10.10.10.250`."
      ],
      "containmentSteps": [
        "Filter inbound LSAs or shut down the unauthorized switchport hosting 10.10.10.250."
      ],
      "remediationSteps": [
        "Define an IOS `key chain` with `cryptographic-algorithm hmac-sha-256`, apply `ip ospf authentication key-chain <CHAIN>`, and change the shared secret."
      ],
      "verificationSteps": [
        "Run `show ip ospf interface Gi0/1` to verify `Cryptographic authentication enabled` and confirm 10.10.10.250 no longer forms adjacency."
      ],
      "keyTakeaways": [
        "Never deploy OSPF Type-1 plaintext authentication (`ip ospf authentication-key`).",
        "Prefer HMAC-SHA-256 via OSPF key chains (RFC 5709 / RFC 7474) and keep user/server ports `passive-interface`."
      ],
      "mitreTechniques": [
        "T1557 - Adversary-in-the-Middle",
        "T1040 - Network Sniffing"
      ],
      "references": [
        {
          "title": "RFC 5709 - OSPFv2 HMAC-SHA Cryptographic Authentication",
          "identifier": "RFC 5709"
        },
        {
          "title": "CIS Cisco IOS-XE Benchmark - OSPF Auth",
          "identifier": "CIS IOS-XE"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-03",
    "incidentId": "INC-ACA-BGP-03",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 3,
    "title": "Unbounded BGP Prefix Flood Exhausting Route Reflector Memory",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Cisco IOS-XR Internal Route Reflector",
    "estimatedMinutes": 10,
    "tags": [
      "bgp",
      "maximum-prefix",
      "route-flood",
      "dos"
    ],
    "learningObjectives": [
      "Recognize BGP table exhaustion caused by missing `maximum-prefix` limits",
      "Distinguish normal peer prefix counts from leaked full-table floods",
      "Configure warning thresholds and tear-down protections on BGP neighbors"
    ],
    "briefing": "Internal Route Reflector rr-01 began dropping BGP sessions and logging %BGP-3-MAXPFX_MEM memory alerts right after a partner BGP neighbor surged from 120 prefixes to 480,000 prefixes.",
    "objective": "Identify the flooding BGP neighbor, the missing BGP neighbor safeguard command, and safe warning/restart parameters.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rr-01 Neighbor Session Summary",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rr-01",
        "content": "Neighbor        V           AS MsgRcvd MsgSent   TblVer  InQ OutQ Up/Down  State/PfxRcd\n10.10.255.11    4        65010   18291   18244   991244    0    0 14d02h        812\n10.10.255.12    4        65010   18285   18240   991244    0    0 14d02h        810\n10.10.255.14    4        65210  512041     902   991244   14    0 00:08:12   481920"
      },
      {
        "id": "ev-2",
        "label": "rr-01 BGP Neighbor Configuration for AS 65210",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rr-01",
        "content": "router bgp 65010\n neighbor 10.10.255.14\n  remote-as 65210\n  address-family ipv4 unicast\n   route-policy ACCEPT-ALL in\n  !"
      }
    ],
    "topology": null,
    "hints": [
      "Compare `State/PfxRcd` across BGP neighbors in ev-1 to identify which peer suddenly jumped to more than 480,000 prefixes.",
      "In ev-2, `ACCEPT-ALL` accepts every route without `maximum-prefix` protection.",
      "Configure `maximum-prefix <limit> <warning-pct> restart <minutes>` alongside a strict prefix-filter."
    ],
    "investigationFields": [
      {
        "id": "flooding_neighbor",
        "label": "BGP Neighbor IP Sending 481,920 Prefixes",
        "prompt": "Select the neighbor IPv4 address flooding the BGP table with 481,920 prefixes.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "nbr-10-10-255-14",
            "label": "10.10.255.14"
          },
          {
            "id": "nbr-10-10-255-11",
            "label": "10.10.255.11"
          },
          {
            "id": "nbr-10-10-255-12",
            "label": "10.10.255.12"
          },
          {
            "id": "nbr-10-10-255-1",
            "label": "10.10.255.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "missing_safeguard",
        "label": "BGP Neighbor Feature Missing to Cap Accepted Prefixes",
        "prompt": "Select the BGP neighbor address-family command syntax that caps received prefixes from a peer.",
        "type": "single_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "cmd-max-prefix",
            "label": "maximum-prefix 500 80"
          },
          {
            "id": "cmd-soft-reconfig",
            "label": "soft-reconfiguration inbound"
          },
          {
            "id": "cmd-route-reflector",
            "label": "route-reflector-client"
          },
          {
            "id": "cmd-allowas-in",
            "label": "allowas-in 3"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Remediation Steps to Restore Router Stability",
        "prompt": "Select all controls required to protect BGP routers from prefix floods from partner peers.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "set_max_prefix",
            "label": "Enforce `maximum-prefix` with a warning threshold (e.g., 75-80%) and automatic teardown/restart"
          },
          {
            "id": "replace_accept_all",
            "label": "Replace `route-policy ACCEPT-ALL` with an explicit partner prefix-list and RPKI check"
          },
          {
            "id": "increase_bgp_holdtime",
            "label": "Increase BGP hold-time to 3600 seconds"
          },
          {
            "id": "disable_ibgp",
            "label": "Shut down internal route reflector clients 10.10.255.11 and .12"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "flooding_neighbor",
        "canonicalAnswer": "nbr-10-10-255-14",
        "optionExplanations": {
          "nbr-10-10-255-14": "The `rr-01` session summary directly shows partner neighbor `10.10.255.14` (AS 65210) advertising 481,920 prefixes.",
          "nbr-10-10-255-11": "`10.10.255.11` is a healthy internal route reflector client sending a normal prefix count.",
          "nbr-10-10-255-12": "`10.10.255.12` is a healthy internal route reflector client unaffected except by `rr-01` memory pressure.",
          "nbr-10-10-255-1": "`10.10.255.1` does not appear as a flooding BGP peer in `rr-01` summary."
        },
        "missedGuidance": "Check `State/PfxRcd` in `show ip bgp summary` (ev-1) for the 481,920 prefix count."
      },
      {
        "fieldId": "missing_safeguard",
        "canonicalAnswer": "cmd-max-prefix",
        "optionExplanations": {
          "cmd-max-prefix": "`maximum-prefix <limit> <threshold>` warns at 80% and tears down the session if the partner peer exceeds 500 prefixes, protecting router memory.",
          "cmd-soft-reconfig": "`soft-reconfiguration inbound` actually increases RIB memory usage by storing unfiltered Adj-RIB-In copies.",
          "cmd-route-reflector": "`route-reflector-client` propagates iBGP prefixes among clients and provides no prefix-count limit.",
          "cmd-allowas-in": "`allowas-in` relaxes AS-path loop detection rather than capping prefix counts."
        },
        "missedGuidance": "Specify the BGP `maximum-prefix` command (or `neighbor ... maximum-prefix ...`)."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "set_max_prefix",
          "replace_accept_all"
        ],
        "optionExplanations": {
          "set_max_prefix": "A `maximum-prefix` ceiling protects control-plane RAM by tearing down runaway sessions automatically.",
          "replace_accept_all": "Replacing `ACCEPT-ALL` with an explicit partner prefix-list ensures only authorized routes enter the RIB.",
          "increase_bgp_holdtime": "Extending hold-time delays failure detection and does nothing to stop a 481k prefix flood.",
          "disable_ibgp": "Shutting down healthy internal clients `10.10.255.11` and `.12` causes an unnecessary internal outage."
        },
        "missedGuidance": "Combine `maximum-prefix` memory protection with replacing `ACCEPT-ALL` by a strict inbound prefix-list."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "flooding_neighbor": "nbr-10-10-255-14",
        "missing_safeguard": "cmd-max-prefix",
        "remediation_actions": [
          "set_max_prefix",
          "replace_accept_all"
        ]
      },
      "incidentSummary": "Partner BGP peer 10.10.255.14 (AS 65210) leaked 481,920 routes into route reflector rr-01, exhausting control-plane memory because `ACCEPT-ALL` and missing `maximum-prefix` allowed unbounded table growth.",
      "rootCause": "Neighbor 10.10.255.14 used an unrestricted `ACCEPT-ALL` inbound policy and had no `maximum-prefix` ceiling configured.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rr-01 Neighbor Session Summary",
          "finding": "10.10.255.14 ... PfxRcd 481920",
          "supportsConclusion": "Shows abnormal prefix flood from AS 65210."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "rr-01 BGP Neighbor Configuration for AS 65210",
          "finding": "route-policy ACCEPT-ALL in / No maximum-prefix cap configured",
          "supportsConclusion": "Confirms both missing filters and missing prefix limits."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `show ip bgp summary` to pinpoint 10.10.255.14 receiving 481,920 prefixes.",
        "Audit neighbor config and spot `route-policy ACCEPT-ALL in` with no `maximum-prefix` limit."
      ],
      "containmentSteps": [
        "Shutdown or apply an inbound prefix-list to 10.10.255.14 immediately to reclaim RIB/FIB memory."
      ],
      "remediationSteps": [
        "Enforce `maximum-prefix <expected*2> 80 restart 15` and replace `ACCEPT-ALL` with strict partner prefix-lists."
      ],
      "verificationSteps": [
        "Run `show bgp neighbor 10.10.255.14` and verify `Maximum prefixes` limit and prefix-filter hit counts."
      ],
      "keyTakeaways": [
        "Never deploy an `ACCEPT-ALL` / `permit any` BGP import policy on customer or partner sessions.",
        "Always set `maximum-prefix` slightly above normal baseline (~1.5x–2x) to prevent full-table memory DoS."
      ],
      "mitreTechniques": [
        "T1499.004 - Application or System Exploitation",
        "T1498 - Network Denial of Service"
      ],
      "references": [
        {
          "title": "RFC 7454 Section 8 - Maximum Prefix Limits",
          "identifier": "RFC 7454"
        },
        {
          "title": "MANRS Routing Security Action 1",
          "identifier": "MANRS-1"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-04",
    "incidentId": "INC-ACA-BGP-04",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 4,
    "title": "Dual-Homed Edge Turning Into Unintended Transit Autonomous System",
    "difficulty": "Medium",
    "severity": "Critical",
    "environment": "Dual-Homed Enterprise Edge (AS 65020)",
    "estimatedMinutes": 15,
    "tags": [
      "bgp",
      "route-leak",
      "as-path",
      "transit"
    ],
    "learningObjectives": [
      "Identify BGP route leaks where a stub enterprise AS re-advertises one ISP’s routes to another",
      "Spot empty or overly permissive outbound `route-map` / `as-path` filters",
      "Enforce `ip as-path access-list` (`^$`) and strict outbound prefix-lists to block transit"
    ],
    "briefing": "ISP-B (AS 65502) throttled our edge circuit after observing thousands of external internet prefixes—including the affected subnet—being advertised out our AS 65020 peering toward them, saturating our 10G WAN link with third-party transit traffic.",
    "objective": "Correlate the BGP advertised-routes output, route-map policy, and syslogs to find the leaky outbound policy and fix the AS-path/prefix export rule.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-edge-01 Outbound BGP Policy Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-edge-01",
        "content": "router bgp 65020\n network 192.0.2.0 mask 255.255.255.0\n neighbor 192.0.2.1 remote-as 65501\n neighbor 192.0.2.1 description Upstream-ISP-A\n neighbor 198.51.100.5 remote-as 65502\n neighbor 198.51.100.5 description Upstream-ISP-B\n neighbor 198.51.100.5 route-map EXPORT-ISP-B out\n!\nip prefix-list OUR-ORIGIN-NETS seq 10 permit 192.0.2.0/24\n!\nroute-map EXPORT-ISP-B permit 10\n set metric 100"
      },
      {
        "id": "ev-2",
        "label": "show ip bgp neighbors 198.51.100.5 advertised-routes",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-edge-01",
        "content": "BGP table version is 88412, local router ID is 192.0.2.2\n   Network          Next Hop            Metric LocPrf Weight Path\n*> 192.0.2.0/24     0.0.0.0                100         32768 i\n*> 203.0.113.0/24   192.0.2.1              100             0 65501 65588 i\nTotal number of prefixes 24812"
      },
      {
        "id": "ev-3",
        "label": "Interface & NetFlow Transit Utilization Alert",
        "category": "SIEM Logs",
        "formatHint": "json",
        "sourceDevice": "siem-core",
        "content": "{\n  \"timestamp\": \"2026-12-10T14:22:08Z\",\n  \"device\": \"rtr-edge-01\",\n  \"alert\": \"UNEXPECTED_TRANSIT_TRAFFIC\",\n  \"ingress_peer\": \"198.51.100.5 (AS 65502)\",\n  \"egress_peer\": \"192.0.2.1 (AS 65501)\",\n  \"dst_prefix\": \"203.0.113.0/24\",\n  \"bandwidth_gbps\": 9.4\n}"
      }
    ],
    "topology": {
      "summary": "Dual-homed enterprise edge AS 65020 peering with ISP-A (AS 65501) and ISP-B (AS 65502).",
      "nodes": [
        {
          "id": "isp-a",
          "label": "ISP-A (AS 65501)",
          "type": "router",
          "role": "upstream",
          "zone": "external",
          "ipOrCidr": "192.0.2.1"
        },
        {
          "id": "edge",
          "label": "rtr-edge-01 (AS 65020)",
          "type": "router",
          "role": "router",
          "zone": "edge",
          "ipOrCidr": "192.0.2.2"
        },
        {
          "id": "isp-b",
          "label": "ISP-B (AS 65502)",
          "type": "router",
          "role": "upstream",
          "zone": "external",
          "ipOrCidr": "198.51.100.5"
        }
      ],
      "links": [
        {
          "from": "isp-a",
          "to": "edge",
          "label": "eBGP 192.0.2.1"
        },
        {
          "from": "edge",
          "to": "isp-b",
          "label": "eBGP 198.51.100.5"
        }
      ]
    },
    "hints": [
      "A `route-map` permit clause with no `match` statement acts as a `permit any`, advertising the entire BGP table.",
      "Look at ev-2: `203.0.113.0/24` has path `65501 65588 i` (learned from ISP-A) and is being re-advertised to ISP-B.",
      "Add `match ip address prefix-list OUR-ORIGIN-NETS` AND `match as-path 1` (where `ip as-path access-list 1 permit ^$`) inside `route-map EXPORT-ISP-B`."
    ],
    "investigationFields": [
      {
        "id": "leaky_routemap",
        "label": "Outbound Route-Map Causing the Route Leak",
        "prompt": "Select the exact name of the misconfigured outbound route-map causing the route leak.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "rm-export-isp-b",
            "label": "EXPORT-ISP-B"
          },
          {
            "id": "rm-our-origin-nets",
            "label": "OUR-ORIGIN-NETS"
          },
          {
            "id": "rm-import-isp-a",
            "label": "IMPORT-ISP-A"
          },
          {
            "id": "rm-default-originate",
            "label": "DEFAULT-ORIGINATE"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "leaked_prefix_example",
        "label": "Sample Third-Party Prefix Leaked to ISP-B",
        "prompt": "Select the third-party prefix learned from AS 65501 and leaked to AS 65502.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pfx-203-0-113-0-24",
            "label": "203.0.113.0/24"
          },
          {
            "id": "pfx-192-0-2-0-24",
            "label": "192.0.2.0/24"
          },
          {
            "id": "pfx-198-51-100-0-30",
            "label": "198.51.100.0/30"
          },
          {
            "id": "pfx-0-0-0-0-0",
            "label": "0.0.0.0/0"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "as_path_regex",
        "label": "AS-Path Regex Matching Only Locally Originated Routes",
        "prompt": "Which AS-path regular expression matches routes with an empty AS path (originated by our own AS)?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "regex-empty",
            "label": "^$"
          },
          {
            "id": "regex-any",
            "label": ".*"
          },
          {
            "id": "regex-isp-a",
            "label": "^65501_"
          },
          {
            "id": "regex-any-as",
            "label": "_[0-9]+$"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "fix_action",
        "label": "Required Outbound Route-Map Correction",
        "prompt": "Select the accurate root-cause remediation.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "add_match_clauses",
            "label": "Add `match ip address prefix-list OUR-ORIGIN-NETS` and `match as-path` (`^$`) to the outbound route-map"
          },
          {
            "id": "enable_next_hop_self",
            "label": "Configure `neighbor 198.51.100.5 next-hop-self`"
          },
          {
            "id": "disable_bgp_network",
            "label": "Remove `network 192.0.2.0 mask 255.255.255.0`"
          },
          {
            "id": "permit_20_empty",
            "label": "Add a second empty `route-map EXPORT-ISP-B permit 20` statement"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "leaky_routemap",
        "canonicalAnswer": "rm-export-isp-b",
        "optionExplanations": {
          "rm-export-isp-b": "In `rtr-edge-01` config, `route-map EXPORT-ISP-B permit 10` contains no `match` clauses, causing it to advertise every learned route to ISP-B.",
          "rm-our-origin-nets": "`OUR-ORIGIN-NETS` is the prefix-list defining local space that was mistakenly omitted from `EXPORT-ISP-B`.",
          "rm-import-isp-a": "Inbound policy from ISP-A did not cause re-advertisement to ISP-B; the missing match clause was on `EXPORT-ISP-B`.",
          "rm-default-originate": "No `DEFAULT-ORIGINATE` route-map caused the third-party transit leak."
        },
        "missedGuidance": "Check which `route-map` is applied outbound (`out`) to neighbor 198.51.100.5 in ev-1."
      },
      {
        "fieldId": "leaked_prefix_example",
        "canonicalAnswer": "pfx-203-0-113-0-24",
        "optionExplanations": {
          "pfx-203-0-113-0-24": "`show ip bgp neighbors 198.51.100.5 advertised-routes` shows third-party route `203.0.113.0/24` (AS path `65501`) being re-advertised to ISP-B.",
          "pfx-192-0-2-0-24": "`192.0.2.0/24` is our own locally originated prefix (`^$`), which SHOULD be advertised to ISP-B.",
          "pfx-198-51-100-0-30": "`198.51.100.5` is the ISP-B neighbor IP, not the leaked third-party prefix.",
          "pfx-0-0-0-0-0": "Default route `0.0.0.0/0` is not the third-party AS 65501 prefix leaked in `advertised-routes`."
        },
        "missedGuidance": "Review ev-2 `advertised-routes` and ev-3 NetFlow alert for the third-party destination."
      },
      {
        "fieldId": "as_path_regex",
        "canonicalAnswer": "regex-empty",
        "optionExplanations": {
          "regex-empty": "`^$` anchors start immediately to end, matching only routes with an empty AS_PATH (locally originated by our AS).",
          "regex-any": "`.*` matches every AS path in the BGP table, which would continue leaking transit routes.",
          "regex-isp-a": "`^65501_` matches routes learned directly from ISP-A—the exact third-party routes we must NOT re-advertise to ISP-B.",
          "regex-any-as": "`_[0-9]+$` matches routes containing at least one external AS, excluding locally originated prefixes."
        },
        "missedGuidance": "An empty AS path (`^$`) matches only prefixes originated locally by AS 65020."
      },
      {
        "fieldId": "fix_action",
        "canonicalAnswer": "add_match_clauses",
        "optionExplanations": {
          "add_match_clauses": "Adding explicit prefix-list and `^$` AS-path match clauses ensures only our own `192.0.2.0/24` prefix is advertised to ISP-B.",
          "enable_next_hop_self": "`next-hop-self` only rewrites the BGP NEXT_HOP attribute for iBGP peers and does not stop eBGP route leaks.",
          "disable_bgp_network": "Removing our `192.0.2.0/24` network statement takes our own prefix offline while continuing to leak AS 65501 transit routes.",
          "permit_20_empty": "An empty `permit 20` clause matches and leaks every remaining BGP prefix."
        },
        "missedGuidance": "Because `EXPORT-ISP-B` has no `match` clause, it exports every learned route. Add prefix-list and AS-path (`^$`) match criteria."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "leaky_routemap": "rm-export-isp-b",
        "leaked_prefix_example": "pfx-203-0-113-0-24",
        "as_path_regex": "regex-empty",
        "fix_action": "add_match_clauses"
      },
      "incidentSummary": "Because `route-map EXPORT-ISP-B permit 10` omitted any `match` statement, AS 65020 leaked 24,812 routes (including `203.0.113.0/24`) from ISP-A to ISP-B, becoming an accidental transit AS.",
      "rootCause": "A BGP `route-map permit` sequence without `match` clauses matches all prefixes in the BGP table.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-edge-01 Outbound BGP Policy Configuration",
          "finding": "route-map EXPORT-ISP-B permit 10 (no match clause)",
          "supportsConclusion": "Permits every route in the BGP RIB to ISP-B."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "show ip bgp neighbors 198.51.100.5 advertised-routes",
          "finding": "203.0.113.0/24 ... Path 65501 65588 i",
          "supportsConclusion": "Proves ISP-A prefixes are advertised to ISP-B."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Interface & NetFlow Transit Utilization Alert",
          "finding": "UNEXPECTED_TRANSIT_TRAFFIC 9.4 Gbps",
          "supportsConclusion": "Confirms operational saturation from third-party transit traffic."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `EXPORT-ISP-B` and note `OUR-ORIGIN-NETS` was defined but never referenced via `match ip address prefix-list`.",
        "Verify `advertised-routes` toward 198.51.100.5 includes 24,812 routes with external ASNs."
      ],
      "containmentSteps": [
        "Add `match ip address prefix-list OUR-ORIGIN-NETS` and `match as-path 1` (`^$`) inside `EXPORT-ISP-B` and clear outbound soft."
      ],
      "remediationSteps": [
        "Configure both `prefix-list` and `as-path ^$` egress filters on all ISP peers and apply RFC 9234 `bgp role customer` where supported."
      ],
      "verificationSteps": [
        "Verify `show ip bgp neighbors 198.51.100.5 advertised-routes` lists only `192.0.2.0/24` (Total number of prefixes 1)."
      ],
      "keyTakeaways": [
        "A `route-map permit` with no `match` clause is an implicit `permit any`.",
        "Dual-homed stub networks must filter outbound announcements using both local prefix-lists and `^$` AS-path lists."
      ],
      "mitreTechniques": [
        "T1498 - Network Denial of Service",
        "T1599 - Network Boundary Bridging"
      ],
      "references": [
        {
          "title": "RFC 7908 - Problem Definition of Route Leaks",
          "identifier": "RFC 7908"
        },
        {
          "title": "RFC 9234 - Route Leak Prevention Using Roles in UPDATEs",
          "identifier": "RFC 9234"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-05",
    "incidentId": "INC-ACA-BGP-05",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 5,
    "title": "RPKI Invalid Sub-Prefix Hijack Still Installed in BGP RIB",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Border Peering Router with RPKI RTR Cache",
    "estimatedMinutes": 15,
    "tags": [
      "rpki",
      "rov",
      "roa",
      "bgp-hijack"
    ],
    "learningObjectives": [
      "Interpret RPKI validation states (`Valid`, `Invalid`, `NotFound`) against ROA max-length",
      "Identify why marking routes `Invalid` without `bgp bestpath prefix-validate` or `route-map` drop still accepts hijacks",
      "Enforce Route Origin Validation (ROV) drop policies on RPKI-invalid announcements"
    ],
    "briefing": "Production API traffic to partner an internal subnet is failing after AS 65499 announced a /25 sub-prefix. Even though our RPKI RTR validator reports the route as Invalid, the border router still selected it as best path.",
    "objective": "Examine the ROA table, BGP RIB, and router configuration to explain why the RPKI-Invalid route was installed and select the remediation.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-border-01 BGP & RPKI Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-border-01",
        "content": "router bgp 65030\n bgp rpki server tcp 10.40.1.50 port 3323 refresh 60\n ! bgp bestpath prefix-validate disallow-invalid is NOT enabled\n ! bgp bestpath prefix-validate allow-invalid IS enabled\n bgp bestpath prefix-validate allow-invalid\n neighbor 198.51.100.14 remote-as 65499\n neighbor 198.51.100.14 route-map INBOUND-PEER in\n!\nroute-map INBOUND-PEER permit 10"
      },
      {
        "id": "ev-2",
        "label": "RPKI ROA Cache Table (10.40.1.50:3323)",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-border-01",
        "content": "Network            Maxlen  Origin-AS  Source\n203.0.113.0/24     24      65400      rpki-rtr-10.40.1.50"
      },
      {
        "id": "ev-3",
        "label": "show ip bgp 203.0.113.0/24 longer-prefixes",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-border-01",
        "content": "   Network          Next Hop            Metric LocPrf Weight Path\nV*> 203.0.113.0/24   192.0.2.10              0    100      0 65100 65400 i\nI*> 203.0.113.128/25 198.51.100.14           0    100      0 65499 i"
      },
      {
        "id": "ev-4",
        "label": "RPKI RTR Client Transport Status",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-border-01",
        "content": "RPKI Server 10.40.1.50:3323 - State: Established\nIPv4 ROA Records: 512,490 | Validation Mode: allow-invalid (bestpath does not reject Invalid)"
      }
    ],
    "topology": {
      "summary": "Border router peering with transit provider and partner AS, connected to internal RPKI RTR server.",
      "nodes": [
        {
          "id": "border",
          "label": "rtr-border-01",
          "type": "router",
          "role": "router",
          "zone": "edge",
          "ipOrCidr": "10.40.1.1"
        },
        {
          "id": "rtr-cache",
          "label": "RPKI Validator Cache",
          "type": "server",
          "role": "service",
          "zone": "management",
          "ipOrCidr": "10.40.1.50"
        },
        {
          "id": "peer-valid",
          "label": "Transit Peer (AS 65100)",
          "type": "router",
          "role": "upstream",
          "zone": "external",
          "ipOrCidr": "192.0.2.10"
        },
        {
          "id": "peer-sub",
          "label": "External Peer (AS 65499)",
          "type": "endpoint",
          "role": "peer",
          "zone": "external",
          "ipOrCidr": "198.51.100.14"
        }
      ],
      "links": [
        {
          "from": "border",
          "to": "rtr-cache",
          "label": "RTR TCP/3323"
        },
        {
          "from": "border",
          "to": "peer-valid",
          "label": "eBGP 192.0.2.10"
        },
        {
          "from": "border",
          "to": "peer-sub",
          "label": "eBGP 198.51.100.14"
        }
      ]
    },
    "hints": [
      "Inspect the RPKI validation state flags (`I*>`) in ev-3 to find which more-specific prefix has an RPKI Invalid origin AS yet still won BGP best-path selection.",
      "Why was an `Invalid` path chosen as `best`? Look at `bgp bestpath prefix-validate allow-invalid` in ev-1.",
      "Remove `allow-invalid` (enable ROV rejection) and explicitly `deny` `match rpki invalid` in `INBOUND-PEER`."
    ],
    "investigationFields": [
      {
        "id": "invalid_prefix",
        "label": "RPKI-Invalid Sub-Prefix Installed as Best Path",
        "prompt": "Select the RPKI-Invalid CIDR prefix marked `I*>` in the BGP table.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pfx-203-0-113-128-25",
            "label": "203.0.113.128/25"
          },
          {
            "id": "pfx-203-0-113-0-24",
            "label": "203.0.113.0/24"
          },
          {
            "id": "pfx-198-51-100-14-32",
            "label": "198.51.100.14/32"
          },
          {
            "id": "pfx-192-0-2-10-32",
            "label": "192.0.2.10/32"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "authorized_as",
        "label": "Authorized Origin AS According to the ROA",
        "prompt": "Which AS number is authorized in the ROA for 203.0.113.0/24?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "as-65400",
            "label": "AS 65400"
          },
          {
            "id": "as-65499",
            "label": "AS 65499"
          },
          {
            "id": "as-65000",
            "label": "AS 65000"
          },
          {
            "id": "as-65102",
            "label": "AS 65102"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "flawed_config_line",
        "label": "Config Line Permitting RPKI-Invalid Best Path",
        "prompt": "Select the BGP command in the router config that allowed RPKI-Invalid routes into best-path selection.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-allow-invalid",
            "label": "bgp bestpath prefix-validate allow-invalid"
          },
          {
            "id": "cmd-rpki-server",
            "label": "bgp rpki server tcp 10.40.1.50 port 3323 refresh 600"
          },
          {
            "id": "cmd-log-neighbor",
            "label": "bgp log-neighbor-changes"
          },
          {
            "id": "cmd-enforce-first-as",
            "label": "bgp enforce-first-as"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "rov_remediation",
        "label": "ROV Enforcement Fixes",
        "prompt": "Select all actions required to drop RPKI-Invalid announcements.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "remove_allow_invalid",
            "label": "Remove the RPKI invalid-route override so strict ROV rejection drops Invalid prefixes"
          },
          {
            "id": "deny_rpki_invalid_rm",
            "label": "Add a `route-map INBOUND-PEER deny` clause matching `rpki invalid`"
          },
          {
            "id": "disable_rtr_3323",
            "label": "Remove `bgp rpki server tcp 10.40.1.50` so state stays NotFound"
          },
          {
            "id": "force_localpref_200",
            "label": "Increase `local-preference 200` on AS 65499"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "invalid_prefix",
        "canonicalAnswer": "pfx-203-0-113-128-25",
        "optionExplanations": {
          "pfx-203-0-113-128-25": "`show ip bgp 203.0.113.0/24 longer-prefixes` flags `203.0.113.128/25` as `I*>` (RPKI Invalid yet installed as best path).",
          "pfx-203-0-113-0-24": "`203.0.113.0/24` originated by AS 65400 matches the valid ROA (`V*>`).",
          "pfx-198-51-100-14-32": "`198.51.100.14` is the BGP peer next-hop IP, not the hijacked sub-prefix.",
          "pfx-192-0-2-10-32": "`192.0.2.10` is not the RPKI-Invalid `/25` sub-prefix in the BGP table."
        },
        "missedGuidance": "Check ev-3 for the prefix flagged with `I*>` (RPKI Invalid, best path)."
      },
      {
        "fieldId": "authorized_as",
        "canonicalAnswer": "as-65400",
        "optionExplanations": {
          "as-65400": "The RPKI ROA cache table on `10.40.1.50:3323` authorizes origin `AS 65400` with maxLength `/24` for `203.0.113.0/24`.",
          "as-65499": "`AS 65499` is the unauthorized origin AS advertising the invalid `/25` hijack.",
          "as-65000": "`AS 65000` is not listed as the ROA origin AS for `203.0.113.0/24`.",
          "as-65102": "`AS 65102` does not appear in the RPKI ROA cache table."
        },
        "missedGuidance": "Check the `Origin-AS` column in the ROA table (ev-2)."
      },
      {
        "fieldId": "flawed_config_line",
        "canonicalAnswer": "cmd-allow-invalid",
        "optionExplanations": {
          "cmd-allow-invalid": "`bgp bestpath prefix-validate allow-invalid` explicitly overrides default ROV behavior and allows RPKI-Invalid prefixes to be installed in the RIB.",
          "cmd-rpki-server": "The `bgp rpki server` command establishes the legitimate RTR cache connection to `10.40.1.50:3323`.",
          "cmd-log-neighbor": "`bgp log-neighbor-changes` only controls syslog visibility for peer state transitions.",
          "cmd-enforce-first-as": "`bgp enforce-first-as` validates AS_PATH first-AS alignment and does not permit RPKI-Invalid routes."
        },
        "missedGuidance": "Check ev-1 under `router bgp 65030` for the `prefix-validate` directive."
      },
      {
        "fieldId": "rov_remediation",
        "canonicalAnswer": [
          "remove_allow_invalid",
          "deny_rpki_invalid_rm"
        ],
        "optionExplanations": {
          "remove_allow_invalid": "Deleting `bgp bestpath prefix-validate allow-invalid` prevents Invalid routes from ever winning best-path selection.",
          "deny_rpki_invalid_rm": "Explicitly denying `match rpki invalid` on inbound route-maps drops hijacked sub-prefixes at the edge before RIB installation.",
          "disable_rtr_3323": "Removing the RTR cache blinds the router to all ROAs, making hijacks appear `NotFound`.",
          "force_localpref_200": "Raising `local-preference` for `AS 65499` actively prefers the hijacker."
        },
        "missedGuidance": "Both removing `allow-invalid` and explicitly denying `rpki invalid` in inbound route-maps protect the RIB."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "invalid_prefix": "pfx-203-0-113-128-25",
        "authorized_as": "as-65400",
        "flawed_config_line": "cmd-allow-invalid",
        "rov_remediation": [
          "remove_allow_invalid",
          "deny_rpki_invalid_rm"
        ]
      },
      "incidentSummary": "AS 65499 hijacked `203.0.113.128/25` against a ROA authorizing only `203.0.113.0/24` (maxlen 24) from AS 65400. Although RPKI RTR validation flagged the prefix as `Invalid`, `bgp bestpath prefix-validate allow-invalid` allowed it to remain eligible and win via longest-prefix match.",
      "rootCause": "Enabling `bgp bestpath prefix-validate allow-invalid` without an inbound `route-map` `deny` rule for `match rpki invalid` defeats Route Origin Validation.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-border-01 BGP & RPKI Config",
          "finding": "bgp bestpath prefix-validate allow-invalid",
          "supportsConclusion": "Overrides RPKI Invalid suppression."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "RPKI ROA Cache Table (10.40.1.50:3323)",
          "finding": "203.0.113.0/24 Maxlen 24 Origin-AS 65400",
          "supportsConclusion": "Authoritative ROA invalidates /25 from AS 65499."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "show ip bgp 203.0.113.0/24 longer-prefixes",
          "finding": "I*> 203.0.113.128/25 198.51.100.14 ... 65499 i",
          "supportsConclusion": "Confirms Invalid prefix installed as best path."
        }
      ],
      "stepByStepWalkthrough": [
        "Verify the ROA for `203.0.113.0/24` permits only `/24` from AS `65400`.",
        "Observe `I*>` in `show ip bgp` proving the /25 from AS 65499 is RPKI-Invalid yet still best.",
        "Trace the behavior to `bgp bestpath prefix-validate allow-invalid` and the empty `INBOUND-PEER` route-map."
      ],
      "containmentSteps": [
        "Remove `bgp bestpath prefix-validate allow-invalid` and insert `route-map INBOUND-PEER deny 5 / match rpki invalid`."
      ],
      "remediationSteps": [
        "Deploy redundant RPKI RTR caches and enforce strict ROV drop policy on all external eBGP sessions."
      ],
      "verificationSteps": [
        "Confirm `203.0.113.128/25` disappears from `show ip bgp` and only `V*> 203.0.113.0/24` remains active."
      ],
      "keyTakeaways": [
        "Connecting an RPKI RTR server provides visibility only unless ROV drop/reject policy is enforced.",
        "`allow-invalid` leaves your network open to sub-prefix hijacks even when RPKI marks them Invalid."
      ],
      "mitreTechniques": [
        "T1599 - Network Boundary Bridging",
        "T1557 - Adversary-in-the-Middle"
      ],
      "references": [
        {
          "title": "RFC 6811 - BGP Prefix Origin Validation",
          "identifier": "RFC 6811"
        },
        {
          "title": "RFC 8210 - RPKI to Router Protocol (RTR)",
          "identifier": "RFC 8210"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-06",
    "incidentId": "INC-ACA-BGP-06",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 6,
    "title": "eBGP Session Flapping From Off-Path TCP Reset Lacking GTSM Protection",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "IXP Peering Router (Direct 1-Hop eBGP)",
    "estimatedMinutes": 15,
    "tags": [
      "bgp",
      "gtsm",
      "ttl-security",
      "tcp-rst"
    ],
    "learningObjectives": [
      "Understand Generalized TTL Security Mechanism (GTSM / RFC 5082) for direct eBGP peers",
      "Spot off-path spoofed TCP RST packets via anomalous IP TTL values",
      "Replace unnecessary `ebgp-multihop` with `ttl-security hops 1`"
    ],
    "briefing": "Direct IXP peering with 198.51.100.10 keeps resetting every few minutes due to unexpected TCP RST packets. Packet captures show spoofed source 198.51.100.10 packets arriving with IP TTL 48 on a directly connected L2 IXP subnet.",
    "objective": "Correlate the BGP config, TCP capture, and router logs to identify why off-path spoofed packets reached the BGP daemon and how to enforce GTSM.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-ixp-01 BGP Neighbor Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-ixp-01",
        "content": "interface TenGigabitEthernet0/0/0\n description IXP-Peering-VLAN-200\n ip address 198.51.100.11 255.255.255.0\n!\nrouter bgp 65040\n neighbor 198.51.100.10 remote-as 65600\n neighbor 198.51.100.10 ebgp-multihop 5"
      },
      {
        "id": "ev-2",
        "label": "Control-Plane Packet Capture (Te0/0/0)",
        "category": "Packet Capture",
        "formatHint": "text",
        "sourceDevice": "rtr-ixp-01",
        "content": "14:11:02.114 IP (tos 0xc0, ttl 255, id 4102, proto TCP) 198.51.100.10.179 > 198.51.100.11.49152: Flags [P.], seq 1044:1089 (Legitimate BGP Keepalive)\n14:11:03.882 IP (tos 0x00, ttl 48, id 9122, proto TCP) 198.51.100.10.179 > 198.51.100.11.49152: Flags [R], seq 1089, win 0, length 0"
      },
      {
        "id": "ev-3",
        "label": "rtr-ixp-01 Syslog Events",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-ixp-01",
        "content": "%BGP-5-ADJCHANGE: neighbor 198.51.100.10 Down Peer closed the session\n%BGP-3-NOTIFICATION: received from neighbor 198.51.100.10 6/2 (Administrative Reset)"
      },
      {
        "id": "ev-4",
        "label": "show ip bgp neighbors 198.51.100.10",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-ixp-01",
        "content": "BGP neighbor is 198.51.100.10, remote AS 65600, external link\n  External BGP neighbor may be up to 5 hops away.\n  Connection is ECN disabled, Min incoming TTL 0, Outgoing TTL 5"
      }
    ],
    "topology": {
      "summary": "Direct L2 IXP peering link between rtr-ixp-01 and remote AS 65600 peer across VLAN 200.",
      "nodes": [
        {
          "id": "ixp-rtr",
          "label": "rtr-ixp-01 (AS 65040)",
          "type": "router",
          "role": "router",
          "zone": "edge",
          "ipOrCidr": "198.51.100.11"
        },
        {
          "id": "ixp-peer",
          "label": "IXP Peer (AS 65600)",
          "type": "endpoint",
          "role": "peer",
          "zone": "external",
          "ipOrCidr": "198.51.100.10"
        },
        {
          "id": "transit-cloud",
          "label": "External Transit Path",
          "type": "cloud",
          "role": "network",
          "zone": "external",
          "ipOrCidr": "192.0.2.0/24"
        }
      ],
      "links": [
        {
          "from": "ixp-rtr",
          "to": "ixp-peer",
          "label": "1-Hop IXP VLAN 200 (Te0/0/0)"
        },
        {
          "from": "ixp-peer",
          "to": "transit-cloud",
          "label": "Upstream Routing"
        }
      ]
    },
    "hints": [
      "Compare the two packets in ev-2: the legitimate keepalive arrives with `ttl 255`, while the TCP RST has `ttl 48`.",
      "Because `ebgp-multihop 5` was left configured, `Min incoming TTL 0` allows off-path packets from multiple hops away to reach TCP port 179.",
      "Remove `ebgp-multihop 5` and configure `neighbor 198.51.100.10 ttl-security hops 1` (requiring incoming TTL >= 254) plus TCP-AO/MD5."
    ],
    "investigationFields": [
      {
        "id": "spoofed_ttl",
        "label": "Observed IP TTL of the Off-Path TCP Reset Packet",
        "prompt": "What IP TTL value appeared on the off-path TCP RST packet in the control-plane capture?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ttl-48",
            "label": "48"
          },
          {
            "id": "ttl-255",
            "label": "255"
          },
          {
            "id": "ttl-254",
            "label": "254"
          },
          {
            "id": "ttl-1",
            "label": "1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "weak_ebgp_cmd",
        "label": "Misconfigured Command Lowering Min Incoming TTL to 0",
        "prompt": "Which BGP neighbor setting in the config disabled direct 1-hop TTL protection?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-ebgp-multihop-5",
            "label": "neighbor 198.51.100.10 ebgp-multihop 5"
          },
          {
            "id": "cmd-ttl-sec-1",
            "label": "neighbor 198.51.100.10 ttl-security hops 1"
          },
          {
            "id": "cmd-update-source",
            "label": "neighbor 198.51.100.10 update-source TenGigabitEthernet0/0/0"
          },
          {
            "id": "cmd-timers",
            "label": "neighbor 198.51.100.10 timers 10 30"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "gtsm_cmd",
        "label": "GTSM Command for Direct 1-Hop eBGP Peer",
        "prompt": "Select the IOS-XE BGP command enabling GTSM (TTL Security) for 1 hop.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "cmd-gtsm-1",
            "label": "neighbor 198.51.100.10 ttl-security hops 1"
          },
          {
            "id": "cmd-multihop-1",
            "label": "neighbor 198.51.100.10 ebgp-multihop 1"
          },
          {
            "id": "cmd-disable-check",
            "label": "neighbor 198.51.100.10 disable-connected-check"
          },
          {
            "id": "cmd-gtsm-254",
            "label": "neighbor 198.51.100.10 ttl-security hops 254"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "expected_min_ttl",
        "label": "Minimum Incoming TTL Enforced by GTSM (1 Hop)",
        "prompt": "When single-hop GTSM is configured on a directly connected eBGP peering, what minimum IP TTL value must arriving BGP packets carry to be accepted?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ttl-min-254",
            "label": "254 (255 - 1)"
          },
          {
            "id": "ttl-min-1",
            "label": "1"
          },
          {
            "id": "ttl-min-64",
            "label": "64"
          },
          {
            "id": "ttl-min-128",
            "label": "128"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "spoofed_ttl",
        "canonicalAnswer": "ttl-48",
        "optionExplanations": {
          "ttl-48": "The `Te0/0/0` packet capture shows the spoofed off-path TCP RST arriving with IP `TTL=48` (having traversed multiple remote hops).",
          "ttl-255": "A TTL of 255 would indicate a directly connected GTSM peer originating packets at max TTL, not an off-path attacker.",
          "ttl-254": "TTL 254 is the minimum acceptable TTL threshold enforced by 1-hop GTSM, not the spoofed RST TTL.",
          "ttl-1": "TTL 1 is standard non-GTSM direct eBGP behavior, not the TTL observed on the spoofed RST."
        },
        "missedGuidance": "Review ev-2 to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "weak_ebgp_cmd",
        "canonicalAnswer": "cmd-ebgp-multihop-5",
        "optionExplanations": {
          "cmd-ebgp-multihop-5": "Configuring `ebgp-multihop 5` on a directly attached IXP peer dropped `Min incoming TTL` to `0`, accepting remote spoofed packets like TTL=48.",
          "cmd-ttl-sec-1": "`ttl-security hops 1` is the GTSM remediation command, not the misconfiguration currently active.",
          "cmd-update-source": "Setting `update-source` selects the local TCP endpoint IP and does not disable TTL checking.",
          "cmd-timers": "Tuning keepalive/hold timers does not lower minimum incoming TTL protection."
        },
        "missedGuidance": "Review ev-1 to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "gtsm_cmd",
        "canonicalAnswer": "cmd-gtsm-1",
        "optionExplanations": {
          "cmd-gtsm-1": "`neighbor 198.51.100.10 ttl-security hops 1` (RFC 5082 GTSM) sends BGP with TTL=255 and discards any incoming BGP packet with TTL < 254.",
          "cmd-multihop-1": "`ebgp-multihop 1` sets outbound TTL=1 and still leaves incoming TTL unrestricted.",
          "cmd-disable-check": "`disable-connected-check` only skips the directly-connected subnet check and provides no incoming TTL security.",
          "cmd-gtsm-254": "`ttl-security hops 254` accepts any incoming TTL >= 1 (`255 - 254`), completely defeating GTSM."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "expected_min_ttl",
        "canonicalAnswer": "ttl-min-254",
        "optionExplanations": {
          "ttl-min-254": "RFC 5082 GTSM computes minimum accepted TTL as `255 - hops`; with `hops 1`, packets must arrive with `TTL >= 254` (so TTL=48 resets drop immediately).",
          "ttl-min-1": "Minimum TTL 1 would accept packets from anywhere on the internet, including the TTL=48 spoofed RST.",
          "ttl-min-64": "TTL 64 is a common default host OS initial TTL, not the GTSM 1-hop threshold.",
          "ttl-min-128": "TTL 128 is a common Windows default TTL, not the RFC 5082 1-hop GTSM threshold."
        },
        "missedGuidance": "RFC 5082 sets outgoing TTL to 255 and requires incoming TTL >= `255 - hops` (254 for 1 hop)."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "spoofed_ttl": "ttl-48",
        "weak_ebgp_cmd": "cmd-ebgp-multihop-5",
        "gtsm_cmd": "cmd-gtsm-1",
        "expected_min_ttl": "ttl-min-254"
      },
      "incidentSummary": "An off-path host sent spoofed TCP RST packets (`ttl 48`) pretending to be 198.51.100.10, resetting the IXP BGP session because `ebgp-multihop 5` lowered `Min incoming TTL` to 0 and TCP MD5/AO was absent.",
      "rootCause": "Configuring `ebgp-multihop 5` on a directly connected IXP peer disabled TTL=255 checking (`Min incoming TTL 0`), leaving TCP/179 exposed to remote spoofed packets.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-ixp-01 BGP Neighbor Configuration",
          "finding": "neighbor 198.51.100.10 ebgp-multihop 5",
          "supportsConclusion": "Disables direct-peer TTL protection."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "Control-Plane Packet Capture (Te0/0/0)",
          "finding": "ttl 48 ... Flags [R]",
          "supportsConclusion": "Proves the TCP RST originated off-path rather than from the 1-hop neighbor (ttl 255)."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "show ip bgp neighbors 198.51.100.10",
          "finding": "Min incoming TTL 0, Outgoing TTL 5",
          "supportsConclusion": "Confirms BGP accepts packets regardless of hop count."
        }
      ],
      "stepByStepWalkthrough": [
        "Compare packet TTLs in ev-2 (255 vs 48) to confirm off-path spoofing.",
        "Note in ev-4 that `ebgp-multihop 5` caused `Min incoming TTL 0`."
      ],
      "containmentSteps": [
        "Remove `ebgp-multihop 5` and apply `neighbor 198.51.100.10 ttl-security hops 1` (both peers must enable GTSM)."
      ],
      "remediationSteps": [
        "Combine GTSM (`ttl-security hops 1`) with TCP-AO/MD5 authentication and control-plane ACLs restricting TCP/179."
      ],
      "verificationSteps": [
        "Check `show ip bgp neighbors 198.51.100.10` and confirm `Min incoming TTL 254, Outgoing TTL 255`."
      ],
      "keyTakeaways": [
        "Never leave `ebgp-multihop` configured on directly connected peers.",
        "GTSM (RFC 5082) blocks off-path BGP resets because remote senders cannot arrive with TTL >= 254."
      ],
      "mitreTechniques": [
        "T1498 - Network Denial of Service",
        "T1557 - Adversary-in-the-Middle"
      ],
      "references": [
        {
          "title": "RFC 5082 - The Generalized TTL Security Mechanism (GTSM)",
          "identifier": "RFC 5082"
        },
        {
          "title": "RFC 7454 - BGP Session Protection",
          "identifier": "RFC 7454"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-07",
    "incidentId": "INC-ACA-BGP-07",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 7,
    "title": "Untrusted BGP Community Tag Poisoning Elevating Local-Preference to 250",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Multi-Partner WAN Edge (AS 65001)",
    "estimatedMinutes": 20,
    "tags": [
      "bgp",
      "communities",
      "local-preference",
      "traffic-diversion"
    ],
    "learningObjectives": [
      "Audit BGP community-based traffic engineering `route-map` policies",
      "Detect privilege escalation of external routes when internal communities are not scrubbed at ingress",
      "Implement ingress community scrubbing (`set comm-list DELETE-INTERNAL delete`) on untrusted eBGP peers"
    ],
    "briefing": "Internal data center traffic toward Backup Storage the affected subnet suddenly shifted off our private MPLS link (`local-pref 150`) onto untrusted partner link Gi0/0/2 (`198.51.100.22`). The partner link is supposed to act only as a cold backup (`local-pref 80`).",
    "objective": "Trace the BGP attribute elevation across the routing tables, inbound route-maps, and community lists to pinpoint the policy bypass.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-partner-02 Inbound BGP Route-Maps & Community Lists",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-partner-02",
        "content": "ip bgp-community new-format\nip community-list standard INTERNAL-GOLD permit 65001:999\n!\nrouter bgp 65001\n neighbor 198.51.100.22 remote-as 65700\n neighbor 198.51.100.22 description Untrusted-Partner-Gi0/0/2\n neighbor 198.51.100.22 route-map PARTNER-IN in\n!\nroute-map PARTNER-IN permit 10\n match community INTERNAL-GOLD\n set local-preference 250\n!\nroute-map PARTNER-IN permit 20\n set local-preference 80"
      },
      {
        "id": "ev-2",
        "label": "show ip bgp 172.16.40.0/22",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-partner-02",
        "content": "BGP routing table entry for 172.16.40.0/22, version 6012\nPaths: (2 available, best #1, table default)\n  65700\n    198.51.100.22 from 198.51.100.22 (198.51.100.22)\n      Origin IGP, localpref 250, valid, external, best\n      Community: 65001:999\n  65090 (MPLS-Core)\n    10.200.1.2 from 10.200.1.2 (10.200.1.2)\n      Origin IGP, localpref 150, valid, internal"
      },
      {
        "id": "ev-3",
        "label": "rtr-partner-02 Interface Gi0/0/2 Status",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-partner-02",
        "content": "GigabitEthernet0/0/2 is up, line protocol is up\n  Internet address is 198.51.100.21/30\n  5 minute output rate 4.2 Gbps (normally < 10 Mbps standby)"
      },
      {
        "id": "ev-4",
        "label": "NetFlow Egress Anomaly Report",
        "category": "SIEM Logs",
        "formatHint": "json",
        "sourceDevice": "netflow-collector",
        "content": "{\n  \"timestamp\": \"2026-12-10T16:40:00Z\",\n  \"src_net\": \"10.30.0.0/16\",\n  \"dst_net\": \"172.16.40.0/22\",\n  \"egress_interface\": \"GigabitEthernet0/0/2\",\n  \"next_hop\": \"198.51.100.22\",\n  \"bytes_5m\": 157500000000\n}"
      },
      {
        "id": "ev-5",
        "label": "Network Architecture Policy Memo (Excerpt)",
        "category": "Policy",
        "formatHint": "text",
        "sourceDevice": "netops-docs",
        "content": "Standard Community 65001:999 is reserved exclusively for internal iBGP MPLS traffic-engineering.\nExternal eBGP peers MUST have all 65001:* communities stripped upon ingress."
      }
    ],
    "topology": {
      "summary": "MPLS core path and partner backup WAN circuit converging at rtr-partner-02.",
      "nodes": [
        {
          "id": "dc-core",
          "label": "DC Core (AS 65001)",
          "type": "server",
          "role": "core",
          "zone": "internal",
          "ipOrCidr": "10.30.0.1"
        },
        {
          "id": "rtr-p2",
          "label": "rtr-partner-02",
          "type": "router",
          "role": "router",
          "zone": "edge",
          "ipOrCidr": "198.51.100.21"
        },
        {
          "id": "mpls",
          "label": "MPLS Backup Link (AS 65090)",
          "type": "server",
          "role": "wan",
          "zone": "wan",
          "ipOrCidr": "10.200.1.2"
        },
        {
          "id": "partner",
          "label": "External Partner (AS 65700)",
          "type": "endpoint",
          "role": "peer",
          "zone": "external",
          "ipOrCidr": "198.51.100.22"
        }
      ],
      "links": [
        {
          "from": "dc-core",
          "to": "rtr-p2",
          "label": "iBGP"
        },
        {
          "from": "rtr-p2",
          "to": "mpls",
          "label": "MPLS LocalPref 150"
        },
        {
          "from": "rtr-p2",
          "to": "partner",
          "label": "Gi0/0/2 eBGP 198.51.100.22"
        }
      ]
    },
    "hints": [
      "Inspect the `Community:` attribute attached to the route received from `198.51.100.22` in ev-2 and compare it to the internal community list in ev-1.",
      "In `route-map PARTNER-IN`, sequence 10 matches `INTERNAL-GOLD` (`65001:999`) BEFORE setting default `local-preference 80`, elevating an external peer to `localpref 250`.",
      "Strip internal `65001:*` communities at eBGP ingress and remove `match community INTERNAL-GOLD` from untrusted partner policies."
    ],
    "investigationFields": [
      {
        "id": "poisoned_community",
        "label": "Internal Community Tag Spoofed by AS 65700",
        "prompt": "Select the BGP community value (`ASN:VAL`) sent by 198.51.100.22 to hijack local-preference.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "comm-65001-999",
            "label": "65001:999"
          },
          {
            "id": "comm-65700-100",
            "label": "65700:100"
          },
          {
            "id": "comm-65000-666",
            "label": "65000:666"
          },
          {
            "id": "comm-no-export",
            "label": "no-export (65535:65281)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "diverted_prefix",
        "label": "Backup Storage Prefix Diverted to Gi0/0/2",
        "prompt": "Select the CIDR prefix whose traffic shifted to 198.51.100.22.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pfx-172-16-40-0-22",
            "label": "172.16.40.0/22"
          },
          {
            "id": "pfx-10-30-0-0-16",
            "label": "10.30.0.0/16"
          },
          {
            "id": "pfx-198-51-100-20-30",
            "label": "198.51.100.20/30"
          },
          {
            "id": "pfx-10-200-1-0-24",
            "label": "10.200.1.0/24"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "elevated_localpref",
        "label": "Resulting Local-Preference Applied to the Partner Path",
        "prompt": "What local-preference value beat the MPLS path (150)?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "lp-250",
            "label": "250"
          },
          {
            "id": "lp-150",
            "label": "150"
          },
          {
            "id": "lp-100",
            "label": "100"
          },
          {
            "id": "lp-50",
            "label": "50"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "community_remediation",
        "label": "Required BGP Community Scrubbing & Policy Fixes",
        "prompt": "Select all controls needed to block BGP community poisoning.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "scrub_internal_comms",
            "label": "Strip all internal `65001:*` communities at eBGP ingress (`set comm-list ... delete`)"
          },
          {
            "id": "remove_gold_from_partner",
            "label": "Remove `match community INTERNAL-GOLD` from `PARTNER-IN` so external peers cannot trigger elevated internal local-preference"
          },
          {
            "id": "enable_send_community",
            "label": "Add `send-community both` toward 198.51.100.22"
          },
          {
            "id": "lower_mpls_localpref",
            "label": "Change MPLS core `local-preference` from 150 to 50"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "poisoned_community",
        "canonicalAnswer": "comm-65001-999",
        "optionExplanations": {
          "comm-65001-999": "External peer `198.51.100.22` (AS 65700) attached our internal `INTERNAL-GOLD` community `65001:999`, matching `PARTNER-IN` and boosting `local-preference` to 250.",
          "comm-65700-100": "`65700:100` is not the internal community matched by `INTERNAL-GOLD`.",
          "comm-65000-666": "`65000:666` is an RTBH blackhole community, not the traffic-engineering tag on `rtr-partner-02`.",
          "comm-no-export": "`no-export` prevents eBGP re-advertisement and does not elevate `local-preference` to 250."
        },
        "missedGuidance": "Check the `Community:` line in ev-2 and `INTERNAL-GOLD` in ev-1."
      },
      {
        "fieldId": "diverted_prefix",
        "canonicalAnswer": "pfx-172-16-40-0-22",
        "optionExplanations": {
          "pfx-172-16-40-0-22": "`show ip bgp 172.16.40.0/22` and NetFlow show backup storage prefix `172.16.40.0/22` diverted from MPLS (`10.200.1.2`) onto partner link `Gi0/0/2`.",
          "pfx-10-30-0-0-16": "`10.30.0.0/16` is the internal source network sending backup traffic, not the diverted destination prefix.",
          "pfx-198-51-100-20-30": "`198.51.100.21/30` is the partner link subnet on `Gi0/0/2`, not the diverted backup storage CIDR.",
          "pfx-10-200-1-0-24": "`10.200.1.2` is the legitimate MPLS core next-hop IP."
        },
        "missedGuidance": "Identify the destination prefix in ev-2 and ev-4."
      },
      {
        "fieldId": "elevated_localpref",
        "canonicalAnswer": "lp-250",
        "optionExplanations": {
          "lp-250": "`PARTNER-IN` matched `INTERNAL-GOLD` (`65001:999`) and set `local-preference 250`, overriding the legitimate MPLS path (`local-preference 150`).",
          "lp-150": "150 is the local-preference of the legitimate MPLS core path that lost to 250.",
          "lp-100": "100 is the default BGP local-preference, which is lower than MPLS (150).",
          "lp-50": "50 is lower than both default (100) and MPLS (150) and would not win best-path selection."
        },
        "missedGuidance": "Check the `localpref` value for path #1 from 198.51.100.22 in ev-2."
      },
      {
        "fieldId": "community_remediation",
        "canonicalAnswer": [
          "scrub_internal_comms",
          "remove_gold_from_partner"
        ],
        "optionExplanations": {
          "scrub_internal_comms": "Scrubbing internal `65001:*` communities on all untrusted eBGP ingress stops external peers from spoofing internal TE tags.",
          "remove_gold_from_partner": "Removing `match community INTERNAL-GOLD` from `PARTNER-IN` ensures partner prefixes never receive elevated internal local-preference.",
          "enable_send_community": "Enabling `send-community` leaks internal communities outbound to the partner rather than scrubbing inbound tags.",
          "lower_mpls_localpref": "Lowering MPLS local-preference to 50 permanently shifts traffic away from the preferred MPLS core."
        },
        "missedGuidance": "Both stripping internal communities at eBGP ingress and removing privileged community matching from external route-maps are required."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "poisoned_community": "comm-65001-999",
        "diverted_prefix": "pfx-172-16-40-0-22",
        "elevated_localpref": "lp-250",
        "community_remediation": [
          "scrub_internal_comms",
          "remove_gold_from_partner"
        ]
      },
      "incidentSummary": "Partner AS 65700 tagged `172.16.40.0/22` with internal community `65001:999`. Because `PARTNER-IN` failed to scrub internal communities and evaluated `match community INTERNAL-GOLD` on an external session, the partner route received `localpref 250`, overriding the MPLS core (`150`).",
      "rootCause": "Failure to scrub internal BGP communities on untrusted eBGP ingress combined with reusing an internal TE `match community` clause inside `PARTNER-IN`.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-partner-02 Inbound BGP Route-Maps & Community Lists",
          "finding": "route-map PARTNER-IN permit 10 / match community INTERNAL-GOLD / set local-preference 250",
          "supportsConclusion": "Grants elevated local-pref when external peer attaches 65001:999."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "show ip bgp 172.16.40.0/22",
          "finding": "localpref 250, valid, external, best / Community: 65001:999",
          "supportsConclusion": "Proves partner prefix won best path via community spoofing."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "Network Architecture Policy Memo (Excerpt)",
          "finding": "External eBGP peers MUST have all 65001:* communities stripped",
          "supportsConclusion": "Documents policy violation."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `show ip bgp 172.16.40.0/22` and see `localpref 250` with `Community: 65001:999` from external AS 65700.",
        "Trace `PARTNER-IN` sequence 10 and confirm it trusts external community tags instead of scrubbing `65001:*`."
      ],
      "containmentSteps": [
        "Delete `route-map PARTNER-IN permit 10` immediately and soft-reset inbound from 198.51.100.22."
      ],
      "remediationSteps": [
        "Enforce an ingress `ip community-list` deletion rule stripping `65001:*` on all external eBGP peers."
      ],
      "verificationSteps": [
        "Verify `172.16.40.0/22` from 198.51.100.22 drops to `localpref 80` and best path reverts to MPLS (`localpref 150`)."
      ],
      "keyTakeaways": [
        "Always scrub your own ASN communities (`ASN:*`) on eBGP ingress (RFC 7454).",
        "Never apply internal traffic-engineering `match community` rules to external peer route-maps."
      ],
      "mitreTechniques": [
        "T1557 - Adversary-in-the-Middle",
        "T1599 - Network Boundary Bridging"
      ],
      "references": [
        {
          "title": "RFC 7454 Section 11 - BGP Community Scrubbing",
          "identifier": "RFC 7454"
        },
        {
          "title": "Blackholing & Community Hijack Advisories",
          "identifier": "RFC 7999"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-08",
    "incidentId": "INC-ACA-BGP-08",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 8,
    "title": "Mutual OSPF-BGP Redistribution Loop Creating Sub-Optimal Route Feedback",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Dual Data Center Border Pair (AS 65010 / OSPF Area 0)",
    "estimatedMinutes": 20,
    "tags": [
      "ospf",
      "bgp",
      "redistribution",
      "route-tagging",
      "ad"
    ],
    "learningObjectives": [
      "Trace two-point mutual redistribution loops driven by Administrative Distance mismatches (OSPF 110 vs iBGP 200)",
      "Identify why untagged OSPF external routes re-enter BGP and oscillate",
      "Apply route-tags (`set tag` / `match tag` deny) in redistribution route-maps"
    ],
    "briefing": "Packet loss and severe route flapping hit an internal subnet across Data Center 1 and Data Center 2 right after a second border router (`rtr-dc-02`) went live with mutual BGP/OSPF redistribution.",
    "objective": "Analyze configs and routing tables from both border routers to pinpoint the redistribution feedback loop, the AD inversion, and the route-tag remediation.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-dc-01 Routing & Redistribution Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-dc-01",
        "content": "router ospf 1\n router-id 10.255.0.1\n redistribute bgp 65010 subnets\n!\nrouter bgp 65010\n neighbor 10.255.0.2 remote-as 65010\n neighbor 192.0.2.5 remote-as 65800\n redistribute ospf 1 match internal external 1 external 2"
      },
      {
        "id": "ev-2",
        "label": "rtr-dc-02 Routing & Redistribution Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-dc-02",
        "content": "router ospf 1\n router-id 10.255.0.2\n redistribute bgp 65010 subnets\n!\nrouter bgp 65010\n neighbor 10.255.0.1 remote-as 65010\n redistribute ospf 1 match internal external 1 external 2"
      },
      {
        "id": "ev-3",
        "label": "rtr-dc-02 show ip route 10.88.0.0",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-dc-02",
        "content": "Routing entry for 10.88.0.0/16\n  Known via \"ospf 1\", distance 110, metric 20, type extern 2\n  Redistributing via bgp 65010\n  Last update from 10.255.1.1 on TenGigabitEthernet0/1, 00:00:02 ago (route age resets every 15s)"
      },
      {
        "id": "ev-4",
        "label": "rtr-dc-02 show ip bgp 10.88.0.0/16",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-dc-02",
        "content": "BGP routing table entry for 10.88.0.0/16\nPaths: (2 available, best #1, table default)\n  Local (redistributed from OSPF 1, weight 32768)\n    10.255.1.1 from 0.0.0.0\n  65800\n    192.0.2.5 from 10.255.0.1 (iBGP distance 200)"
      },
      {
        "id": "ev-5",
        "label": "Syslog Routing Oscillation Log",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-dc-02",
        "content": "%BGP-5-UPD_FLAP: Prefix 10.88.0.0/16 next-hop toggled between 10.255.0.1 (iBGP AD 200) and 10.255.1.1 (OSPF E2 AD 110)"
      }
    ],
    "topology": {
      "summary": "Dual border routers rtr-dc-01 and rtr-dc-02 bridging OSPF Area 0 and AS 65010 BGP.",
      "nodes": [
        {
          "id": "ext",
          "label": "WAN Peer (AS 65800)",
          "type": "router",
          "role": "upstream",
          "zone": "external",
          "ipOrCidr": "192.0.2.5"
        },
        {
          "id": "dc1",
          "label": "rtr-dc-01",
          "type": "router",
          "role": "router",
          "zone": "border",
          "ipOrCidr": "10.255.0.1"
        },
        {
          "id": "dc2",
          "label": "rtr-dc-02",
          "type": "router",
          "role": "router",
          "zone": "border",
          "ipOrCidr": "10.255.0.2"
        },
        {
          "id": "core",
          "label": "DC Core OSPF Area 0",
          "type": "server",
          "role": "core",
          "zone": "internal",
          "ipOrCidr": "10.255.1.1"
        }
      ],
      "links": [
        {
          "from": "ext",
          "to": "dc1",
          "label": "eBGP 192.0.2.5"
        },
        {
          "from": "dc1",
          "to": "dc2",
          "label": "iBGP AS 65010"
        },
        {
          "from": "dc1",
          "to": "core",
          "label": "OSPF Area 0"
        },
        {
          "from": "dc2",
          "to": "core",
          "label": "OSPF Area 0"
        }
      ]
    },
    "hints": [
      "Compare Administrative Distances on `rtr-dc-02` in ev-3/ev-4: OSPF (`110`) beats iBGP (`200`), so `rtr-dc-02` prefers the OSPF-redistributed route back toward `rtr-dc-01` and re-injects it into BGP with weight 32768.",
      "Additionally, `redistribute ospf 1 match internal external 1 external 2` pulls OSPF external routes (originally from BGP!) right back into BGP.",
      "Tag routes during redistribution (`set tag 65010`) and deny matching tags in the opposite `route-map` (`deny` `match tag 65010`)."
    ],
    "investigationFields": [
      {
        "id": "oscillating_prefix",
        "label": "Prefix Experiencing OSPF/BGP Redistribution Feedback Loop",
        "prompt": "Select the subnet oscillating between OSPF and BGP.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pfx-10-88-0-0-16",
            "label": "10.88.0.0/16"
          },
          {
            "id": "pfx-10-255-0-0-16",
            "label": "10.255.0.0/16"
          },
          {
            "id": "pfx-192-0-2-0-24",
            "label": "192.0.2.0/24"
          },
          {
            "id": "pfx-0-0-0-0-0",
            "label": "0.0.0.0/0"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "ad_comparison",
        "label": "Why rtr-dc-02 Chose OSPF Over iBGP",
        "prompt": "Why did rtr-dc-02 prefer OSPF over the iBGP path from rtr-dc-01?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ospf_110_beats_ibgp_200",
            "label": "OSPF (AD 110) is lower than iBGP (AD 200), overriding the true iBGP path and feeding it back into BGP"
          },
          {
            "id": "ebgp_20_beats_ospf_110",
            "label": "eBGP (AD 20) is lower than OSPF (AD 110) on rtr-dc-02"
          },
          {
            "id": "ospf_metric_higher",
            "label": "OSPF Type-2 metric 20 overrides BGP weight 32768"
          },
          {
            "id": "ibgp_split_horizon",
            "label": "iBGP split-horizon deleted the route before OSPF installed it"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "loop_prevention_mechanism",
        "label": "Required Redistribution Loop-Prevention Controls",
        "prompt": "Select all controls needed to break mutual redistribution loops safely.",
        "type": "multi_select",
        "weight": 50,
        "required": true,
        "options": [
          {
            "id": "route_tags",
            "label": "Attach route tags (`set tag`) in redistribution `route-map`s and explicitly deny tagged routes in the reverse direction"
          },
          {
            "id": "drop_ospf_ext_into_bgp",
            "label": "Remove `external 1 external 2` from `redistribute ospf 1` unless explicitly required and tag-filtered"
          },
          {
            "id": "prefer_ibgp_over_ospf",
            "label": "Use `route-map` / prefix-lists so BGP-originated prefixes are never re-redistributed back into BGP"
          },
          {
            "id": "remove_bgp_subnets",
            "label": "Remove `subnets` from `redistribute bgp 65010` so only classful networks advertise"
          },
          {
            "id": "lower_ospf_ad",
            "label": "Lower OSPF external AD from 110 to 15 on both border routers"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "oscillating_prefix",
        "canonicalAnswer": "pfx-10-88-0-0-16",
        "optionExplanations": {
          "pfx-10-88-0-0-16": "`show ip route 10.88.0.0`, `show ip bgp 10.88.0.0/16`, and the oscillation syslog all trace the feedback loop on `10.88.0.0/16`.",
          "pfx-10-255-0-0-16": "`10.255.0.1` and `.2` are router Loopback/peering addresses, not the oscillating subnet.",
          "pfx-192-0-2-0-24": "`192.0.2.5` is the external WAN peer IP, not the oscillating prefix.",
          "pfx-0-0-0-0-0": "The default route is not the prefix flapping in `rtr-dc-02` routing logs."
        },
        "missedGuidance": "Check ev-3, ev-4, and ev-5 for the prefix oscillating between AD 110 and AD 200."
      },
      {
        "fieldId": "ad_comparison",
        "canonicalAnswer": "ospf_110_beats_ibgp_200",
        "optionExplanations": {
          "ospf_110_beats_ibgp_200": "Once `rtr-dc-01` redistributed `10.88.0.0/16` into OSPF, `rtr-dc-02` saw OSPF (AD 110) beat iBGP (AD 200), installed OSPF, and redistributed it back into BGP.",
          "ebgp_20_beats_ospf_110": "`rtr-dc-02` learned `10.88.0.0/16` via iBGP (AD 200) from `rtr-dc-01`, not via eBGP (AD 20).",
          "ospf_metric_higher": "Administrative Distance is compared before protocol-specific metrics or BGP weight.",
          "ibgp_split_horizon": "`rtr-dc-02` did receive the iBGP route from `rtr-dc-01`; it simply lost RIB selection to OSPF AD 110."
        },
        "missedGuidance": "iBGP has AD 200 while OSPF has AD 110, causing `rtr-dc-02` to prefer OSPF and feed the route back into BGP with weight 32768."
      },
      {
        "fieldId": "loop_prevention_mechanism",
        "canonicalAnswer": [
          "route_tags",
          "drop_ospf_ext_into_bgp",
          "prefer_ibgp_over_ospf"
        ],
        "optionExplanations": {
          "route_tags": "Tagging redistributed routes and denying those tags in the opposite direction is the canonical loop-prevention pattern for mutual redistribution.",
          "drop_ospf_ext_into_bgp": "Avoiding `match external 1 external 2` prevents BGP routes redistributed into OSPF as E1/E2 LSAs from re-entering BGP.",
          "prefer_ibgp_over_ospf": "Prefix-list/route-map boundaries prevent BGP-originated space from looping back into BGP at the secondary border.",
          "remove_bgp_subnets": "Dropping `subnets` breaks CIDR routing without solving mutual redistribution feedback.",
          "lower_ospf_ad": "Lowering OSPF AD further below 200 worsens AD inversion against both iBGP and eBGP."
        },
        "missedGuidance": "Select route tagging, excluding untagged OSPF external routes from entering BGP, and filtering BGP prefixes against re-redistribution."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "oscillating_prefix": "pfx-10-88-0-0-16",
        "ad_comparison": "ospf_110_beats_ibgp_200",
        "loop_prevention_mechanism": [
          "route_tags",
          "drop_ospf_ext_into_bgp",
          "prefer_ibgp_over_ospf"
        ]
      },
      "incidentSummary": "Unfiltered two-point mutual redistribution between BGP (iBGP AD 200) and OSPF (AD 110) on `rtr-dc-01` and `rtr-dc-02` caused `10.88.0.0/16` to loop back from OSPF into BGP with local weight `32768`, triggering continuous route flapping.",
      "rootCause": "Missing route-tagging and `match external` filtering during mutual BGP/OSPF redistribution across two border routers allowed AD inversion (110 < 200).",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-dc-01 Routing & Redistribution Config",
          "finding": "redistribute ospf 1 match internal external 1 external 2 (no route-map)",
          "supportsConclusion": "Imports OSPF external LSAs originally from BGP right back into BGP."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "rtr-dc-02 show ip route 10.88.0.0",
          "finding": "Known via \"ospf 1\", distance 110 ... Redistributing via bgp 65010",
          "supportsConclusion": "Shows rtr-dc-02 preferring OSPF and injecting back into BGP."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "Syslog Routing Oscillation Log",
          "finding": "toggled between 10.255.0.1 (iBGP AD 200) and 10.255.1.1 (OSPF E2 AD 110)",
          "supportsConclusion": "Confirms AD-driven feedback oscillation."
        }
      ],
      "stepByStepWalkthrough": [
        "Observe `rtr-dc-01` redistributes eBGP route `10.88.0.0/16` into OSPF Area 0 as External Type 2 (AD 110).",
        "Verify `rtr-dc-02` prefers OSPF (AD 110) over iBGP (AD 200) and redistributes OSPF E2 back into BGP with weight 32768."
      ],
      "containmentSteps": [
        "Stop redistributing OSPF `external 1 external 2` into BGP on both routers immediately."
      ],
      "remediationSteps": [
        "Implement bidirectional `route-map` policies setting distinct route tags (`set tag 65010` / `set tag 1`) and explicitly denying those tags from looping back."
      ],
      "verificationSteps": [
        "Verify `show ip bgp 10.88.0.0/16` on `rtr-dc-02` shows only the iBGP path via `10.255.0.1` (`192.0.2.5`) without weight 32768 loop."
      ],
      "keyTakeaways": [
        "Two-point mutual redistribution without route tags causes AD inversion loops.",
        "Prefer `network` statements or strict internal-only prefix-lists in BGP rather than raw `redistribute ospf`."
      ],
      "mitreTechniques": [
        "T1498 - Network Denial of Service"
      ],
      "references": [
        {
          "title": "Cisco Route Redistribution Loop Prevention Guide",
          "identifier": "Cisco IOS-XE"
        },
        {
          "title": "RFC 7454 - BGP Routing Stability",
          "identifier": "RFC 7454"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-09",
    "incidentId": "INC-ACA-BGP-09",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 9,
    "title": "Missing Strict uRPF & Asymmetric BGP Filter Enabling Spoofed Amplification",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Customer Aggregation Router (AS 65300)",
    "estimatedMinutes": 20,
    "tags": [
      "urpf",
      "bcp38",
      "anti-spoofing",
      "bgp-filtering"
    ],
    "learningObjectives": [
      "Audit edge interfaces for missing BCP 38 / uRPF source-address validation",
      "Distinguish strict (`rx`) vs loose (`any`) uRPF behavior on single-homed customer interfaces",
      "Combine customer prefix-lists with strict uRPF to stop IP spoofing outbound"
    ],
    "briefing": "Abuse complaints report our AS 65300 customer link (`TenGigabitEthernet0/1/0`, customer prefix `192.0.2.64/26`) is sourcing massive DNS amplification attacks using forged source IPs belonging to external banks (`203.0.113.0/24`). Even after adding an inbound BGP prefix-list, spoofed IP packets continue exiting toward upstream ISP.",
    "objective": "Correlate interface settings, NetFlow records, and BGP customer policies to explain why spoofed data-plane packets bypassed BGP filtering and fix both control and data planes.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-agg-01 Customer Interface & BGP Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-agg-01",
        "content": "interface TenGigabitEthernet0/1/0\n description Single-Homed-Customer-AS65333\n ip address 192.0.2.1 255.255.255.252\n ! ip verify unicast source reachable-via rx is NOT configured\n!\nip prefix-list CUST-65333 seq 10 permit 192.0.2.64/26\n!\nrouter bgp 65300\n neighbor 192.0.2.2 remote-as 65333\n neighbor 192.0.2.2 prefix-list CUST-65333 in"
      },
      {
        "id": "ev-2",
        "label": "NetFlow Ingress Sample on Te0/1/0",
        "category": "Network Telemetry",
        "formatHint": "json",
        "sourceDevice": "netflow-gw",
        "content": "{\n  \"ingress_interface\": \"TenGigabitEthernet0/1/0\",\n  \"src_ip\": \"203.0.113.55\",\n  \"dst_ip\": \"198.51.100.88\",\n  \"protocol\": \"UDP\",\n  \"src_port\": 49210,\n  \"dst_port\": 53,\n  \"packets_per_sec\": 145000\n}"
      },
      {
        "id": "ev-3",
        "label": "show ip cef 203.0.113.55",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-agg-01",
        "content": "203.0.113.0/24\n  nexthop 198.51.100.1 TenGigabitEthernet0/0/0 (Upstream ISP)"
      },
      {
        "id": "ev-4",
        "label": "show ip interface Te0/1/0 | include verify",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-agg-01",
        "content": "IP verify source reachable-via: disabled\nIP access-group inbound: none"
      },
      {
        "id": "ev-5",
        "label": "BGP Neighbor Statistics (192.0.2.2)",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-agg-01",
        "content": "Accepted prefixes: 1 (192.0.2.64/26)\nDenied prefixes: 0 (control plane filter is working; data plane has no anti-spoofing)"
      }
    ],
    "topology": {
      "summary": "Single-homed customer aggregation link Te0/1/0 forwarding toward upstream ISP Te0/0/0.",
      "nodes": [
        {
          "id": "cust",
          "label": "Customer AS 65333",
          "type": "endpoint",
          "role": "customer",
          "zone": "external",
          "ipOrCidr": "192.0.2.2"
        },
        {
          "id": "agg",
          "label": "rtr-agg-01 (AS 65300)",
          "type": "router",
          "role": "router",
          "zone": "edge",
          "ipOrCidr": "192.0.2.1"
        },
        {
          "id": "isp",
          "label": "Upstream Transit",
          "type": "router",
          "role": "upstream",
          "zone": "external",
          "ipOrCidr": "198.51.100.1"
        }
      ],
      "links": [
        {
          "from": "cust",
          "to": "agg",
          "label": "Te0/1/0 (192.0.2.64/26)"
        },
        {
          "from": "agg",
          "to": "isp",
          "label": "Te0/0/0 (198.51.100.1)"
        }
      ]
    },
    "hints": [
      "A BGP `prefix-list` (`CUST-65333`) only filters BGP routing announcements on the control plane—it does NOT inspect data-plane packet source IP addresses.",
      "Look at ev-3: `203.0.113.55` routes via `Te0/0/0`, yet packets with source `203.0.113.55` are arriving on `Te0/1/0`.",
      "On a single-homed customer interface `Te0/1/0`, configure Strict uRPF: `ip verify unicast source reachable-via rx` (plus an ingress BCP 38 ACL allowing only `192.0.2.64/26`)."
    ],
    "investigationFields": [
      {
        "id": "customer_iface",
        "label": "Customer Interface Missing BCP 38 Source Validation",
        "prompt": "Select the router interface receiving spoofed-source UDP/53 packets.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-te0-1-0",
            "label": "Te0/1/0 (TenGigabitEthernet0/1/0)"
          },
          {
            "id": "if-te0-0-0",
            "label": "Te0/0/0 (TenGigabitEthernet0/0/0)"
          },
          {
            "id": "if-gi0-0-0",
            "label": "Gi0/0/0 (GigabitEthernet0/0/0)"
          },
          {
            "id": "if-lo0",
            "label": "Loopback0"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "spoofed_src_ip",
        "label": "Forged Source IP Observed in NetFlow",
        "prompt": "Identify the spoofed source IP entering the customer aggregation interface.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-203-0-113-55",
            "label": "203.0.113.55"
          },
          {
            "id": "ip-198-51-100-88",
            "label": "198.51.100.88"
          },
          {
            "id": "ip-192-0-2-2",
            "label": "192.0.2.2"
          },
          {
            "id": "ip-192-0-2-1",
            "label": "192.0.2.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "strict_urpf_cmd",
        "label": "IOS-XE Interface Command Enabling Strict uRPF",
        "prompt": "Select the IOS-XE interface command to enforce strict-mode uRPF on the customer aggregation interface.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "cmd-urpf-rx",
            "label": "ip verify unicast source reachable-via rx"
          },
          {
            "id": "cmd-urpf-any",
            "label": "ip verify unicast source reachable-via any"
          },
          {
            "id": "cmd-no-cef",
            "label": "no ip cef"
          },
          {
            "id": "cmd-ip-directed",
            "label": "ip directed-broadcast"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "why_loose_insufficient",
        "label": "Why Loose uRPF (`reachable-via any`) Would Fail Here",
        "prompt": "Why did loose-mode uRPF (`reachable-via any`) fail to drop packets carrying the spoofed source IP?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "route_exists_via_upstream",
            "label": "`203.0.113.0/24` exists in the FIB via Te0/0/0, so loose uRPF passes it even though it arrived on the customer-facing interface"
          },
          {
            "id": "loose_drops_rfc1918",
            "label": "Loose uRPF only drops RFC 1918 prefixes"
          },
          {
            "id": "loose_disables_bgp",
            "label": "Loose uRPF disables BGP prefix-lists"
          },
          {
            "id": "loose_ignores_udp",
            "label": "Loose uRPF only inspects TCP packets and skips UDP/53"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "customer_iface",
        "canonicalAnswer": "if-te0-1-0",
        "optionExplanations": {
          "if-te0-1-0": "NetFlow ingress sampling and `show ip interface Te0/1/0` confirm customer-facing `TenGigabitEthernet0/1/0` received the spoofed UDP/53 packets without uRPF.",
          "if-te0-0-0": "`TenGigabitEthernet0/0/0` is the upstream transit interface where `203.0.113.0/24` actually routes.",
          "if-gi0-0-0": "`Gi0/0/0` is not configured as the customer aggregation link on `rtr-agg-01`.",
          "if-lo0": "`Loopback0` does not receive customer data-plane traffic."
        },
        "missedGuidance": "Check `ingress_interface` in ev-2 and interface config in ev-1."
      },
      {
        "fieldId": "spoofed_src_ip",
        "canonicalAnswer": "ip-203-0-113-55",
        "optionExplanations": {
          "ip-203-0-113-55": "NetFlow on `Te0/1/0` shows forged victim source IP `203.0.113.55` (which routes out `Te0/0/0`, not customer `192.0.2.64/26`) sending UDP/53 requests.",
          "ip-198-51-100-88": "`198.51.100.88` is the external open DNS resolver destination used for amplification, not the spoofed source.",
          "ip-192-0-2-2": "`192.0.2.2` is the legitimate customer BGP peer IP on `Te0/1/0`.",
          "ip-192-0-2-1": "`192.0.2.1` is `rtr-agg-01`’s own interface IP on `Te0/1/0`."
        },
        "missedGuidance": "Check `src_ip` in the NetFlow telemetry (ev-2)."
      },
      {
        "fieldId": "strict_urpf_cmd",
        "canonicalAnswer": "cmd-urpf-rx",
        "optionExplanations": {
          "cmd-urpf-rx": "`reachable-via rx` enforces strict uRPF, verifying that the best FIB return path to the source IP exits the exact ingress interface (`Te0/1/0`).",
          "cmd-urpf-any": "`reachable-via any` is loose uRPF, which accepts `203.0.113.55` because a valid route exists out `Te0/0/0`.",
          "cmd-no-cef": "uRPF requires CEF to function; disabling CEF breaks reverse-path verification.",
          "cmd-ip-directed": "`ip directed-broadcast` enables L2 broadcast amplification rather than source validation."
        },
        "missedGuidance": "Single-homed customer interfaces require `rx` (strict uRPF), not `any` (loose uRPF)."
      },
      {
        "fieldId": "why_loose_insufficient",
        "canonicalAnswer": "route_exists_via_upstream",
        "optionExplanations": {
          "route_exists_via_upstream": "Loose uRPF only checks whether ANY non-Null0 route exists in the FIB; because `203.0.113.0/24` is reachable via `Te0/0/0`, loose uRPF permits the spoofed packet on `Te0/1/0`.",
          "loose_drops_rfc1918": "Loose uRPF checks the FIB for any unroutable/Null0 source, not specifically RFC 1918.",
          "loose_disables_bgp": "uRPF is a data-plane CEF check and never disables BGP control-plane prefix-lists.",
          "loose_ignores_udp": "uRPF inspects IPv4 source headers regardless of whether L4 is TCP or UDP."
        },
        "missedGuidance": "Loose uRPF only checks that *some* route exists in the FIB (true via Te0/0/0), whereas strict uRPF (`rx`) verifies the packet arrived on the exact return interface."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "customer_iface": "if-te0-1-0",
        "spoofed_src_ip": "ip-203-0-113-55",
        "strict_urpf_cmd": "cmd-urpf-rx",
        "why_loose_insufficient": "route_exists_via_upstream"
      },
      "incidentSummary": "Although `CUST-65333` filtered BGP control-plane announcements, customer interface `Te0/1/0` lacked strict uRPF and ingress ACLs, allowing spoofed data-plane packets (`src_ip 203.0.113.55`) to leave AS 65300 for DNS amplification.",
      "rootCause": "BGP prefix-lists govern routing advertisements only; without data-plane anti-spoofing (`ip verify unicast source reachable-via rx` / BCP 38 ACLs), single-homed customers can spoof arbitrary source IPs.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-agg-01 Customer Interface & BGP Config",
          "finding": "ip verify unicast source reachable-via rx is NOT configured",
          "supportsConclusion": "Missing data-plane source validation."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "NetFlow Ingress Sample on Te0/1/0",
          "finding": "ingress_interface: TenGigabitEthernet0/1/0, src_ip: 203.0.113.55, dst_port: 53",
          "supportsConclusion": "Proves spoofed amplification traffic entering customer link."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "show ip cef 203.0.113.55",
          "finding": "203.0.113.0/24 nexthop ... TenGigabitEthernet0/0/0",
          "supportsConclusion": "Shows why strict `rx` drops the spoofed source while loose `any` would pass it."
        }
      ],
      "stepByStepWalkthrough": [
        "Confirm `CUST-65333` blocked bogus BGP routes (ev-5), proving the breach is data-plane spoofing.",
        "Cross-check NetFlow `src_ip 203.0.113.55` on `Te0/1/0` against CEF showing `203.0.113.0/24` points out `Te0/0/0`."
      ],
      "containmentSteps": [
        "Apply `ip verify unicast source reachable-via rx` and an explicit ingress ACL permitting only `192.0.2.64/26` on `Te0/1/0`."
      ],
      "remediationSteps": [
        "Mandate BCP 38 ingress filtering (strict uRPF on single-homed, Feasible-Path / ACLs on multi-homed customers) across all edge aggregation ports."
      ],
      "verificationSteps": [
        "Inspect `show ip interface Te0/1/0` for `unicast RPF` drop counters incrementing and confirm zero non-`192.0.2.64/26` NetFlow sources."
      ],
      "keyTakeaways": [
        "Control-plane BGP filters do NOT filter data-plane source IP addresses.",
        "Always pair BGP customer prefix-lists with BCP 38 strict uRPF or ingress source ACLs."
      ],
      "mitreTechniques": [
        "T1498.002 - Reflection Amplification"
      ],
      "references": [
        {
          "title": "RFC 2827 / BCP 38 - Network Ingress Filtering",
          "identifier": "BCP 38"
        },
        {
          "title": "RFC 3704 / BCP 84 - Ingress Filtering for Multihomed Networks",
          "identifier": "BCP 84"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "bgp-10",
    "incidentId": "INC-ACA-BGP-10",
    "topicSlug": "routing-bgp-security",
    "orderInTopic": 10,
    "title": "Multi-Stage BGP RTBH Community Poisoning, RPKI Bypass, and OSPF Leak",
    "difficulty": "Expert",
    "severity": "Critical",
    "environment": "Enterprise Core & Peering Infrastructure (AS 65000)",
    "estimatedMinutes": 30,
    "tags": [
      "bgp",
      "rtbh",
      "rpki",
      "community-poisoning",
      "ospf-leak"
    ],
    "learningObjectives": [
      "Correlate chained routing attacks spanning BGP RTBH communities, RPKI bypass, and OSPF redistribution",
      "Detect how untrusted external BGP communities trigger unintended internal Null0 blackholing",
      "Design layered ingress scrubbing, ROV enforcement, and core isolation"
    ],
    "briefing": "A catastrophic routing outage simultaneously blackholed our public API VIP across internal core routers AND diverted the affected subnet branch traffic out untrusted partner circuit `Gi0/0/3` (`198.51.100.34`, AS 65410). Investigate all six artifacts to reconstruct every stage of the incident.",
    "objective": "Identify the poisoned RTBH trigger community, the RPKI-invalid hijack accepted on `rtr-edge-01`, the unintended OSPF redistribution vector into Area 10, and all required layered fixes.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-edge-01 BGP & RTBH Trigger Policy",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-edge-01",
        "content": "ip route 192.0.2.254 255.255.255.255 Null0\nip community-list standard RTBH-BLACKHOLE permit 65000:666\n!\nrouter bgp 65000\n bgp bestpath prefix-validate allow-invalid\n neighbor 198.51.100.34 remote-as 65410\n neighbor 198.51.100.34 route-map PARTNER-65410-IN in\n neighbor 10.0.0.2 remote-as 65000\n neighbor 10.0.0.2 next-hop-self\n!\nroute-map PARTNER-65410-IN permit 10\n match community RTBH-BLACKHOLE\n set ip next-hop 192.0.2.254\n set origin igp\n!\nroute-map PARTNER-65410-IN permit 20"
      },
      {
        "id": "ev-2",
        "label": "rtr-core-01 BGP & OSPF Area 10 Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-01",
        "content": "router ospf 10\n router-id 10.0.0.2\n area 10 stub\n redistribute bgp 65000 subnets\n!\nrouter bgp 65000\n neighbor 10.0.0.1 remote-as 65000"
      },
      {
        "id": "ev-3",
        "label": "rtr-edge-01 show ip bgp 203.0.113.10/32",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-edge-01",
        "content": "BGP routing table entry for 203.0.113.10/32\nPaths: (1 available, best #1, table default)\n  65410\n    192.0.2.254 (inaccessible->Null0) from 198.51.100.34 (198.51.100.34)\n      Origin IGP, localpref 100, valid, external, best, RPKI: Invalid\n      Community: 65000:666"
      },
      {
        "id": "ev-4",
        "label": "RPKI Validator ROA Record (10.40.1.50)",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rpki-validator",
        "content": "Prefix             Maxlen  Origin-AS\n203.0.113.0/24     24      65000\n! 203.0.113.10/32 from AS 65410 violates both Origin-AS (65000) and Maxlen (24)"
      },
      {
        "id": "ev-5",
        "label": "rtr-core-01 show ip route 10.60.0.0/16 & OSPF LSA",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-core-01",
        "content": "O E2  10.60.0.0/16 [110/1] via 10.0.0.1 (rtr-edge-01 -> Gi0/0/3 -> 198.51.100.34)\nType-5 AS External LSA: Link ID 10.60.0.0 ADV Router 10.0.0.2"
      },
      {
        "id": "ev-6",
        "label": "SIEM Alert Correlation Feed",
        "category": "SIEM Logs",
        "formatHint": "json",
        "sourceDevice": "siem-core",
        "content": "{\n  \"incident\": \"INC-ACA-BGP-10\",\n  \"events\": [\n    {\n      \"ts\": \"18:01:12Z\",\n      \"device\": \"rtr-edge-01\",\n      \"msg\": \"Received 203.0.113.10/32 with community 65000:666 from 198.51.100.34\"\n    },\n    {\n      \"ts\": \"18:01:13Z\",\n      \"device\": \"rtr-edge-01\",\n      \"msg\": \"RTBH next-hop rewritten to 192.0.2.254 (Null0)\"\n    },\n    {\n      \"ts\": \"18:01:14Z\",\n      \"device\": \"rtr-edge-01\",\n      \"msg\": \"Received 10.60.0.0/16 from 198.51.100.34; propagated via iBGP to rtr-core-01\"\n    },\n    {\n      \"ts\": \"18:01:15Z\",\n      \"device\": \"rtr-core-01\",\n      \"msg\": \"Redistributed 10.60.0.0/16 from BGP 65000 into OSPF 10\"\n    }\n  ]\n}"
      }
    ],
    "topology": {
      "summary": "Peering edge router rtr-edge-01 connected to external AS 65410 and internal iBGP/OSPF core router rtr-core-01.",
      "nodes": [
        {
          "id": "ext-peer",
          "label": "External Peer (AS 65410)",
          "type": "endpoint",
          "role": "peer",
          "zone": "external",
          "ipOrCidr": "198.51.100.34"
        },
        {
          "id": "edge",
          "label": "rtr-edge-01 (AS 65000)",
          "type": "router",
          "role": "router",
          "zone": "edge",
          "ipOrCidr": "10.0.0.1"
        },
        {
          "id": "core",
          "label": "rtr-core-01 (OSPF/BGP)",
          "type": "router",
          "role": "core",
          "zone": "internal",
          "ipOrCidr": "10.0.0.2"
        },
        {
          "id": "rpki",
          "label": "RPKI Cache",
          "type": "server",
          "role": "service",
          "zone": "management",
          "ipOrCidr": "10.40.1.50"
        }
      ],
      "links": [
        {
          "from": "ext-peer",
          "to": "edge",
          "label": "Gi0/0/3 eBGP 198.51.100.34"
        },
        {
          "from": "edge",
          "to": "core",
          "label": "iBGP 10.0.0.1 <-> 10.0.0.2"
        },
        {
          "from": "edge",
          "to": "rpki",
          "label": "RTR TCP/3323"
        }
      ]
    },
    "hints": [
      "Stage 1: Inspect the `/32` prefix and BGP community tag received from `198.51.100.34` in ev-3, and trace how `PARTNER-65410-IN` rewrote its next-hop to `Null0` before checking ownership or RPKI.",
      "Stage 2: Without an inbound prefix-list, `198.51.100.34` also announced `10.60.0.0/16`, which `rtr-edge-01` sent to `rtr-core-01`.",
      "Stage 3: `rtr-core-01` ran `redistribute bgp 65000 subnets` unconditionally, poisoning internal OSPF routers with `10.60.0.0/16`."
    ],
    "investigationFields": [
      {
        "id": "rtbh_community",
        "label": "RTBH Blackhole Community Exploited on Untrusted eBGP Ingress",
        "prompt": "Select the BGP community value attached by AS 65410 that triggered internal Null0 blackholing of the public API VIP.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "comm-65000-666",
            "label": "65000:666"
          },
          {
            "id": "comm-65001-999",
            "label": "65001:999"
          },
          {
            "id": "comm-65410-100",
            "label": "65410:100"
          },
          {
            "id": "comm-65535-65281",
            "label": "65535:65281 (no-export)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "blackholed_vip",
        "label": "Public API VIP Blackholed via RPKI-Invalid RTBH Injection",
        "prompt": "Select the /32 prefix blackholed into 192.0.2.254 (Null0).",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "vip-203-0-113-10-32",
            "label": "203.0.113.10/32"
          },
          {
            "id": "vip-192-0-2-254-32",
            "label": "192.0.2.254/32"
          },
          {
            "id": "vip-10-60-0-0-16",
            "label": "10.60.0.0/16"
          },
          {
            "id": "vip-198-51-100-34-32",
            "label": "198.51.100.34/32"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "diverted_internal_net",
        "label": "Internal Branch Subnet Leaked Into OSPF From AS 65410",
        "prompt": "Select the internal CIDR prefix accepted from 198.51.100.34 and redistributed into OSPF 10.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "pfx-10-60-0-0-16",
            "label": "10.60.0.0/16"
          },
          {
            "id": "pfx-203-0-113-0-24",
            "label": "203.0.113.0/24"
          },
          {
            "id": "pfx-10-0-0-0-30",
            "label": "10.0.0.0/30"
          },
          {
            "id": "pfx-192-0-2-0-24",
            "label": "192.0.2.0/24"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "layered_remediations",
        "label": "Complete Multi-Stage Remediation Controls",
        "prompt": "Select all required fixes across edge BGP, RPKI, RTBH authorization, and core OSPF.",
        "type": "multi_select",
        "weight": 40,
        "required": true,
        "options": [
          {
            "id": "scrub_rtbh_on_external",
            "label": "Scrub `65000:*` communities on external peers and only accept RTBH triggers from authorized internal/verified sources matching owned prefixes"
          },
          {
            "id": "enforce_rpki_rov",
            "label": "Remove `bgp bestpath prefix-validate allow-invalid` and deny `match rpki invalid` on inbound eBGP policies"
          },
          {
            "id": "filter_inbound_prefix",
            "label": "Apply strict inbound `prefix-list` on `198.51.100.34` denying our own `203.0.113.0/24` and RFC 1918 `10.0.0.0/8` prefixes"
          },
          {
            "id": "remove_unfiltered_ospf_redist",
            "label": "Remove unconditional `redistribute bgp 65000 subnets` from OSPF 10 (or filter strictly to tagged internal prefixes)"
          },
          {
            "id": "advertise_null0_to_isp",
            "label": "Redistribute `192.0.2.254/32` into OSPF Area 10"
          }
        ],
        "expectedSelectionCount": 4
      }
    ],
    "gradingRules": [
      {
        "fieldId": "rtbh_community",
        "canonicalAnswer": "comm-65000-666",
        "optionExplanations": {
          "comm-65000-666": "`rtr-edge-01`’s RTBH trigger policy matched `65000:666` sent by external peer AS 65410 and rewrote NEXT_HOP to `192.0.2.254` (`Null0`).",
          "comm-65001-999": "`65001:999` is not configured as the RTBH trigger on `rtr-edge-01`.",
          "comm-65410-100": "`65410:100` did not trigger the Null0 blackhole route-map.",
          "comm-65535-65281": "`no-export` does not rewrite next-hop to the Null0 discard address."
        },
        "missedGuidance": "Review ev-1 and ev-3 to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "blackholed_vip",
        "canonicalAnswer": "vip-203-0-113-10-32",
        "optionExplanations": {
          "vip-203-0-113-10-32": "`show ip bgp 203.0.113.10/32` confirms our public API VIP `203.0.113.10/32` was blackholed via RPKI-Invalid RTBH injection from AS 65410.",
          "vip-192-0-2-254-32": "`192.0.2.254/32` is the Null0 discard next-hop target, not the blackholed API VIP.",
          "vip-10-60-0-0-16": "`10.60.0.0/16` is the internal branch subnet diverted into OSPF, not the blackholed `/32` VIP.",
          "vip-198-51-100-34-32": "`198.51.100.34` is the malicious eBGP peer IP."
        },
        "missedGuidance": "Check ev-3 and ev-6 for the /32 API VIP whose next-hop was rewritten to 192.0.2.254 (Null0)."
      },
      {
        "fieldId": "diverted_internal_net",
        "canonicalAnswer": "pfx-10-60-0-0-16",
        "optionExplanations": {
          "pfx-10-60-0-0-16": "`rtr-core-01`’s `show ip route 10.60.0.0/16` and OSPF LSA prove `10.60.0.0/16` was accepted from `198.51.100.34` and leaked into OSPF Area 10.",
          "pfx-203-0-113-0-24": "`203.0.113.0/24` is our public prefix block where `.10/32` was blackholed, not the internal branch subnet redistributed into OSPF.",
          "pfx-10-0-0-0-30": "`10.0.0.1`/`10.0.0.2` is the core-to-edge transit link, not the diverted branch subnet.",
          "pfx-192-0-2-0-24": "`192.0.2.254` is the RTBH discard next-hop, not an internal branch network."
        },
        "missedGuidance": "Check ev-5 and ev-6 for the internal subnet accepted from 198.51.100.34 and leaked into OSPF 10."
      },
      {
        "fieldId": "layered_remediations",
        "canonicalAnswer": [
          "scrub_rtbh_on_external",
          "enforce_rpki_rov",
          "filter_inbound_prefix",
          "remove_unfiltered_ospf_redist"
        ],
        "optionExplanations": {
          "scrub_rtbh_on_external": "Scrubbing `65000:*` on external eBGP sessions stops untrusted peers from invoking internal Null0 blackholing.",
          "enforce_rpki_rov": "Strict ROV drops RPKI-Invalid `/32` sub-prefix hijacks before best-path selection.",
          "filter_inbound_prefix": "Inbound prefix-lists rejecting our own public block and RFC 1918 space prevent both self-blackholing and internal route injection.",
          "remove_unfiltered_ospf_redist": "Filtering or removing raw BGP-to-OSPF redistribution stops external BGP routes from polluting internal IGP tables.",
          "advertise_null0_to_isp": "Redistributing the RTBH discard IP into OSPF Area 10 spreads Null0 routing risks without fixing the eBGP leak."
        },
        "missedGuidance": "All four layers must be fixed: RTBH community scrubbing, RPKI ROV enforcement, inbound prefix-lists, and stopping raw BGP-to-OSPF redistribution."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "rtbh_community": "comm-65000-666",
        "blackholed_vip": "vip-203-0-113-10-32",
        "diverted_internal_net": "pfx-10-60-0-0-16",
        "layered_remediations": [
          "scrub_rtbh_on_external",
          "enforce_rpki_rov",
          "filter_inbound_prefix",
          "remove_unfiltered_ospf_redist"
        ]
      },
      "incidentSummary": "External AS 65410 chained three missing safeguards: (1) spoofing RTBH community `65000:666` on an RPKI-Invalid `/32` to blackhole API VIP `203.0.113.10/32` into Null0, (2) announcing internal `10.60.0.0/16` past an unfiltered eBGP session, and (3) leveraging raw `redistribute bgp 65000` on `rtr-core-01` to flood the hijacked route into OSPF.",
      "rootCause": "Accepting RTBH blackhole communities from untrusted external peers without prefix ownership/RPKI checks, leaving `allow-invalid` enabled, lacking inbound prefix-lists, and redistributing raw eBGP routes into OSPF.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-edge-01 BGP & RTBH Trigger Policy",
          "finding": "bgp bestpath prefix-validate allow-invalid / match community RTBH-BLACKHOLE / set ip next-hop 192.0.2.254",
          "supportsConclusion": "Lets untrusted peer blackhole arbitrary /32s regardless of RPKI."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "rtr-core-01 BGP & OSPF Area 10 Configuration",
          "finding": "redistribute bgp 65000 subnets (no route-map)",
          "supportsConclusion": "Propagates external BGP hijacks directly into internal OSPF Area 10."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "rtr-edge-01 show ip bgp 203.0.113.10/32",
          "finding": "203.0.113.10/32 ... RPKI: Invalid / Community: 65000:666",
          "supportsConclusion": "Proves RPKI-Invalid RTBH blackhole execution."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "rtr-core-01 show ip route 10.60.0.0/16 & OSPF LSA",
          "finding": "O E2 10.60.0.0/16 [110/1] via 10.0.0.1",
          "supportsConclusion": "Proves internal OSPF contamination from BGP."
        }
      ],
      "stepByStepWalkthrough": [
        "Trace how `PARTNER-65410-IN` triggered `Null0` redirection for `203.0.113.10/32` before verifying prefix ownership or RPKI validity.",
        "Trace how `10.60.0.0/16` entered via sequence 20 (no prefix-list) and propagated via iBGP and `redistribute bgp 65000` into OSPF."
      ],
      "containmentSteps": [
        "Clear `PARTNER-65410-IN` RTBH rule, apply an emergency deny-internal + deny-own-space `prefix-list` on `198.51.100.34`, and halt `redistribute bgp 65000` into OSPF."
      ],
      "remediationSteps": [
        "Enforce RPKI ROV (`deny rpki invalid`), scrub `65000:*` communities on external peers, restrict RTBH solely to authenticated internal/authorized triggers, and replace BGP->OSPF redistribution with IGP summaries/defaults."
      ],
      "verificationSteps": [
        "Verify `203.0.113.10/32` Null0 route is cleared and `show ip route 10.60.0.0/16` resolves cleanly via internal core links."
      ],
      "keyTakeaways": [
        "RTBH blackhole triggers must never be exposed to untrusted eBGP peers without strict prefix-ownership & RPKI validation.",
        "Never redistribute full eBGP tables into internal IGPs."
      ],
      "mitreTechniques": [
        "T1498 - Network Denial of Service",
        "T1557 - Adversary-in-the-Middle",
        "T1599 - Network Boundary Bridging"
      ],
      "references": [
        {
          "title": "RFC 7999 - BLACKHOLE Community Considerations",
          "identifier": "RFC 7999"
        },
        {
          "title": "RFC 7454 - BGP Operations and Security",
          "identifier": "RFC 7454"
        }
      ]
    },
    "contentVersion": "3.0"
  }
];
