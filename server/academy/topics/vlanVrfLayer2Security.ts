import type { AcademyServerChallengeDefinition } from '../types';

export const VLAN_VRF_LAYER2_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    "challengeId": "l2-01",
    "incidentId": "INC-ACA-L2-01",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 1,
    "title": "DTP Trunk Negotiation Enabling Unauthorized VLAN Hopping",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Cisco Catalyst Access Switch (Layer 2 Access Edge)",
    "estimatedMinutes": 10,
    "tags": [
      "dtp",
      "vlan-hopping",
      "802.1q",
      "switchport"
    ],
    "learningObjectives": [
      "Identify Dynamic Trunking Protocol (DTP) misconfigurations on user access ports",
      "Detect unauthorized 802.1Q trunk formation reaching restricted Finance VLANs",
      "Enforce static access-port configuration and disable dynamic trunk negotiation"
    ],
    "briefing": "Finance server 10.20.1.15 (VLAN 20) recorded port scans originating from an IP inside VLAN 20, yet switch MAC tables tie that attacker MAC directly to a User Workstation cubicle jack on a shared network interface (supposedly VLAN 10).",
    "objective": "Examine the access port configuration and DTP interface status to identify how the workstation entered VLAN 20 and provide the IOS-XE commands to lock down the port.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-acc-02 Interface & DTP Config (Gi1/0/8)",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-acc-02",
        "content": "interface GigabitEthernet1/0/8\n description Cubicle Jack 4B (User VLAN 10)\n switchport access vlan 10\n switchport mode dynamic desirable"
      },
      {
        "id": "ev-2",
        "label": "show interfaces Gi1/0/8 switchport & MAC Table",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-acc-02",
        "content": "Name: Gi1/0/8\nAdministrative Mode: dynamic desirable\nOperational Mode: trunk\nOperational Trunking Encapsulation: dot1q\nNegotiation of Trunking: On\nTrunking VLANs Enabled: ALL (1-4094)\nMAC Table: VLAN 20 | 0050.56ab.19cd | DYNAMIC | Gi1/0/8 (Source IP 10.20.1.99)"
      }
    ],
    "topology": null,
    "hints": [
      "Compare `Administrative Mode` vs `Operational Mode` across user access ports in ev-2 to identify which port negotiated a trunk.",
      "Because `switchport mode dynamic desirable` keeps DTP negotiation active, sending a DTP Desired/Auto frame caused the port to form an 802.1Q trunk passing ALL VLANs including VLAN 20.",
      "Force `switchport mode access` and `switchport nonegotiate` on all end-user ports."
    ],
    "investigationFields": [
      {
        "id": "compromised_port",
        "label": "Switch Interface That Formed an Unauthorized Trunk",
        "prompt": "Select the switch interface name that negotiated dot1q trunking.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-gi1-0-8",
            "label": "Gi1/0/8"
          },
          {
            "id": "if-gi1-0-1",
            "label": "Gi1/0/1"
          },
          {
            "id": "if-te1-1-1",
            "label": "Te1/1/1"
          },
          {
            "id": "if-vlan20",
            "label": "Vlan20"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "dtp_mode_flaw",
        "label": "Misconfigured Switchport Administrative Mode",
        "prompt": "Which misconfigured switchport administrative mode allowed the port to negotiate an unauthorized 802.1Q trunk?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "mode-dynamic-desirable",
            "label": "dynamic desirable"
          },
          {
            "id": "mode-static-access",
            "label": "static access"
          },
          {
            "id": "mode-private-isolated",
            "label": "private-vlan host"
          },
          {
            "id": "mode-dot1q-tunnel",
            "label": "dot1q-tunnel"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "fix_access_cmd",
        "label": "IOS-XE Command to Force Static Access Mode",
        "prompt": "Select the IOS-XE interface command to force the affected switch port into static access mode.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-mode-access",
            "label": "switchport mode access"
          },
          {
            "id": "cmd-mode-auto",
            "label": "switchport mode dynamic auto"
          },
          {
            "id": "cmd-mode-trunk",
            "label": "switchport mode trunk"
          },
          {
            "id": "cmd-no-switchport",
            "label": "no switchport"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hardening_steps",
        "label": "Additional L2 Port Hardening Controls",
        "prompt": "Select all required actions to stop DTP VLAN hopping permanently.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "disable_dtp",
            "label": "Add `switchport nonegotiate` on access and legitimate trunk ports"
          },
          {
            "id": "restrict_trunk_vlans",
            "label": "Explicitly prune `switchport trunk allowed vlan` on actual uplink trunks instead of leaving 1-4094"
          },
          {
            "id": "set_dynamic_auto",
            "label": "Change the affected access port to `switchport mode dynamic auto` instead"
          },
          {
            "id": "allow_all_vlans_access",
            "label": "Add `switchport trunk allowed vlan all` to Gi1/0/8"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "compromised_port",
        "canonicalAnswer": "if-gi1-0-8",
        "optionExplanations": {
          "if-gi1-0-8": "`show interfaces Gi1/0/8 switchport` confirms operational mode changed to `trunk` with 802.1Q encapsulation after receiving spoofed DTP frames.",
          "if-gi1-0-1": "`Gi1/0/1` is not the access interface shown negotiating a rogue trunk.",
          "if-te1-1-1": "`Te1/1/1` is not the compromised end-user access jack on `sw-acc-02`.",
          "if-vlan20": "DTP trunk negotiation takes place on physical switchport `Gi1/0/8`, not on an SVI."
        },
        "missedGuidance": "Identify the port shown in ev-1 and ev-2."
      },
      {
        "fieldId": "dtp_mode_flaw",
        "canonicalAnswer": "mode-dynamic-desirable",
        "optionExplanations": {
          "mode-dynamic-desirable": "The interface config shows `switchport mode dynamic desirable`, which actively sends DTP frames and converts to a trunk upon receiving a DTP reply.",
          "mode-static-access": "Static access mode prevents a port from dynamically forming an 802.1Q trunk.",
          "mode-private-isolated": "Private VLAN host mode is not configured on `Gi1/0/8`.",
          "mode-dot1q-tunnel": "QinQ `dot1q-tunnel` was not the misconfigured administrative mode in the config."
        },
        "missedGuidance": "Read Administrative Mode in ev-2 or `switchport mode` in ev-1."
      },
      {
        "fieldId": "fix_access_cmd",
        "canonicalAnswer": "cmd-mode-access",
        "optionExplanations": {
          "cmd-mode-access": "`switchport mode access` locks `Gi1/0/8` permanently into single-VLAN access mode so it cannot negotiate a trunk.",
          "cmd-mode-auto": "`dynamic auto` still passively negotiates a trunk whenever an attacker sends DTP desirable frames.",
          "cmd-mode-trunk": "`switchport mode trunk` permanently converts the user port into a trunk, making the exposure worse.",
          "cmd-no-switchport": "`no switchport` turns the port into a routed Layer 3 interface rather than an access switchport."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "hardening_steps",
        "canonicalAnswer": [
          "disable_dtp",
          "restrict_trunk_vlans"
        ],
        "optionExplanations": {
          "disable_dtp": "Adding `switchport nonegotiate` stops the switch from transmitting or honoring DTP frames altogether.",
          "restrict_trunk_vlans": "Pruning `switchport trunk allowed vlan` on legitimate uplinks limits broadcast and VLAN exposure.",
          "set_dynamic_auto": "`dynamic auto` still accepts attacker-initiated DTP negotiation and remains exploitable.",
          "allow_all_vlans_access": "Allowing all VLANs on a user access port grants unrestricted multi-VLAN access."
        },
        "missedGuidance": "Disable DTP negotiation (`switchport nonegotiate`) and never leave all VLANs permitted on trunks (note `dynamic auto` still negotiates if the endpoint sends Desirable!)."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "compromised_port": "if-gi1-0-8",
        "dtp_mode_flaw": "mode-dynamic-desirable",
        "fix_access_cmd": "cmd-mode-access",
        "hardening_steps": [
          "disable_dtp",
          "restrict_trunk_vlans"
        ]
      },
      "incidentSummary": "User jack Gi1/0/8 remained configured as `switchport mode dynamic desirable` with DTP enabled, letting an endpoint negotiate an 802.1Q trunk carrying all VLANs and access Finance VLAN 20.",
      "rootCause": "Default or misconfigured DTP modes (`dynamic desirable` or `dynamic auto`) allow connected hosts to spoof DTP frames and convert an access jack into an unrestricted trunk port.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "show interfaces Gi1/0/8 switchport",
          "finding": "Operational Mode: trunk (dot1q) passing VLANs 1-4094 with MAC learned in VLAN 20.",
          "supportsConclusion": "Proves DTP trunk negotiation occurred on user port."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect Gi1/0/8 in ev-1 and ev-2 to confirm Operational Mode switched to `trunk`.",
        "Observe MAC `0050.56ab.19cd` appearing directly in VLAN 20.",
        "Lock Gi1/0/8 to `switchport mode access` and `switchport nonegotiate`."
      ],
      "containmentSteps": [
        "Shut or apply `switchport mode access` + `switchport nonegotiate` on Gi1/0/8 immediately."
      ],
      "remediationSteps": [
        "Audit all access ports fleet-wide to enforce `switchport mode access` and `switchport nonegotiate`.",
        "Restrict uplink trunks strictly to required VLAN IDs."
      ],
      "verificationSteps": [
        "Run `show interfaces Gi1/0/8 switchport` and confirm Operational Mode = static access and Negotiation of Trunking = Off."
      ],
      "keyTakeaways": [
        "Both `dynamic desirable` and `dynamic auto` are vulnerable to DTP spoofing.",
        "Disable DTP with `switchport nonegotiate` and explicitly force `switchport mode access`."
      ],
      "mitreTechniques": [
        "T1200 - Hardware Additions",
        "T1557 - Adversary-in-the-Middle"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Switch Benchmark — Disable DTP & Access Mode Enforcement",
          "identifier": "CIS-IOS-DTP"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-02",
    "incidentId": "INC-ACA-L2-02",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 2,
    "title": "Native VLAN Double-Tagging Frame Injection into Finance Segment",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Campus Access-to-Distribution Trunk (802.1Q)",
    "estimatedMinutes": 10,
    "tags": [
      "double-tagging",
      "native-vlan",
      "802.1q",
      "vlan-hopping"
    ],
    "learningObjectives": [
      "Understand how matching access VLAN 1 with trunk Native VLAN 1 permits 802.1Q double-tagging attacks",
      "Trace outer-tag stripping across the first-hop switch trunk",
      "Remediate by moving trunk native VLAN to a dedicated unused VLAN and enabling native VLAN tagging"
    ],
    "briefing": "A finance server in VLAN 20 received one-way crafted UDP control payloads matching no internal VLAN 20 hosts. Edge switch ports on sw-acc-01 enforce `switchport mode access` and `nonegotiate`, yet packets crossed from VLAN 1 into VLAN 20.",
    "objective": "Inspect the access-to-distribution trunk configuration and packet capture to explain why double-tagged frames crossed the trunk and specify the remediation.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-acc-01 Access & Uplink Trunk Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-acc-01",
        "content": "interface GigabitEthernet1/0/5\n description Workstation Port\n switchport access vlan 1\n switchport mode access\n switchport nonegotiate\n!\ninterface TenGigabitEthernet1/1/1\n description Uplink Trunk to Distribution sw-dist-01\n switchport trunk encapsulation dot1q\n switchport mode trunk\n switchport trunk native vlan 1\n switchport trunk allowed vlan 1,10,20\n switchport nonegotiate"
      },
      {
        "id": "ev-2",
        "label": "Packet Capture on Gi1/0/5 vs Te1/1/1 Uplink",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-uplink-01",
        "content": "Ingress Gi1/0/5: Src=10.1.0.55 -> Outer 802.1Q Tag=VLAN 1 | Inner 802.1Q Tag=VLAN 20 | IP Dst=10.20.1.50 UDP/5555\nEgress Te1/1/1: Outer tag VLAN 1 STRIPPED because Native VLAN on Te1/1/1 is VLAN 1!\nIngress sw-dist-01: Switch inspects remaining tag VLAN 20 and forwards frame into Finance VLAN 20 -> 10.20.1.50."
      }
    ],
    "topology": null,
    "hints": [
      "Double-tagging only works when the attacker’s access port shares the EXACT SAME VLAN ID as the trunk’s `native vlan`.",
      "Here Gi1/0/5 sits in `access vlan 1` and uplink Te1/1/1 uses `native vlan 1`, causing sw-acc-01 to strip the outer VLAN 1 tag.",
      "Reassign user ports away from VLAN 1 AND change trunk native VLAN to an unused parking VLAN (e.g., 999) + `vlan dot1q tag native`."
    ],
    "investigationFields": [
      {
        "id": "abused_native_vlan",
        "label": "Shared Native & Access VLAN ID Abused",
        "prompt": "Which VLAN ID shared between Gi1/0/5 and trunk Te1/1/1 allowed outer-tag stripping?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "vlan-1",
            "label": "VLAN 1"
          },
          {
            "id": "vlan-10",
            "label": "VLAN 10"
          },
          {
            "id": "vlan-20",
            "label": "VLAN 20"
          },
          {
            "id": "vlan-999",
            "label": "VLAN 999"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "target_finance_ip",
        "label": "Targeted Host IP in VLAN 20",
        "prompt": "Select the Finance host IP that received the double-tagged UDP frame.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-20-1-50",
            "label": "10.20.1.50"
          },
          {
            "id": "ip-10-1-0-55",
            "label": "10.1.0.55"
          },
          {
            "id": "ip-10-20-1-1",
            "label": "10.20.1.1"
          },
          {
            "id": "ip-10-1-0-1",
            "label": "10.1.0.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "attack_condition",
        "label": "Why Double-Tagging Bypassed `switchport nonegotiate`",
        "prompt": "Select the accurate Layer 2 reason double-tagging succeeded despite `switchport nonegotiate`.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "native_matches_access_vlan",
            "label": "sw-acc-01 stripped the outer 802.1Q tag on Te1/1/1 because the trunk Native VLAN matched the attacker’s access VLAN"
          },
          {
            "id": "dtp_trunk_opened",
            "label": "DTP negotiated a trunk on Gi1/0/5 despite switchport nonegotiate"
          },
          {
            "id": "arp_poisoning",
            "label": "ARP poisoning crossed L2 broadcast domains directly"
          },
          {
            "id": "vrf_leak",
            "label": "A VRF route-target imported VLAN 20 into the default native VLAN"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Required Layer 2 Remediation Controls",
        "prompt": "Select all controls that eliminate 802.1Q double-tagging.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "dedicated_unused_native",
            "label": "Move trunk native VLAN to a dedicated unused VLAN (e.g., 999) not assigned to any access port"
          },
          {
            "id": "move_users_off_vlan1",
            "label": "Migrate workstation access ports off the default native VLAN into dedicated access VLANs (e.g., 10)"
          },
          {
            "id": "tag_native_global",
            "label": "Enable `vlan dot1q tag native` globally across trunks"
          },
          {
            "id": "keep_users_on_vlan1",
            "label": "Keep users on the default native VLAN and remove `switchport nonegotiate`"
          },
          {
            "id": "disable_stp_vlan20",
            "label": "Disable Spanning Tree on VLAN 20 to isolate double-tagged frames"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "abused_native_vlan",
        "canonicalAnswer": "vlan-1",
        "optionExplanations": {
          "vlan-1": "`Gi1/0/5` was assigned to access VLAN 1 while trunk `Te1/1/1` also used VLAN 1 as its untagged Native VLAN, causing `sw-acc-01` to strip the outer VLAN 1 tag.",
          "vlan-10": "VLAN 10 is a recommended dedicated user VLAN, not the abused default native VLAN.",
          "vlan-20": "VLAN 20 is the inner target Finance VLAN exposed after the outer VLAN 1 tag was stripped.",
          "vlan-999": "VLAN 999 is a recommended dedicated unused native VLAN for remediation, not the abused VLAN."
        },
        "missedGuidance": "Check `switchport access vlan` and `switchport trunk native vlan` in ev-1."
      },
      {
        "fieldId": "target_finance_ip",
        "canonicalAnswer": "ip-10-20-1-50",
        "optionExplanations": {
          "ip-10-20-1-50": "The `Te1/1/1` capture shows the single-tagged VLAN 20 UDP/5555 frame arriving at Finance host `10.20.1.50`.",
          "ip-10-1-0-55": "`10.1.0.55` is the attacker host on `Gi1/0/5` sending the double-tagged frame.",
          "ip-10-20-1-1": "`10.20.1.1` was not the destination IP in the double-tagged UDP packet.",
          "ip-10-1-0-1": "`10.1.0.1` is not the targeted Finance server."
        },
        "missedGuidance": "Read IP Dst in ev-2."
      },
      {
        "fieldId": "attack_condition",
        "canonicalAnswer": "native_matches_access_vlan",
        "optionExplanations": {
          "native_matches_access_vlan": "Because `Gi1/0/5` sat in VLAN 1 and `Te1/1/1` sent Native VLAN 1 untagged, the first switch popped the outer VLAN 1 header and forwarded the inner VLAN 20 tag intact.",
          "dtp_trunk_opened": "`Gi1/0/5` remained a static access port with `nonegotiate`; double-tagging does not require DTP trunking.",
          "arp_poisoning": "ARP frames stay within a single broadcast domain unless VLAN hopping or routing bridges them.",
          "vrf_leak": "This attack occurred entirely at Layer 2 802.1Q tagging without VRF route-targets."
        },
        "missedGuidance": "Double-tagging requires the trunk Native VLAN to equal the attacker’s ingress access VLAN."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "dedicated_unused_native",
          "move_users_off_vlan1",
          "tag_native_global"
        ],
        "optionExplanations": {
          "dedicated_unused_native": "Assigning an unused Native VLAN ensures no access port ever shares the trunk native VLAN ID.",
          "move_users_off_vlan1": "Moving end users off VLAN 1 breaks the matching-VLAN precondition required for outer-tag stripping.",
          "tag_native_global": "Enabling `vlan dot1q tag native` forces native VLAN frames to remain tagged across trunks, preventing tag stripping.",
          "keep_users_on_vlan1": "Keeping users on VLAN 1 and removing `nonegotiate` preserves double-tagging and reopens DTP attacks.",
          "disable_stp_vlan20": "Disabling STP risks Layer 2 broadcast storms and does nothing to stop 802.1Q tag stripping."
        },
        "missedGuidance": "Move users off VLAN 1, assign a dedicated unused Native VLAN (not pruned/assigned to users), and enable `vlan dot1q tag native`."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "abused_native_vlan": "vlan-1",
        "target_finance_ip": "ip-10-20-1-50",
        "attack_condition": "native_matches_access_vlan",
        "remediation_actions": [
          "dedicated_unused_native",
          "move_users_off_vlan1",
          "tag_native_global"
        ]
      },
      "incidentSummary": "Because workstation port Gi1/0/5 used VLAN 1 and uplink trunk Te1/1/1 kept `native vlan 1`, a double-tagged frame (`VLAN 1 + VLAN 20`) lost its outer tag on egress and entered Finance VLAN 20.",
      "rootCause": "Leaving end-user access ports in default VLAN 1 while keeping VLAN 1 as the untagged trunk Native VLAN enabled 802.1Q tag-stripping VLAN hopping.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "Switch Config",
          "finding": "Gi1/0/5 access vlan 1 matches Te1/1/1 native vlan 1.",
          "supportsConclusion": "Satisfies the double-tagging precondition."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "Wire Capture",
          "finding": "Outer tag VLAN 1 stripped at Te1/1/1 leaving inner VLAN 20 exposed to sw-dist-01.",
          "supportsConclusion": "Proves double-tagging traversal."
        }
      ],
      "stepByStepWalkthrough": [
        "Observe Gi1/0/5 `switchport nonegotiate` prevented DTP (ev-1), ruling out trunk negotiation.",
        "Trace the double-tagged frame in ev-2 stripping outer VLAN 1 across native vlan 1.",
        "Move user ports off VLAN 1, assign Native VLAN to an unused ID (999) excluded from access ports, and enable `vlan dot1q tag native`."
      ],
      "containmentSteps": [
        "Isolate host 10.1.0.55 on Gi1/0/5 and reassign trunk native VLAN to an unused ID."
      ],
      "remediationSteps": [
        "Enforce `vlan dot1q tag native` across campus trunks and eliminate all user assignments on VLAN 1."
      ],
      "verificationSteps": [
        "Run `show interfaces trunk` to confirm Native VLAN != any active access VLAN and `vlan dot1q tag native` is active."
      ],
      "keyTakeaways": [
        "Never leave user access ports on the same VLAN as any trunk’s Native VLAN.",
        "Enabling `vlan dot1q tag native` stops untagged native stripping altogether."
      ],
      "mitreTechniques": [
        "T1557 - Adversary-in-the-Middle"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — Unused Native VLAN & Tagging",
          "identifier": "CIS-IOS-NATIVE-VLAN"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-03",
    "incidentId": "INC-ACA-L2-03",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 3,
    "title": "Rogue DHCP Server Hijacking Default Gateway Without DHCP Snooping",
    "difficulty": "Easy",
    "severity": "Critical",
    "environment": "Branch Switch Access Segment (VLAN 30)",
    "estimatedMinutes": 10,
    "tags": [
      "dhcp-snooping",
      "rogue-dhcp",
      "mitm",
      "layer2"
    ],
    "learningObjectives": [
      "Recognize rogue DHCP server spoofing indicators in switch logs and client lease tables",
      "Understand DHCP Snooping `ip dhcp snooping trust` placement (uplinks ONLY, never access ports)",
      "Configure DHCP snooping globally and per-VLAN to drop rogue DHCPOFFER frames"
    ],
    "briefing": "Workstations in Sales VLAN 30 (10.30.10.0/24) suddenly report slow web browsing and TLS certificate warnings. Helpdesk noticed client workstations are receiving an unauthorized default gateway instead of the authorized gateway `10.30.10.1`.",
    "objective": "Analyze the switch configuration, client lease details, and DHCP packet capture to pinpoint the rogue DHCP server IP/port and apply safe DHCP Snooping controls.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-sales-01 Running L2 Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-sales-01",
        "content": "! Global `ip dhcp snooping` is NOT enabled\ninterface GigabitEthernet2/0/1\n description Uplink to Core Router & Authorized DHCP Relay\n switchport mode trunk\n!\ninterface GigabitEthernet2/0/14\n description Conference Room Jack\n switchport access vlan 30\n switchport mode access"
      },
      {
        "id": "ev-2",
        "label": "Affected Client Lease Output (`ipconfig /all` on ws-sales-19)",
        "category": "Host Telemetry",
        "formatHint": "text",
        "sourceDevice": "ws-sales-19",
        "content": "IPv4 Address: 10.30.10.112\nSubnet Mask: 255.255.255.0\nDefault Gateway: 10.30.10.250\nDHCP Server: 10.30.10.250 (Authorized Server should be 10.10.4.10 via Gateway 10.30.10.1)"
      },
      {
        "id": "ev-3",
        "label": "VLAN 30 DHCP Frame Trace & MAC Binding",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "sw-sales-01",
        "content": "Frame 22: Client Broadcast -> DHCP Discover (udp 68 -> 67)\nFrame 23: Src MAC aa:bb:cc:11:22:33 (Port Gi2/0/14) | Src IP 10.30.10.250 -> DHCPOFFER Router=10.30.10.250 DNS=10.30.10.250\nFrame 24: Uplink Gi2/0/1 -> Authorized DHCP Relay Offer arrived 18ms later (lost race condition)."
      }
    ],
    "topology": null,
    "hints": [
      "Compare the two DHCPOFFER frames in ev-3 to distinguish the rogue server answering from an access port from the legitimate server arriving over the distribution uplink.",
      "Enabling `ip dhcp snooping` + `ip dhcp snooping vlan 30` marks every port untrusted by default, blocking DHCPOFFER/DHCPACK from access ports.",
      "Critical step: you MUST also add `ip dhcp snooping trust` on uplink `Gi2/0/1`, otherwise legitimate DHCP responses from 10.10.4.10 get dropped too!"
    ],
    "investigationFields": [
      {
        "id": "rogue_dhcp_ip",
        "label": "Rogue DHCP Server IP Address",
        "prompt": "Identify the unauthorized DHCP Server & Default Gateway IP distributed to clients.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-30-10-250",
            "label": "10.30.10.250"
          },
          {
            "id": "ip-10-10-4-10",
            "label": "10.10.4.10"
          },
          {
            "id": "ip-10-30-10-1",
            "label": "10.30.10.1"
          },
          {
            "id": "ip-10-30-10-112",
            "label": "10.30.10.112"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "rogue_port",
        "label": "Access Switch Port Hosting Rogue DHCP Server",
        "prompt": "Which switch port sourced Frame 23 DHCPOFFER?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-gi2-0-14",
            "label": "Gi2/0/14"
          },
          {
            "id": "if-gi2-0-1",
            "label": "Gi2/0/1"
          },
          {
            "id": "if-gi1-0-14",
            "label": "Gi1/0/14"
          },
          {
            "id": "if-vlan30",
            "label": "Vlan30"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "trusted_uplink",
        "label": "Interface Requiring `ip dhcp snooping trust`",
        "prompt": "Which interface MUST receive `ip dhcp snooping trust` so legitimate DHCP works?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-gi2-0-1",
            "label": "Gi2/0/1"
          },
          {
            "id": "if-gi2-0-14",
            "label": "Gi2/0/14"
          },
          {
            "id": "if-all-access",
            "label": "All VLAN 30 access ports"
          },
          {
            "id": "if-none",
            "label": "No interface needs trust"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "snooping_fixes",
        "label": "Required DHCP Snooping Configuration",
        "prompt": "Select all required IOS-XE commands to fix the rogue DHCP server without breaking legitimate leases.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "enable_global_and_vlan",
            "label": "Enable `ip dhcp snooping` and `ip dhcp snooping vlan 30` globally"
          },
          {
            "id": "trust_uplink_only",
            "label": "Configure `ip dhcp snooping trust` ONLY on the legitimate distribution uplink (leaving access ports untrusted)"
          },
          {
            "id": "rate_limit_access",
            "label": "Apply `ip dhcp snooping limit rate` on untrusted access ports and disconnect the rogue server port"
          },
          {
            "id": "trust_all_ports",
            "label": "Configure `ip dhcp snooping trust` on the rogue access port as well"
          },
          {
            "id": "disable_dhcp_relay",
            "label": "Remove ip helper-address on VLAN 30 so no clients can reach 10.10.4.10"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "rogue_dhcp_ip",
        "canonicalAnswer": "ip-10-30-10-250",
        "optionExplanations": {
          "ip-10-30-10-250": "`ipconfig /all` on `ws-sales-19` and Frame 23 show rogue DHCP server `10.30.10.250` advertising itself as the default gateway.",
          "ip-10-10-4-10": "`10.10.4.10` is the legitimate corporate DHCP server reached via the distribution uplink.",
          "ip-10-30-10-1": "`10.30.10.1` is the legitimate VLAN 30 default gateway.",
          "ip-10-30-10-112": "`10.30.10.112` is the affected client workstation `ws-sales-19`, not the rogue server."
        },
        "missedGuidance": "Read the rogue DHCP Server / Default Gateway in ev-2 and ev-3."
      },
      {
        "fieldId": "rogue_port",
        "canonicalAnswer": "if-gi2-0-14",
        "optionExplanations": {
          "if-gi2-0-14": "The VLAN 30 DHCP trace and MAC table correlate the rogue DHCPOFFER sender directly to access port `Gi2/0/14`.",
          "if-gi2-0-1": "`Gi2/0/1` is the legitimate distribution uplink carrying authorized DHCP replies.",
          "if-gi1-0-14": "`Gi1/0/14` does not exist in the `sw-sales-01` config; the rogue port is `Gi2/0/14`.",
          "if-vlan30": "The rogue frame entered on physical access port `Gi2/0/14`, not on an SVI."
        },
        "missedGuidance": "Read the Port in Frame 23 (ev-3)."
      },
      {
        "fieldId": "trusted_uplink",
        "canonicalAnswer": "if-gi2-0-1",
        "optionExplanations": {
          "if-gi2-0-1": "`Gi2/0/1` is the distribution uplink leading to legitimate DHCP server `10.10.4.10`, so it must be marked trusted.",
          "if-gi2-0-14": "Trusting `Gi2/0/14` would explicitly permit the rogue DHCP server `10.30.10.250` to continue spoofing offers.",
          "if-all-access": "Trusting all access ports defeats DHCP snooping completely.",
          "if-none": "Leaving every interface untrusted blocks legitimate DHCPOFFER/ACK packets from `10.10.4.10` too."
        },
        "missedGuidance": "Identify the uplink trunk leading to the authorized DHCP relay in ev-1."
      },
      {
        "fieldId": "snooping_fixes",
        "canonicalAnswer": [
          "enable_global_and_vlan",
          "trust_uplink_only",
          "rate_limit_access"
        ],
        "optionExplanations": {
          "enable_global_and_vlan": "IOS-XE requires both global `ip dhcp snooping` and per-VLAN activation (`ip dhcp snooping vlan 30`) to enforce filtering.",
          "trust_uplink_only": "Marking only `Gi2/0/1` trusted passes authorized leases while dropping DHCPOFFER/ACK from all user ports.",
          "rate_limit_access": "Rate-limiting untrusted ports prevents DHCP starvation floods alongside isolating `Gi2/0/14`.",
          "trust_all_ports": "Trusting the rogue port lets it continue hijacking client gateways.",
          "disable_dhcp_relay": "Removing DHCP relay breaks legitimate corporate leases from `10.10.4.10`."
        },
        "missedGuidance": "Enable snooping globally + VLAN 30, trust ONLY Gi2/0/1, rate-limit untrusted ports, and disconnect the rogue device."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "rogue_dhcp_ip": "ip-10-30-10-250",
        "rogue_port": "if-gi2-0-14",
        "trusted_uplink": "if-gi2-0-1",
        "snooping_fixes": [
          "enable_global_and_vlan",
          "trust_uplink_only",
          "rate_limit_access"
        ]
      },
      "incidentSummary": "Because DHCP Snooping was disabled on sw-sales-01, a rogue host on Gi2/0/14 answered client broadcasts with spoofed gateway/DNS `10.30.10.250`, hijacking Sales VLAN 30 traffic.",
      "rootCause": "Without `ip dhcp snooping` and per-VLAN activation, switches flood DHCPOFFER/DHCPACK packets from any access port, allowing rogue servers to win the lease race.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "Client Lease Output",
          "finding": "ws-sales-19 received gateway and DHCP server 10.30.10.250 instead of 10.30.10.1.",
          "supportsConclusion": "Confirms MITM lease hijack."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "DHCP Frame Trace",
          "finding": "DHCPOFFER from 10.30.10.250 entered on Gi2/0/14 18ms ahead of Gi2/0/1.",
          "supportsConclusion": "Pinpoints exact rogue switch port."
        }
      ],
      "stepByStepWalkthrough": [
        "Spot wrong gateway 10.30.10.250 in ev-2 and trace Frame 23 to Gi2/0/14 in ev-3.",
        "Enable `ip dhcp snooping` + `ip dhcp snooping vlan 30`, mark uplink `Gi2/0/1` trusted, and rate-limit untrusted ports.",
        "Err-disable/disconnect Gi2/0/14 and renew client DHCP leases (`ipconfig /renew`)."
      ],
      "containmentSteps": [
        "Shut down `Gi2/0/14` immediately and enable DHCP snooping on VLAN 30."
      ],
      "remediationSteps": [
        "Deploy `ip dhcp snooping`, `ip dhcp snooping vlan 30`, `ip dhcp snooping trust` on uplinks, and `ip dhcp snooping limit rate 15` on access ports.",
        "Follow up by enabling Dynamic ARP Inspection (DAI) using the resulting snooping binding table."
      ],
      "verificationSteps": [
        "Run `show ip dhcp snooping` and `show ip dhcp snooping binding` to verify active untrusted drops and valid client leases."
      ],
      "keyTakeaways": [
        "DHCP Snooping prevents both rogue DHCP spoofing and provides the trusted IP-to-MAC binding table needed for DAI.",
        "Never mark user access ports as `ip dhcp snooping trust`."
      ],
      "mitreTechniques": [
        "T1557.003 - Adversary-in-the-Middle: DHCP Spoofing"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — DHCP Snooping Configuration",
          "identifier": "CIS-IOS-DHCPSNOOP"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-04",
    "incidentId": "INC-ACA-L2-04",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 4,
    "title": "ARP Poisoning Bypassing Unconfigured Dynamic ARP Inspection (DAI)",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Corporate Engineering Access Switch (VLAN 40)",
    "estimatedMinutes": 15,
    "tags": [
      "dai",
      "arp-spoofing",
      "dhcp-snooping",
      "mitm"
    ],
    "learningObjectives": [
      "Understand why DHCP Snooping alone does NOT prevent ARP cache poisoning without Dynamic ARP Inspection (DAI)",
      "Correlate duplicated gateway MAC entries across ARP caches with switch MAC-address-table bindings",
      "Configure DAI (`ip arp inspection vlan`, uplink `trust`, static ARP ACLs for non-DHCP hosts)"
    ],
    "briefing": "Engineers on VLAN 40 (`10.40.2.0/24`) experience intermittent HTTP/API eavesdropping alerts. DHCP Snooping is already enabled and working properly, yet a workstation ARP cache shows the default gateway IP `10.40.2.1` mapped to a desktop switch port MAC instead of the distribution router.",
    "objective": "Analyze the switch config, DHCP Snooping binding table, workstation ARP cache, and MAC table to pinpoint the spoofing host and explain how to deploy DAI without breaking static-IP printers.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-eng-01 L2 Security Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-eng-01",
        "content": "ip dhcp snooping\nip dhcp snooping vlan 40\ninterface TenGigabitEthernet1/0/1\n description Uplink to Core Router (GW 10.40.2.1 MAC 001c.7f00.0001)\n ip dhcp snooping trust\n!\ninterface GigabitEthernet1/0/9\n description Static IP Network Printer (10.40.2.250 - no DHCP!)\n switchport access vlan 40\n!\ninterface GigabitEthernet1/0/18\n description Engineering Workstation Port\n switchport access vlan 40"
      },
      {
        "id": "ev-2",
        "label": "show ip dhcp snooping binding (VLAN 40)",
        "category": "Device Telemetry",
        "formatHint": "table",
        "sourceDevice": "sw-eng-01",
        "content": "MacAddress        | IpAddress   | Lease(sec) | Type          | VLAN | Interface\n0050.5688.11aa    | 10.40.2.44  | 81200      | dhcp-snooping | 40   | Gi1/0/12\n0050.5688.99ff    | 10.40.2.88  | 79410      | dhcp-snooping | 40   | Gi1/0/18"
      },
      {
        "id": "ev-3",
        "label": "Workstation ws-eng-44 (`10.40.2.44`) ARP Table (`arp -a`)",
        "category": "Host Telemetry",
        "formatHint": "table",
        "sourceDevice": "ws-eng-44",
        "content": "Internet Address | Physical Address  | Type    | Notes\n10.40.2.1        | 00-50-56-88-99-ff | dynamic | Spoofed! True router MAC is 00-1c-7f-00-00-01\n10.40.2.250      | 00-1b-78-aa-22-10 | dynamic | Network Printer (static IP)"
      },
      {
        "id": "ev-4",
        "label": "gratuitous ARP Frame Observed on Gi1/0/18",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "sw-eng-01",
        "content": "Frame 91: Src MAC=0050.5688.99ff -> Broadcast ff:ff:ff:ff:ff:ff | ARP Reply: \"10.40.2.1 is at 00:50:56:88:99:ff\""
      }
    ],
    "topology": {
      "summary": "Access switch sw-fin-02 connects VLAN 40 workstations to default gateway rtr-gw-01.",
      "nodes": [
        {
          "id": "ws1",
          "label": "ws-eng-44",
          "type": "endpoint",
          "ipOrCidr": "10.40.2.44",
          "zone": "VLAN 40",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "spoof",
          "label": "Workstation 10.40.2.88",
          "type": "endpoint",
          "ipOrCidr": "10.40.2.88",
          "zone": "VLAN 40",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "sw",
          "label": "sw-eng-01",
          "type": "switch",
          "ipOrCidr": "10.40.2.2",
          "zone": "Access L2",
          "evidenceIds": [
            "ev-1",
            "ev-2"
          ]
        },
        {
          "id": "gw",
          "label": "Core Router GW",
          "type": "router",
          "ipOrCidr": "10.40.2.1",
          "zone": "Core",
          "evidenceIds": [
            "ev-1",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "ws1",
          "to": "sw",
          "label": "Gi1/0/12",
          "protocol": "ARP/Ethernet"
        },
        {
          "from": "spoof",
          "to": "sw",
          "label": "Gi1/0/18 Access Port",
          "protocol": "ARP Reply"
        },
        {
          "from": "sw",
          "to": "gw",
          "label": "Te1/0/1 Uplink",
          "protocol": "VLAN 40 Trunk"
        }
      ]
    },
    "hints": [
      "Cross-reference the MAC address claiming default gateway `10.40.2.1` in ev-3 against the DHCP snooping binding table in ev-2 to trace the spoofing workstation and port.",
      "Enabling `ip arp inspection vlan 40` validates ARP packets against the DHCP Snooping binding table and drops any spoofed `10.40.2.1` claim from untrusted ports.",
      "Careful with static printer `10.40.2.250` on `Gi1/0/9`: since it has NO DHCP snooping entry, enabling DAI without a static `arp access-list` (or `ip arp inspection filter`) would break printing!"
    ],
    "investigationFields": [
      {
        "id": "spoofing_host_ip",
        "label": "Workstation IP Performing ARP Poisoning",
        "prompt": "Correlate the MAC address claiming 10.40.2.1 with DHCP snooping bindings to identify the spoofing host IP.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-40-2-88",
            "label": "10.40.2.88"
          },
          {
            "id": "ip-10-40-2-44",
            "label": "10.40.2.44"
          },
          {
            "id": "ip-10-40-2-250",
            "label": "10.40.2.250"
          },
          {
            "id": "ip-10-40-2-1",
            "label": "10.40.2.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "spoofing_port",
        "label": "Switch Interface Sourcing Spoofed ARP",
        "prompt": "Which switch port owns MAC `0050.5688.99ff`?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "if-gi1-0-18",
            "label": "Gi1/0/18"
          },
          {
            "id": "if-gi1-0-9",
            "label": "Gi1/0/9"
          },
          {
            "id": "if-gi1-0-12",
            "label": "Gi1/0/12"
          },
          {
            "id": "if-te1-0-1",
            "label": "TenGigabitEthernet1/0/1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "dai_enable_cmd",
        "label": "IOS-XE Command to Enable DAI on VLAN 40",
        "prompt": "Select the global config command to enable Dynamic ARP Inspection on VLAN 40.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-dai-vlan40",
            "label": "ip arp inspection vlan 40"
          },
          {
            "id": "cmd-dhcp-vlan40",
            "label": "ip dhcp snooping vlan 40"
          },
          {
            "id": "cmd-arp-trust",
            "label": "ip arp inspection trust"
          },
          {
            "id": "cmd-no-proxy-arp",
            "label": "no ip proxy-arp"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "safe_rollout_steps",
        "label": "Safe DAI Rollout Checklist",
        "prompt": "Select all steps needed so DAI blocks ARP spoofing WITHOUT breaking the router uplink or static printer 10.40.2.250.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "trust_uplink_dai",
            "label": "Configure `ip arp inspection trust` on uplink TenGigabitEthernet1/0/1"
          },
          {
            "id": "static_arp_acl_printer",
            "label": "Create a static `arp access-list` for printer 10.40.2.250 (`001b.78aa.2210`) and bind via `ip arp inspection filter ... vlan 40`"
          },
          {
            "id": "enable_dai_validation",
            "label": "Enable `ip arp inspection validate src-mac dst-mac ip` and rate-limit untrusted ports"
          },
          {
            "id": "trust_all_access_dai",
            "label": "Configure `ip arp inspection trust` on the spoofing access port too"
          },
          {
            "id": "disable_dhcp_snooping",
            "label": "Disable DHCP snooping on VLAN 40 before enabling DAI"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "spoofing_host_ip",
        "canonicalAnswer": "ip-10-40-2-88",
        "optionExplanations": {
          "ip-10-40-2-88": "The DHCP snooping binding table maps MAC `0050.5688.99ff` (which sent gratuitous ARP claiming `10.40.2.1`) to workstation `10.40.2.88`.",
          "ip-10-40-2-44": "`10.40.2.44` (`ws-eng-44`) is the victim workstation whose ARP cache was poisoned.",
          "ip-10-40-2-250": "`10.40.2.250` is the static network printer (`001b.78aa.2210`), not the ARP spoofer.",
          "ip-10-40-2-1": "`10.40.2.1` is the legitimate VLAN 40 gateway IP being impersonated."
        },
        "missedGuidance": "Match MAC `0050.5688.99ff` in ev-3 to ev-2."
      },
      {
        "fieldId": "spoofing_port",
        "canonicalAnswer": "if-gi1-0-18",
        "optionExplanations": {
          "if-gi1-0-18": "Both the DHCP snooping binding table and the gratuitous ARP capture show MAC `0050.5688.99ff` attached to `Gi1/0/18`.",
          "if-gi1-0-9": "`Gi1/0/9` is the port for static printer `10.40.2.250`.",
          "if-gi1-0-12": "`Gi1/0/12` is the victim workstation `ws-eng-44` (`10.40.2.44`).",
          "if-te1-0-1": "`TenGigabitEthernet1/0/1` is the trusted router uplink carrying the real gateway."
        },
        "missedGuidance": "Read the Interface column for 10.40.2.88 in ev-2."
      },
      {
        "fieldId": "dai_enable_cmd",
        "canonicalAnswer": "cmd-dai-vlan40",
        "optionExplanations": {
          "cmd-dai-vlan40": "`ip arp inspection vlan 40` activates DAI validation of ARP frames against the DHCP snooping binding table on VLAN 40.",
          "cmd-dhcp-vlan40": "DHCP snooping is already enabled on VLAN 40; it builds bindings passively but does not inspect ARP frames until DAI is enabled.",
          "cmd-arp-trust": "`ip arp inspection trust` is an interface sub-command to exempt trusted uplinks, not the global command that enables DAI.",
          "cmd-no-proxy-arp": "`no ip proxy-arp` is an L3 interface setting and does not stop L2 gratuitous ARP spoofing between hosts."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "safe_rollout_steps",
        "canonicalAnswer": [
          "trust_uplink_dai",
          "static_arp_acl_printer",
          "enable_dai_validation"
        ],
        "optionExplanations": {
          "trust_uplink_dai": "Marking `TenGigabitEthernet1/0/1` trusted allows legitimate gateway ARP traffic from the router.",
          "static_arp_acl_printer": "Because static host `10.40.2.250` has no DHCP snooping binding, a static ARP ACL filter prevents DAI from dropping the printer.",
          "enable_dai_validation": "Adding `validate src-mac dst-mac ip` and ARP rate limits catches header mismatches and ARP floods.",
          "trust_all_access_dai": "Trusting `Gi1/0/18` allows the attacker to continue spoofing ARP frames unchecked.",
          "disable_dhcp_snooping": "DAI depends directly on the DHCP snooping binding database; disabling snooping breaks dynamic host ARP validation."
        },
        "missedGuidance": "Trust uplink Te1/0/1, add a static ARP ACL for non-DHCP printer 10.40.2.250, and enable additional ARP validations."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "spoofing_host_ip": "ip-10-40-2-88",
        "spoofing_port": "if-gi1-0-18",
        "dai_enable_cmd": "cmd-dai-vlan40",
        "safe_rollout_steps": [
          "trust_uplink_dai",
          "static_arp_acl_printer",
          "enable_dai_validation"
        ]
      },
      "incidentSummary": "Host 10.40.2.88 on Gi1/0/18 poisoned VLAN 40 ARP caches by claiming gateway IP 10.40.2.1 because Dynamic ARP Inspection was never enabled alongside DHCP Snooping.",
      "rootCause": "DHCP Snooping builds the IP-to-MAC database passively, but without `ip arp inspection vlan 40`, the switch never validates ARP frames against that table.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "DHCP Snooping Bindings",
          "finding": "MAC 0050.5688.99ff actually belongs to 10.40.2.88 on Gi1/0/18.",
          "supportsConclusion": "Directly contradicts the ARP claim for 10.40.2.1."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Workstation ARP Cache",
          "finding": "ws-eng-44 resolves gateway 10.40.2.1 to 00-50-56-88-99-ff.",
          "supportsConclusion": "Confirms active Layer 2 MITM."
        }
      ],
      "stepByStepWalkthrough": [
        "Compare ws-eng-44 gateway MAC (ev-3) against DHCP bindings (ev-2) to implicate 10.40.2.88 on Gi1/0/18.",
        "Note static printer 10.40.2.250 on Gi1/0/9 (ev-1) has no DHCP lease.",
        "Trust Te1/0/1 for DAI, add static ARP filter for 10.40.2.250, enable `ip arp inspection vlan 40`, and isolate 10.40.2.88."
      ],
      "containmentSteps": [
        "Shut down `Gi1/0/18` and clear workstation ARP caches (`arp -d *`)."
      ],
      "remediationSteps": [
        "Configure `ip arp inspection trust` on `Te1/0/1`, `arp access-list STATIC_V40` + `ip arp inspection filter STATIC_V40 vlan 40` for printer 10.40.2.250, and `ip arp inspection vlan 40`."
      ],
      "verificationSteps": [
        "Run `show ip arp inspection statistics vlan 40` and verify valid traffic works while forged ARP packets increment `Invalid` drops."
      ],
      "keyTakeaways": [
        "DHCP Snooping without DAI does not block ARP spoofing.",
        "Always inventory static-IP devices and create `arp access-list` filters before enabling DAI."
      ],
      "mitreTechniques": [
        "T1557.002 - Adversary-in-the-Middle: ARP Cache Poisoning"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — Dynamic ARP Inspection",
          "identifier": "CIS-IOS-DAI"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-05",
    "incidentId": "INC-ACA-L2-05",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 5,
    "title": "Spanning-Tree Root Bridge Hijack via PortFast Access Port",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Campus Access & Core STP Topology",
    "estimatedMinutes": 15,
    "tags": [
      "stp-hijack",
      "bpdu-guard",
      "root-guard",
      "layer2-dos"
    ],
    "learningObjectives": [
      "Spot STP root-bridge hijacking indicators (Root ID Priority 0 on an access port, Topology Change bursts)",
      "Understand why `spanning-tree portfast` access ports require `bpduguard` (and uplinks toward access switches require `rootguard`)",
      "Remediate STP instability without disrupting core-to-distribution root redundancy"
    ],
    "briefing": "Campus VLAN 15 experienced repeated 30-second blackouts and high MAC table churn at 11:15 UTC. Core switch `sw-core-01` reports it is no longer the STP Root Bridge for VLAN 15—the new Root Bridge MAC resides out an access switch user port.",
    "objective": "Correlate the switch STP summary, port configuration, syslog TCN alerts, and BPDU capture to identify the hijacking port and deploy BPDU Guard + Root Guard.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-acc-03 Interface Config (Gi1/0/19)",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-acc-03",
        "content": "interface GigabitEthernet1/0/19\n description Lab Bench Jack\n switchport access vlan 15\n switchport mode access\n spanning-tree portfast"
      },
      {
        "id": "ev-2",
        "label": "sw-acc-03 `show spanning-tree vlan 15`",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-acc-03",
        "content": "VLAN0015 — Spanning tree enabled protocol rstp\n  Root ID    Priority    15 (Priority 0 + sys-id-ext 15)\n             Address     02aa.bbcc.1501\n             Port        21 (GigabitEthernet1/0/19)\n  Bridge ID  Priority    32783 (32768 + 15)\n             Address     001e.bd11.2200\nExpected Root Bridge: sw-core-01 (Priority 4111, MAC 001c.7f00.0010 on uplink Te1/1/1)"
      },
      {
        "id": "ev-3",
        "label": "sw-core-01 & sw-acc-03 STP Syslog",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-core-01",
        "timezone": "UTC",
        "content": "2026-12-10T11:15:02Z sw-core-01 %SPANTREE-5-TOPOTRAP: Topology Change generated on VLAN 15; Root Bridge changed to 02aa.bbcc.1501\n2026-12-10T11:15:03Z sw-acc-03 %MAC-INFO: Host on Gi1/0/19 associated with IP 10.15.4.66"
      },
      {
        "id": "ev-4",
        "label": "BPDU Frame Capture on Gi1/0/19",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-acc-03",
        "content": "Frame 55: Src MAC 02aa.bbcc.1501 -> Dst 01:80:c2:00:00:00 (STP) | Root Bridge Priority=0 | Root MAC=02aa.bbcc.1501 | MaxAge=6"
      }
    ],
    "topology": {
      "summary": "Access switch sw-acc-15 links VLAN 15 endpoints to core distribution switch sw-core-01.",
      "nodes": [
        {
          "id": "host",
          "label": "Lab Endpoint 10.15.4.66",
          "type": "endpoint",
          "ipOrCidr": "10.15.4.66",
          "zone": "VLAN 15",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "acc",
          "label": "sw-acc-03",
          "type": "switch",
          "ipOrCidr": "10.15.0.3",
          "zone": "Access",
          "evidenceIds": [
            "ev-1",
            "ev-2"
          ]
        },
        {
          "id": "core",
          "label": "sw-core-01",
          "type": "switch",
          "ipOrCidr": "10.15.0.1",
          "zone": "Core (Intended Root)",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "host",
          "to": "acc",
          "label": "Gi1/0/19 (Priority 0 BPDU)",
          "protocol": "RSTP/BPDU"
        },
        {
          "from": "acc",
          "to": "core",
          "label": "Te1/1/1 Uplink",
          "protocol": "802.1Q/RSTP"
        }
      ]
    },
    "hints": [
      "Inspect `show spanning-tree vlan 15` in ev-2 to see which access port became the Root Port advertising Root Priority `0` instead of core switch `sw-core-01`.",
      "Look at `Gi1/0/19` in ev-1: `spanning-tree portfast` skips listening/learning states for fast boot, yet `bpduguard` is missing.",
      "Enable `spanning-tree portfast bpduguard default` globally (or `spanning-tree bpduguard enable` on access ports) AND put `spanning-tree guard root` on distribution/core downlinks toward access switches."
    ],
    "investigationFields": [
      {
        "id": "hijack_port",
        "label": "Access Port Becoming Root Port",
        "prompt": "Which switch interface on sw-acc-03 became the Root Port toward the rogue bridge?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-gi1-0-19",
            "label": "Gi1/0/19"
          },
          {
            "id": "if-te1-1-1",
            "label": "Te1/1/1"
          },
          {
            "id": "if-gi1-0-1",
            "label": "Gi1/0/1"
          },
          {
            "id": "if-vlan15",
            "label": "VLAN0015"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "rogue_host_ip",
        "label": "Endpoint IP Linked to Hijacking Port",
        "prompt": "Identify the IP address of the endpoint attached to the rogue BPDU port.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-10-15-4-66",
            "label": "10.15.4.66"
          },
          {
            "id": "ip-10-15-4-1",
            "label": "10.15.4.1"
          },
          {
            "id": "ip-10-15-0-1",
            "label": "10.15.0.1"
          },
          {
            "id": "ip-10-25-8-71",
            "label": "10.25.8.71"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "bpduguard_cmd",
        "label": "IOS-XE PortFast BPDU Guard Global Command",
        "prompt": "Select the global IOS-XE command enabling BPDU Guard automatically on all PortFast ports.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-bpduguard-default",
            "label": "spanning-tree portfast bpduguard default"
          },
          {
            "id": "cmd-bpdufilter-default",
            "label": "spanning-tree portfast bpdufilter default"
          },
          {
            "id": "cmd-portfast-default",
            "label": "spanning-tree portfast default"
          },
          {
            "id": "cmd-no-stp-vlan15",
            "label": "no spanning-tree vlan 15"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "stp_hardening",
        "label": "Complete STP Control-Plane Hardening",
        "prompt": "Select all required STP protections.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "enable_bpdu_guard",
            "label": "Enable BPDU Guard so PortFast ports err-disable on any BPDU"
          },
          {
            "id": "enable_root_guard",
            "label": "Configure `spanning-tree guard root` on core/distribution downlinks facing access switches"
          },
          {
            "id": "set_core_priority_zero",
            "label": "Leave BPDU Guard disabled and merely match Priority 4096 on sw-core-01"
          },
          {
            "id": "disable_rstp",
            "label": "Run `no spanning-tree vlan 15` across the entire network"
          }
        ],
        "expectedSelectionCount": 2
      }
    ],
    "gradingRules": [
      {
        "fieldId": "hijack_port",
        "canonicalAnswer": "if-gi1-0-19",
        "optionExplanations": {
          "if-gi1-0-19": "`show spanning-tree vlan 15` and the BPDU capture confirm access port `Gi1/0/19` received superior Priority-0 BPDUs and took over the Root Port role.",
          "if-te1-1-1": "`Te1/1/1` is the legitimate uplink toward `sw-core-01` that lost the Root Port role.",
          "if-gi1-0-1": "`Gi1/0/1` is not the access port receiving the rogue BPDUs.",
          "if-vlan15": "`VLAN0015` is the STP instance identifier, not the physical Root Port interface."
        },
        "missedGuidance": "Read the Root ID Port in ev-2."
      },
      {
        "fieldId": "rogue_host_ip",
        "canonicalAnswer": "ip-10-15-4-66",
        "optionExplanations": {
          "ip-10-15-4-66": "The STP logs and port correlation identify `10.15.4.66` as the host connected to `Gi1/0/19` injecting superior BPDUs.",
          "ip-10-15-4-1": "`10.15.4.1` is not the endpoint sourcing rogue BPDUs on `Gi1/0/19`.",
          "ip-10-15-0-1": "`10.15.0.1` does not appear as the attached endpoint on `Gi1/0/19`.",
          "ip-10-25-8-71": "`10.25.8.71` does not appear in `sw-acc-03` evidence."
        },
        "missedGuidance": "Read the IP associated with Gi1/0/19 in ev-3."
      },
      {
        "fieldId": "bpduguard_cmd",
        "canonicalAnswer": "cmd-bpduguard-default",
        "optionExplanations": {
          "cmd-bpduguard-default": "`spanning-tree portfast bpduguard default` puts any PortFast access port immediately into `err-disable` state if any BPDU arrives.",
          "cmd-bpdufilter-default": "Global `bpdufilter` merely reverts a PortFast port to normal STP upon receiving a BPDU and does NOT block a rogue root hijack.",
          "cmd-portfast-default": "`spanning-tree portfast default` enables PortFast without BPDU Guard, widening the exposure.",
          "cmd-no-stp-vlan15": "Disabling STP risks catastrophic switching loops without securing access ports."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "stp_hardening",
        "canonicalAnswer": [
          "enable_bpdu_guard",
          "enable_root_guard"
        ],
        "optionExplanations": {
          "enable_bpdu_guard": "BPDU Guard stops rogue endpoints on access ports from participating in Spanning Tree at the edge.",
          "enable_root_guard": "Root Guard on distribution/core downlinks acts as defense-in-depth, placing downlinks into `root-inconsistent` state if superior BPDUs arrive.",
          "set_core_priority_zero": "Priority 4096 still loses to an attacker forging Priority 0 (or Priority 0 with a lower MAC address).",
          "disable_rstp": "Disabling STP removes loop prevention across the campus network."
        },
        "missedGuidance": "Deploy BPDU Guard on access/PortFast ports and Root Guard on distribution downlinks; never disable STP."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "hijack_port": "if-gi1-0-19",
        "rogue_host_ip": "ip-10-15-4-66",
        "bpduguard_cmd": "cmd-bpduguard-default",
        "stp_hardening": [
          "enable_bpdu_guard",
          "enable_root_guard"
        ]
      },
      "incidentSummary": "Endpoint 10.15.4.66 on PortFast port Gi1/0/19 injected Priority-0 BPDUs, hijacking the STP Root Bridge role for VLAN 15 and causing topology reconvergence loops.",
      "rootCause": "Enabling `spanning-tree portfast` without `bpduguard` allowed an access port to accept superior BPDUs, and core downlinks lacked `spanning-tree guard root` as defense-in-depth.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "STP Table",
          "finding": "Root ID Priority 15 (0+15) points to Port Gi1/0/19 instead of sw-core-01.",
          "supportsConclusion": "Proves STP Root Bridge takeover."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "BPDU Capture",
          "finding": "Frame carrying Priority=0 arrived from endpoint MAC on Gi1/0/19.",
          "supportsConclusion": "Confirms injected superior BPDU."
        }
      ],
      "stepByStepWalkthrough": [
        "Observe Root Bridge MAC 02aa.bbcc.1501 on Gi1/0/19 in ev-2 and Priority-0 BPDU in ev-4.",
        "Enable `spanning-tree portfast bpduguard default` globally (ev-1) and `spanning-tree guard root` on core downlinks.",
        "Recover Gi1/0/19 once unauthorized tool is disconnected."
      ],
      "containmentSteps": [
        "Shut down `Gi1/0/19` and apply BPDU Guard immediately so VLAN 15 converges back to `sw-core-01`."
      ],
      "remediationSteps": [
        "Configure `spanning-tree portfast bpduguard default` on all access switches and `spanning-tree guard root` on distribution/core downlinks."
      ],
      "verificationSteps": [
        "Verify `show spanning-tree vlan 15` shows `This bridge is the root` on `sw-core-01` and `Bpdu Guard: Enabled` on access ports."
      ],
      "keyTakeaways": [
        "PortFast without BPDU Guard lets any wall jack destabilize Layer 2 forwarding.",
        "Combine BPDU Guard (access edge) with Root Guard (distribution downlinks)."
      ],
      "mitreTechniques": [
        "T1557 - Adversary-in-the-Middle",
        "T1498 - Network Denial of Service"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — BPDU Guard & Root Guard",
          "identifier": "CIS-IOS-STP"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-06",
    "incidentId": "INC-ACA-L2-06",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 6,
    "title": "CAM Table Exhaustion Forcing Switch Fail-Open Unicast Flooding",
    "difficulty": "Medium",
    "severity": "Medium",
    "environment": "Branch IDF Access Switch (Port Security Gap)",
    "estimatedMinutes": 15,
    "tags": [
      "cam-flooding",
      "port-security",
      "unicast-flood",
      "layer2"
    ],
    "learningObjectives": [
      "Recognize CAM / MAC-address-table exhaustion attacks (`macof`) in switch telemetry",
      "Explain why full CAM tables force unknown-unicast flooding across every port in the VLAN",
      "Configure Port Security safely"
    ],
    "briefing": "Packet-capture sensors on VLAN 25 (10.25.8.0/24) detected workstations unexpectedly receiving unicast frames destined for other hosts, alongside sluggish switch forwarding. MAC table utilization spiked from ~40 entries to 100% capacity in 3 seconds.",
    "objective": "Correlate the switch port-security config, MAC address table counts, and interface packet rate telemetry to identify the flooding port and apply Port Security.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-idf-05 Access Port Config (Gi1/0/11)",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-idf-05",
        "content": "interface GigabitEthernet1/0/11\n description Open Desk Port\n switchport access vlan 25\n switchport mode access\n switchport nonegotiate"
      },
      {
        "id": "ev-2",
        "label": "show mac address-table count (VLAN 25)",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-idf-05",
        "content": "Mac Entries for Vlan 25: 8190 dynamic addresses (8148 learned on Gi1/0/11)\nTotal Mac Address Space Available: 0 (CAM Table FULL 8192/8192)\nKnown Host on Gi1/0/11 prior to burst: 10.25.8.71 (000c.2944.1122)"
      },
      {
        "id": "ev-3",
        "label": "sw-idf-05 Traffic Behavior Audit",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-idf-05",
        "timezone": "UTC",
        "content": "2026-12-10T18:40:12Z sw-idf-05 %SW_MATM-4-MACFLAP_NOTIF / CAM_FULL: Mac table capacity reached; new destinations cannot be learned and are flooded as unknown unicast across VLAN 25"
      },
      {
        "id": "ev-4",
        "label": "Wire Sample on Neighbor Workstation Gi1/0/4",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "ws-fin-04",
        "content": "Observed on Gi1/0/4 (10.25.8.14): Received unicast TCP traffic 10.25.8.5 -> 10.25.8.1 (unsolicited unknown-unicast flood)"
      },
      {
        "id": "ev-5",
        "label": "Port Security Baseline Standard",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "netops-std",
        "content": "Standard workstation jack allowance: max 2 MACs (PC + VoIP phone) with `violation restrict` or `shutdown`."
      }
    ],
    "topology": {
      "summary": "IDF access switch sw-idf-05 serves multiple user ports on the same access VLAN.",
      "nodes": [
        {
          "id": "flooder",
          "label": "Host 10.25.8.71",
          "type": "endpoint",
          "ipOrCidr": "10.25.8.71",
          "zone": "VLAN 25",
          "evidenceIds": [
            "ev-2"
          ]
        },
        {
          "id": "sw",
          "label": "sw-idf-05",
          "type": "switch",
          "ipOrCidr": "10.25.0.5",
          "zone": "IDF Access",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "victim",
          "label": "Neighbor Host 10.25.8.14",
          "type": "endpoint",
          "ipOrCidr": "10.25.8.14",
          "zone": "VLAN 25",
          "evidenceIds": [
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "flooder",
          "to": "sw",
          "label": "Gi1/0/11 (8,148 Source MACs)",
          "protocol": "Ethernet"
        },
        {
          "from": "sw",
          "to": "victim",
          "label": "Gi1/0/4 Access Port",
          "protocol": "Ethernet"
        }
      ]
    },
    "hints": [
      "Inspect the MAC address-table summary in ev-2 to find which single access port exhausted over 99% of the switch CAM table.",
      "When a switch MAC table hits 0 free entries, valid hosts aged out cannot be re-learned—turning the switch into a hub for unknown-unicast traffic.",
      "Enable `switchport port-security`, `switchport port-security maximum 2`, and `switchport port-security violation restrict` (or `shutdown`)."
    ],
    "investigationFields": [
      {
        "id": "flooding_port",
        "label": "Access Port Sourcing MAC Table Exhaustion",
        "prompt": "Which port learned 8,148 dynamic MAC addresses?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-gi1-0-11",
            "label": "Gi1/0/11"
          },
          {
            "id": "if-gi1-0-4",
            "label": "Gi1/0/4"
          },
          {
            "id": "if-gi1-0-1",
            "label": "Gi1/0/1"
          },
          {
            "id": "if-vlan25",
            "label": "Vlan25"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "source_ip",
        "label": "Endpoint Linked to Flooding Port",
        "prompt": "Identify the host IP attached to the switch port causing the MAC-table flood.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-10-25-8-71",
            "label": "10.25.8.71"
          },
          {
            "id": "ip-10-25-8-14",
            "label": "10.25.8.14"
          },
          {
            "id": "ip-10-25-8-5",
            "label": "10.25.8.5"
          },
          {
            "id": "ip-10-25-8-1",
            "label": "10.25.8.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "portsec_enable_cmd",
        "label": "IOS-XE Port Security Enable Command",
        "prompt": "Select the IOS-XE interface command to enable Port Security on the affected access port.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-port-security",
            "label": "switchport port-security"
          },
          {
            "id": "cmd-portfast",
            "label": "spanning-tree portfast"
          },
          {
            "id": "cmd-nonegotiate",
            "label": "switchport nonegotiate"
          },
          {
            "id": "cmd-storm-bcast",
            "label": "storm-control broadcast level 90"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "portsec_policy",
        "label": "Complete Port Security Remediation",
        "prompt": "Select all configuration settings required per the Port Security Baseline Standard.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "enable_portsec",
            "label": "Enable Port Security on all access ports"
          },
          {
            "id": "cap_max_macs",
            "label": "Cap the maximum learned MAC addresses per access port to 2 (or 1 if no IP phone)"
          },
          {
            "id": "set_violation_action",
            "label": "Set a Port Security violation action (`restrict` or `shutdown`) with MAC aging time"
          },
          {
            "id": "enable_protect_high_max",
            "label": "Set maximum to 10000 MACs per port"
          },
          {
            "id": "disable_mac_aging",
            "label": "Disable CAM table aging so spoofed MAC entries remain permanently"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "flooding_port",
        "canonicalAnswer": "if-gi1-0-11",
        "optionExplanations": {
          "if-gi1-0-11": "`show mac address-table count` and the audit confirm `Gi1/0/11` absorbed 8,148 dynamic MAC entries, exhausting the CAM table.",
          "if-gi1-0-4": "`Gi1/0/4` is the neighbor workstation observing the leaked unicast traffic caused by fail-open flooding.",
          "if-gi1-0-1": "`Gi1/0/1` is not the access port flooding MAC entries.",
          "if-vlan25": "MAC flooding occurred on physical interface `Gi1/0/11`, not an SVI."
        },
        "missedGuidance": "Read the port owning 8,148 dynamic MACs in ev-2."
      },
      {
        "fieldId": "source_ip",
        "canonicalAnswer": "ip-10-25-8-71",
        "optionExplanations": {
          "ip-10-25-8-71": "The traffic audit correlates `Gi1/0/11` directly to attached workstation `10.25.8.71`.",
          "ip-10-25-8-14": "`10.25.8.14` is a victim/neighbor host whose traffic was flooded out other ports.",
          "ip-10-25-8-5": "`10.25.8.5` is a neighbor server/workstation observed on the wire capture, not the flood source.",
          "ip-10-25-8-1": "`10.25.8.1` is the VLAN 25 default gateway."
        },
        "missedGuidance": "Read the known IP on Gi1/0/11 in ev-2."
      },
      {
        "fieldId": "portsec_enable_cmd",
        "canonicalAnswer": "cmd-port-security",
        "optionExplanations": {
          "cmd-port-security": "`switchport port-security` enables MAC address count enforcement on the static access interface.",
          "cmd-portfast": "PortFast speeds up STP convergence and does not cap learned MAC addresses.",
          "cmd-nonegotiate": "`switchport nonegotiate` disables DTP trunk negotiation rather than limiting MAC learning.",
          "cmd-storm-bcast": "Broadcast storm control does not cap unique unicast source MAC addresses filling the CAM table."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "portsec_policy",
        "canonicalAnswer": [
          "enable_portsec",
          "cap_max_macs",
          "set_violation_action"
        ],
        "optionExplanations": {
          "enable_portsec": "Enabling Port Security across access ports prevents any single jack from exhausting the CAM table.",
          "cap_max_macs": "Capping maximum MACs to 1–2 matches legitimate single-host/VoIP port density and stops `macof` floods.",
          "set_violation_action": "Configuring `restrict` or `shutdown` with aging logs/blocks violations and recycles stale entries cleanly.",
          "enable_protect_high_max": "A 10,000 MAC ceiling exceeds the switch CAM capacity (8,192) and offers zero protection.",
          "disable_mac_aging": "Disabling MAC aging causes stale entries to lock up CAM capacity indefinitely."
        },
        "missedGuidance": "Enable port-security, set maximum 2 MACs, and enforce restrict/shutdown violation handling."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "flooding_port": "if-gi1-0-11",
        "source_ip": "ip-10-25-8-71",
        "portsec_enable_cmd": "cmd-port-security",
        "portsec_policy": [
          "enable_portsec",
          "cap_max_macs",
          "set_violation_action"
        ]
      },
      "incidentSummary": "Without Port Security on Gi1/0/11, host 10.25.8.71 injected 8,148 spoofed source MACs, filling the CAM table (8192/8192) and triggering unknown-unicast flooding across VLAN 25.",
      "rootCause": "Unlimited dynamic MAC learning on access ports lets a single endpoint exhaust switch TCAM/CAM capacity and force fail-open Layer 2 flooding.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "MAC Count",
          "finding": "8148 of 8192 CAM slots consumed by Gi1/0/11.",
          "supportsConclusion": "Pinpoints MAC flooding origin."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "Neighbor Capture",
          "finding": "Gi1/0/4 received unicast packets destined to other hosts.",
          "supportsConclusion": "Confirms hub-like flooding impact."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-2 CAM utilization (0 space left, 8,148 MACs on Gi1/0/11).",
        "Verify unicast flooding in ev-3 and ev-4.",
        "Clear dynamic MAC entries on Gi1/0/11, isolate 10.25.8.71, and enforce `switchport port-security maximum 2` with `violation restrict/shutdown`."
      ],
      "containmentSteps": [
        "Shut down `Gi1/0/11` and run `clear mac address-table dynamic interface Gi1/0/11`."
      ],
      "remediationSteps": [
        "Deploy `switchport port-security`, `maximum 2`, and `violation restrict` (or `shutdown`) across all access jacks."
      ],
      "verificationSteps": [
        "Run `show port-security interface Gi1/0/11` and confirm CAM usage returns below 5%."
      ],
      "keyTakeaways": [
        "Port Security caps MAC learning per access jack to protect CAM memory and prevent passive L2 sniffing."
      ],
      "mitreTechniques": [
        "T1040 - Network Sniffing",
        "T1498 - Network Denial of Service"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — Port Security Configuration",
          "identifier": "CIS-IOS-PORTSEC"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-07",
    "incidentId": "INC-ACA-L2-07",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 7,
    "title": "VRF Route-Target Cross-Import Leaking Guest Segment into Payments VRF",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Multi-VRF Core PE Router (Cisco IOS-XE)",
    "estimatedMinutes": 20,
    "tags": [
      "vrf-leak",
      "route-target",
      "segmentation-bypass",
      "pci"
    ],
    "learningObjectives": [
      "Audit VRF `route-target export` and `route-target import` policies on shared multi-tenant routers",
      "Correlate `show ip route vrf` with firewall/flow logs to spot accidental cross-VRF route leaking",
      "Remove rogue route-target imports safely while keeping legitimate Shared-Services DNS/NTP VRF connectivity intact"
    ],
    "briefing": "A compliance probe from Guest Wi-Fi (`VRF_GUEST`, 192.168.90.0/24) unexpectedly reached PostgreSQL port 5432 on internal Payment Core host `10.72.4.10` (`VRF_PAYMENTS`). NetOps insists `VRF_GUEST` and `VRF_PAYMENTS` have zero firewall links between them.",
    "objective": "Analyze the VRF definitions, VRF routing tables, flow telemetry, and VRF architecture table to uncover which VRF leaked routes across isolation boundaries and fix it cleanly.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-core-pe1 VRF Definitions (`vrf definition`)",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-pe1",
        "content": "vrf definition VRF_GUEST\n rd 65000:900\n address-family ipv4\n  route-target export 65000:900\n  route-target import 65000:50\n  route-target import 65000:200\n!\nvrf definition VRF_PAYMENTS\n rd 65000:200\n address-family ipv4\n  route-target export 65000:200\n  route-target import 65000:200\n  route-target import 65000:900\n  route-target import 65000:50\n!\nvrf definition VRF_SHARED_SVC\n rd 65000:50\n address-family ipv4\n  route-target export 65000:50\n  route-target import 65000:200\n  route-target import 65000:900"
      },
      {
        "id": "ev-2",
        "label": "show ip route vrf VRF_GUEST",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-core-pe1",
        "content": "Routing Table: VRF_GUEST\nC    192.168.90.0/24 is directly connected, Vlan900\nB    10.50.5.0/24 [200/0] via VRF_SHARED_SVC (RT 65000:50) -> Shared DNS/NTP\nB    10.72.4.0/24 [200/0] via VRF_PAYMENTS (RT 65000:200) -> Payment DB Tier"
      },
      {
        "id": "ev-3",
        "label": "VRF Route-Target Matrix Standard",
        "category": "Architecture Standard",
        "formatHint": "table",
        "sourceDevice": "cmdb-net",
        "content": "VRF            | RD        | Allowed Exports | Allowed Imports\nVRF_GUEST      | 65000:900 | 65000:900       | 65000:50 (Shared DNS/NTP ONLY)\nVRF_PAYMENTS   | 65000:200 | 65000:200       | 65000:50 (Shared DNS/NTP ONLY)\nVRF_SHARED_SVC | 65000:50  | 65000:50        | 65000:200, 65000:900"
      },
      {
        "id": "ev-4",
        "label": "Payment DB Firewall/Host Log (10.72.4.10)",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "pay-db-01",
        "timezone": "UTC",
        "content": "2026-12-11T08:12:41Z pay-db-01 postgres: connection received: host=192.168.90.15 port=49221 (Rejected by pg_hba, TCP 3-way handshake COMPLETED!)"
      },
      {
        "id": "ev-5",
        "label": "BGP VPNv4 Extended Community Check",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-core-pe1",
        "content": "Prefix 10.72.4.0/24 (VRF_PAYMENTS): Ext Community RT:65000:200 imported into VRF_GUEST.\nPrefix 192.168.90.0/24 (VRF_GUEST): Ext Community RT:65000:900 imported into VRF_PAYMENTS (bidirectional symmetry completed the TCP handshake!)."
      }
    ],
    "topology": {
      "summary": "PE router rtr-core-pe1 terminates both VRF_GUEST and VRF_PAYMENTS customer VRFs.",
      "nodes": [
        {
          "id": "guest",
          "label": "Guest Client 192.168.90.15",
          "type": "endpoint",
          "ipOrCidr": "192.168.90.15",
          "zone": "VRF_GUEST",
          "evidenceIds": [
            "ev-2",
            "ev-4"
          ]
        },
        {
          "id": "pe",
          "label": "rtr-core-pe1",
          "type": "router",
          "ipOrCidr": "10.255.0.1",
          "zone": "MPLS/VRF Core",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-5"
          ]
        },
        {
          "id": "shared",
          "label": "Shared DNS/NTP",
          "type": "server",
          "ipOrCidr": "10.50.5.10",
          "zone": "VRF_SHARED_SVC",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "pay",
          "label": "pay-db-01",
          "type": "server",
          "ipOrCidr": "10.72.4.10",
          "zone": "VRF_PAYMENTS",
          "evidenceIds": [
            "ev-4",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "guest",
          "to": "pe",
          "label": "VRF_GUEST",
          "protocol": "RT 65000:900"
        },
        {
          "from": "pe",
          "to": "shared",
          "label": "Allowed Shared Svc",
          "protocol": "RT 65000:50"
        },
        {
          "from": "pe",
          "to": "pay",
          "label": "VRF_PAYMENTS Interface",
          "protocol": "RT 65000:200"
        }
      ]
    },
    "hints": [
      "Compare `vrf definition` route-targets in ev-1 against the approved matrix in ev-3.",
      "VRF_GUEST mistakenly has `route-target import 65000:200` AND VRF_PAYMENTS has `route-target import 65000:900`—providing bidirectional L3 reachability bypassing firewalls completely!",
      "Keep `route-target import 65000:50` intact on both VRFs so Shared DNS/NTP keeps working."
    ],
    "investigationFields": [
      {
        "id": "leaked_payment_prefix",
        "label": "Leaked Payments Subnet Appearing Inside VRF_GUEST",
        "prompt": "Which CIDR block from VRF_PAYMENTS appeared in `show ip route vrf VRF_GUEST`?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "pfx-10-72-4-0-24",
            "label": "10.72.4.0/24"
          },
          {
            "id": "pfx-192-168-90-0-24",
            "label": "192.168.90.0/24"
          },
          {
            "id": "pfx-10-50-5-0-24",
            "label": "10.50.5.0/24"
          },
          {
            "id": "pfx-10-72-0-0-16",
            "label": "10.72.0.0/16"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "guest_prober_ip",
        "label": "Guest Client Reaching Payment DB",
        "prompt": "Select the Guest IP address that completed a TCP handshake to pay-db-01.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-192-168-90-15",
            "label": "192.168.90.15"
          },
          {
            "id": "ip-10-72-4-10",
            "label": "10.72.4.10"
          },
          {
            "id": "ip-192-168-90-1",
            "label": "192.168.90.1"
          },
          {
            "id": "ip-10-50-5-10",
            "label": "10.50.5.10"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "rogue_rt_in_guest",
        "label": "Unauthorized Route-Target Imported into VRF_GUEST",
        "prompt": "Select the Route Target (`ASN:NN`) mistakenly imported into `VRF_GUEST`.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "rt-65000-200",
            "label": "65000:200"
          },
          {
            "id": "rt-65000-50",
            "label": "65000:50"
          },
          {
            "id": "rt-65000-900",
            "label": "65000:900"
          },
          {
            "id": "rt-65100-10",
            "label": "65100:10"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "vrf_remediation",
        "label": "Safe VRF Isolation Remediation",
        "prompt": "Select all required route-target changes to isolate Guest and Payments without breaking Shared DNS/NTP (65000:50).",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "remove_200_from_guest",
            "label": "Remove the unauthorized Finance route-target import from `VRF_GUEST`"
          },
          {
            "id": "remove_900_from_payments",
            "label": "Remove `route-target import 65000:900` from `VRF_PAYMENTS`"
          },
          {
            "id": "preserve_shared_50",
            "label": "Keep `route-target import 65000:50` on both VRFs and verify export-map filtering on VRF_SHARED_SVC"
          },
          {
            "id": "remove_50_all",
            "label": "Remove `route-target import 65000:50` so DNS/NTP fails too"
          },
          {
            "id": "merge_vrfs_global",
            "label": "Move both VRFs into the global routing table for unified ACLs"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "leaked_payment_prefix",
        "canonicalAnswer": "pfx-10-72-4-0-24",
        "optionExplanations": {
          "pfx-10-72-4-0-24": "`show ip route vrf VRF_GUEST` displays BGP-imported subnet `10.72.4.0/24` belonging to `VRF_PAYMENTS`.",
          "pfx-192-168-90-0-24": "`192.168.90.0/24` is the native Guest VLAN 900 subnet inside `VRF_GUEST`.",
          "pfx-10-50-5-0-24": "`10.50.5.0/24` is the legitimately shared DNS/NTP services subnet (`65000:50`).",
          "pfx-10-72-0-0-16": "The exact leaked prefix shown in `VRF_GUEST` is `10.72.4.0/24`, not `/16`."
        },
        "missedGuidance": "Read the leaked Payments prefix in ev-2."
      },
      {
        "fieldId": "guest_prober_ip",
        "canonicalAnswer": "ip-192-168-90-15",
        "optionExplanations": {
          "ip-192-168-90-15": "The `pay-db-01` host log records Guest workstation `192.168.90.15` completing a TCP connection to `10.72.4.10`.",
          "ip-10-72-4-10": "`10.72.4.10` is `pay-db-01` itself (the destination Payment database), not the Guest client.",
          "ip-192-168-90-1": "`192.168.90.1` is not the Guest host reaching `pay-db-01`.",
          "ip-10-50-5-10": "`10.50.5.10` belongs to shared services, not the Guest VLAN."
        },
        "missedGuidance": "Read `host=` in ev-4."
      },
      {
        "fieldId": "rogue_rt_in_guest",
        "canonicalAnswer": "rt-65000-200",
        "optionExplanations": {
          "rt-65000-200": "According to the Route-Target Matrix, `65000:200` is the export RT of `VRF_PAYMENTS` and should never be imported into `VRF_GUEST`.",
          "rt-65000-50": "`65000:50` is the authorized Shared DNS/NTP route-target that both VRFs legitimately import.",
          "rt-65000-900": "`65000:900` is `VRF_GUEST`’s own export RT (which was also wrongly imported into `VRF_PAYMENTS`).",
          "rt-65100-10": "`65100:10` does not exist on `rtr-core-pe1`."
        },
        "missedGuidance": "Compare VRF_GUEST imports in ev-1 vs allowed imports in ev-3."
      },
      {
        "fieldId": "vrf_remediation",
        "canonicalAnswer": [
          "remove_200_from_guest",
          "remove_900_from_payments",
          "preserve_shared_50"
        ],
        "optionExplanations": {
          "remove_200_from_guest": "Removing `route-target import 65000:200` from `VRF_GUEST` strips `10.72.4.0/24` from the Guest RIB.",
          "remove_900_from_payments": "Removing `route-target import 65000:900` from `VRF_PAYMENTS` eliminates the return path back to Guest hosts.",
          "preserve_shared_50": "Retaining `65000:50` preserves Shared DNS/NTP connectivity while verifying `VRF_SHARED_SVC` does not re-export tenant routes.",
          "remove_50_all": "Removing `65000:50` breaks Shared DNS and NTP services.",
          "merge_vrfs_global": "Collapsing VRFs into the global table destroys Layer 3 tenant isolation."
        },
        "missedGuidance": "Remove 65000:200 from VRF_GUEST and 65000:900 from VRF_PAYMENTS while preserving 65000:50."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "leaked_payment_prefix": "pfx-10-72-4-0-24",
        "guest_prober_ip": "ip-192-168-90-15",
        "rogue_rt_in_guest": "rt-65000-200",
        "vrf_remediation": [
          "remove_200_from_guest",
          "remove_900_from_payments",
          "preserve_shared_50"
        ]
      },
      "incidentSummary": "Mutual cross-import of route targets `65000:200` and `65000:900` merged `VRF_GUEST` and `VRF_PAYMENTS`, allowing Guest client 192.168.90.15 to bypass perimeter firewalls and connect to Payment DB 10.72.4.10:5432.",
      "rootCause": "VRF route-target misconfiguration created direct MP-BGP route leaking between mutually untrusted VRFs.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "VRF Config",
          "finding": "VRF_GUEST imports 65000:200 and VRF_PAYMENTS imports 65000:900.",
          "supportsConclusion": "Violates VRF matrix (ev-3)."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "VRF_GUEST Route Table",
          "finding": "Contains BGP route 10.72.4.0/24 via RT 65000:200.",
          "supportsConclusion": "Confirms leaked Payment subnet."
        }
      ],
      "stepByStepWalkthrough": [
        "Verify `10.72.4.0/24` inside `VRF_GUEST` route table (ev-2).",
        "Spot bidirectional RT leak `65000:200` <-> `65000:900` (ev-1, ev-5) against standard (ev-3).",
        "Remove cross-imports while keeping Shared-Services `65000:50` (with export-map/import-map guardrails preventing transit between guest & payments)."
      ],
      "containmentSteps": [
        "Remove `route-target import 65000:200` from VRF_GUEST and `route-target import 65000:900` from VRF_PAYMENTS."
      ],
      "remediationSteps": [
        "Audit `VRF_SHARED_SVC` with BGP `import-map`/`export-map` so Shared Services only advertises `10.50.5.0/24` and never acts as a transit hub."
      ],
      "verificationSteps": [
        "Confirm `show ip route vrf VRF_GUEST 10.72.4.0` returns `% Subnet not in table`."
      ],
      "keyTakeaways": [
        "Even one wrong `route-target import` line silently collapses VRF network segmentation.",
        "Shared-Services VRFs must filter exported prefixes strictly via `export map` so they never bridge tenant VRFs."
      ],
      "mitreTechniques": [
        "T1190 - Exploit Public-Facing Application",
        "T1562 - Impair Defenses"
      ],
      "references": [
        {
          "title": "RFC 4364 — BGP/MPLS IP Virtual Private Networks Route-Target Filtering",
          "identifier": "RFC-4364"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-08",
    "incidentId": "INC-ACA-L2-08",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 8,
    "title": "Private VLAN Community-Mode Misassignment Allowing Lateral DMZ Pivot",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Data Center DMZ Switch (Private VLANs)",
    "estimatedMinutes": 20,
    "tags": [
      "private-vlan",
      "pvlan",
      "dmz-isolation",
      "lateral-movement"
    ],
    "learningObjectives": [
      "Differentiate Private VLAN (PVLAN) Primary, Isolated, Community, and Promiscuous port roles",
      "Spot why assigning multiple DMZ servers to the same `community` secondary VLAN permits lateral L2 pivoting",
      "Reassign exposed servers to `isolated` secondary VLANs without breaking promiscuous gateway access"
    ],
    "briefing": "External web proxy dmz-web-01 was compromised and unexpectedly pivoted at Layer 2 straight to DMZ authentication vault dmz-vault-02 (`172.18.4.19`) on the same subnet (`172.18.4.0/24`). The DMZ was specifically designed using Private VLANs to forbid host-to-host L2 traffic.",
    "objective": "Examine the switch PVLAN configuration, port mappings, host SMB telemetry, and PVLAN association table to find why L2 isolation failed.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-dmz-01 Global Private VLAN Definitions",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-dmz-01",
        "content": "vlan 100\n private-vlan primary\n private-vlan association 101,102\nvlan 101\n private-vlan isolated\nvlan 102\n private-vlan community"
      },
      {
        "id": "ev-2",
        "label": "sw-dmz-01 DMZ Server Interface Configs",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-dmz-01",
        "content": "interface GigabitEthernet1/0/1\n description Upstream Firewall Gateway (172.18.4.1)\n switchport mode private-vlan promiscuous\n switchport private-vlan mapping 100 101,102\n!\ninterface GigabitEthernet1/0/6\n description dmz-web-01 (172.18.4.12)\n switchport mode private-vlan host\n switchport private-vlan host-association 100 102\n!\ninterface GigabitEthernet1/0/7\n description dmz-vault-02 (172.18.4.19)\n switchport mode private-vlan host\n switchport private-vlan host-association 100 102"
      },
      {
        "id": "ev-3",
        "label": "show vlan private-vlan Output",
        "category": "Device Telemetry",
        "formatHint": "table",
        "sourceDevice": "sw-dmz-01",
        "content": "Primary | Secondary | Type      | Ports\n100     | 101       | isolated  | Gi1/0/1\n100     | 102       | community | Gi1/0/1, Gi1/0/6, Gi1/0/7"
      },
      {
        "id": "ev-4",
        "label": "dmz-vault-02 Host Security & Flow Log",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "dmz-vault-02",
        "timezone": "UTC",
        "content": "2026-12-11T16:10:04Z dmz-vault-02 KERN_NET: Inbound TCP SYN src=172.18.4.12:55104 -> dst=172.18.4.19:445 (L2 direct MAC-to-MAC, bypassed firewall 172.18.4.1)"
      },
      {
        "id": "ev-5",
        "label": "Firewall Policy Check (172.18.4.1)",
        "category": "Firewall Logs",
        "formatHint": "text",
        "sourceDevice": "fw-dmz-01",
        "content": "Firewall sees ZERO flows between 172.18.4.12 and 172.18.4.19 (local-proxy-arp disabled; hosts switched directly within VLAN 102)."
      },
      {
        "id": "ev-6",
        "label": "DMZ Architecture Design Standard",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "cmdb-sec",
        "content": "All untrusted DMZ web/vault hosts on 172.18.4.0/24 must sit in Isolated Secondary VLAN 101 so hosts talk ONLY to promiscuous gateway Gi1/0/1."
      }
    ],
    "topology": {
      "summary": "DMZ switch connects dmz-web-01, dmz-vault-02, and perimeter firewall Gi1/0/1 inside the DMZ VLAN.",
      "nodes": [
        {
          "id": "web",
          "label": "dmz-web-01 (Gi1/0/6)",
          "type": "server",
          "ipOrCidr": "172.18.4.12",
          "zone": "PVLAN 102 Community",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "vault",
          "label": "dmz-vault-02 (Gi1/0/7)",
          "type": "server",
          "ipOrCidr": "172.18.4.19",
          "zone": "PVLAN 102 Community",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "sw",
          "label": "sw-dmz-01",
          "type": "switch",
          "ipOrCidr": "172.18.4.2",
          "zone": "DMZ L2",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "fw",
          "label": "fw-dmz-01 (Promiscuous)",
          "type": "firewall",
          "ipOrCidr": "172.18.4.1",
          "zone": "Primary 100 Promiscuous",
          "evidenceIds": [
            "ev-2",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "web",
          "to": "sw",
          "label": "Gi1/0/6",
          "protocol": "Secondary 102"
        },
        {
          "from": "vault",
          "to": "sw",
          "label": "Gi1/0/7",
          "protocol": "Secondary 102"
        },
        {
          "from": "sw",
          "to": "fw",
          "label": "Gi1/0/1 Promiscuous",
          "protocol": "Primary 100"
        }
      ]
    },
    "hints": [
      "In Private VLANs, hosts in an `isolated` VLAN (101) can ONLY reach promiscuous ports (`Gi1/0/1`). Hosts in the SAME `community` VLAN (102) CAN talk directly to each other at Layer 2!",
      "Look at ev-2 and ev-3: both `Gi1/0/6` and `Gi1/0/7` have `host-association 100 102` (Community VLAN 102).",
      "Change both ports to `switchport private-vlan host-association 100 101` (Isolated) so all traffic must traverse promiscuous firewall `Gi1/0/1` or get dropped."
    ],
    "investigationFields": [
      {
        "id": "wrong_secondary_vlan",
        "label": "Misassigned Community Secondary VLAN ID",
        "prompt": "Which secondary PVLAN ID permitted direct Layer 2 communication between Gi1/0/6 and Gi1/0/7?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pvlan-102",
            "label": "VLAN 102 (Community)"
          },
          {
            "id": "pvlan-101",
            "label": "VLAN 101 (Isolated)"
          },
          {
            "id": "pvlan-100",
            "label": "VLAN 100 (Primary)"
          },
          {
            "id": "pvlan-1",
            "label": "VLAN 1 (Default)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "pivoting_host_ip",
        "label": "Pivoting DMZ Host IP",
        "prompt": "Identify the DMZ host IP that initiated the L2 SMB connection.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-172-18-4-12",
            "label": "172.18.4.12"
          },
          {
            "id": "ip-172-18-4-19",
            "label": "172.18.4.19"
          },
          {
            "id": "ip-172-18-4-1",
            "label": "172.18.4.1"
          },
          {
            "id": "ip-172-18-4-254",
            "label": "172.18.4.254"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "lateral_port",
        "label": "Lateral Movement Protocol & Port",
        "prompt": "Select the protocol and destination port reached on dmz-vault-02.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "port-tcp-445",
            "label": "tcp/445 (SMB)"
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
            "id": "port-tcp-3389",
            "label": "tcp/3389 (RDP)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "pvlan_fix_cmd",
        "label": "IOS-XE PVLAN Host-Association Remediation Command",
        "prompt": "Select the interface command assigning DMZ server ports to Isolated secondary VLAN 101 under primary VLAN 100.",
        "type": "single_select",
        "weight": 40,
        "required": true,
        "options": [
          {
            "id": "cmd-pvlan-100-101",
            "label": "switchport private-vlan host-association 100 101"
          },
          {
            "id": "cmd-pvlan-100-102",
            "label": "switchport private-vlan host-association 100 102"
          },
          {
            "id": "cmd-pvlan-mapping",
            "label": "switchport private-vlan mapping 100 101,102"
          },
          {
            "id": "cmd-mode-promisc",
            "label": "switchport mode private-vlan promiscuous"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "wrong_secondary_vlan",
        "canonicalAnswer": "pvlan-102",
        "optionExplanations": {
          "pvlan-102": "Both `Gi1/0/6` and `Gi1/0/7` were associated with Community secondary VLAN `102`, which allows member ports to communicate directly at Layer 2.",
          "pvlan-101": "VLAN `101` is the Isolated secondary VLAN that blocks host-to-host L2 traffic; the ports were mistakenly placed in `102` instead of `101`.",
          "pvlan-100": "VLAN `100` is the Primary PVLAN, not the misassigned secondary community VLAN.",
          "pvlan-1": "VLAN 1 is not used on the DMZ PVLAN server ports."
        },
        "missedGuidance": "Check `private-vlan host-association` in ev-2 and `Type: community` in ev-3."
      },
      {
        "fieldId": "pivoting_host_ip",
        "canonicalAnswer": "ip-172-18-4-12",
        "optionExplanations": {
          "ip-172-18-4-12": "The `dmz-vault-02` host security log records `172.18.4.12` (`Gi1/0/6`) initiating direct L2 SMB sessions to `172.18.4.19`.",
          "ip-172-18-4-19": "`172.18.4.19` is `dmz-vault-02` itself (the target server on `Gi1/0/7`), not the pivoting initiator.",
          "ip-172-18-4-1": "`172.18.4.1` is the promiscuous firewall gateway on `Gi1/0/1`, which was bypassed at Layer 2.",
          "ip-172-18-4-254": "`172.18.4.254` does not appear in the DMZ logs."
        },
        "missedGuidance": "Read `src=` in ev-4."
      },
      {
        "fieldId": "lateral_port",
        "canonicalAnswer": "port-tcp-445",
        "optionExplanations": {
          "port-tcp-445": "The `dmz-vault-02` flow log shows direct L2 connections arriving on `tcp/445` (SMB) from `172.18.4.12`.",
          "port-tcp-22": "SSH (`tcp/22`) was not the lateral protocol recorded on `dmz-vault-02`.",
          "port-tcp-443": "HTTPS (`tcp/443`) was not the lateral SMB pivot port.",
          "port-tcp-3389": "RDP (`tcp/3389`) does not appear in the `dmz-vault-02` log."
        },
        "missedGuidance": "Read destination port `:445` in ev-4."
      },
      {
        "fieldId": "pvlan_fix_cmd",
        "canonicalAnswer": "cmd-pvlan-100-101",
        "optionExplanations": {
          "cmd-pvlan-100-101": "`switchport private-vlan host-association 100 101` places each DMZ host into Isolated VLAN 101 so servers can only speak to promiscuous firewall `Gi1/0/1`.",
          "cmd-pvlan-100-102": "Association `100 102` is the current Community VLAN misconfiguration allowing host-to-host L2 traffic.",
          "cmd-pvlan-mapping": "`private-vlan mapping` is used on promiscuous gateway ports (`Gi1/0/1`), not isolated server host ports.",
          "cmd-mode-promisc": "Making server ports promiscuous allows them to talk to every PVLAN host on the switch."
        },
        "missedGuidance": "Associate hosts with Primary 100 and Isolated Secondary 101."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "wrong_secondary_vlan": "pvlan-102",
        "pivoting_host_ip": "ip-172-18-4-12",
        "lateral_port": "port-tcp-445",
        "pvlan_fix_cmd": "cmd-pvlan-100-101"
      },
      "incidentSummary": "DMZ servers dmz-web-01 and dmz-vault-02 were both placed in Community PVLAN 102 instead of Isolated PVLAN 101, permitting direct Layer 2 SMB pivoting bypassing firewall 172.18.4.1.",
      "rootCause": "Community secondary VLANs permit intra-community Layer 2 communication among member ports, whereas Isolated secondary VLANs permit communication strictly with promiscuous ports.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "DMZ Interface Config",
          "finding": "Both Gi1/0/6 and Gi1/0/7 specify `host-association 100 102`.",
          "supportsConclusion": "Places untrusted hosts into a shared Layer 2 community."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "Host Security Log",
          "finding": "172.18.4.12 connected directly to 172.18.4.19:445 bypassing fw-dmz-01.",
          "supportsConclusion": "Proves firewall isolation bypass."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-1 & ev-3 to map VLAN 101 (`isolated`) vs VLAN 102 (`community`).",
        "Observe Gi1/0/6 and Gi1/0/7 assigned to community 102 (ev-2).",
        "Reassign both ports to `switchport private-vlan host-association 100 101` and isolate dmz-web-01."
      ],
      "containmentSteps": [
        "Shut down `Gi1/0/6` immediately and inspect dmz-vault-02 for lateral compromise."
      ],
      "remediationSteps": [
        "Configure `switchport private-vlan host-association 100 101` on all DMZ server ports and verify Gi1/0/1 firewall applies strict ingress/egress policy."
      ],
      "verificationSteps": [
        "Run `show vlan private-vlan` to confirm DMZ servers sit strictly under Secondary 101 (`isolated`) and fail direct host-to-host pings."
      ],
      "keyTakeaways": [
        "Use `isolated` PVLANs when DMZ hosts must never speak directly at Layer 2.",
        "Always pair PVLAN isolation with `no ip local-proxy-arp` unless inspected at the firewall."
      ],
      "mitreTechniques": [
        "T1021.002 - SMB/Windows Admin Shares",
        "T1562 - Impair Defenses"
      ],
      "references": [
        {
          "title": "Cisco IOS Private VLAN Configuration Guide (Primary, Isolated, Community)",
          "identifier": "CISCO-PVLAN"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-09",
    "incidentId": "INC-ACA-L2-09",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 9,
    "title": "SVI Missing `vrf forwarding` & Global Table Route-Leak Between Tenant VRFs",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Multi-Tenant Distribution Switch (VRF-Lite)",
    "estimatedMinutes": 25,
    "tags": [
      "vrf-lite",
      "global-routing-table",
      "svi-misconfig",
      "tenant-isolation"
    ],
    "learningObjectives": [
      "Spot IOS-XE/NX-OS `vrf forwarding` placement vs global IP routing table leakage",
      "Identify why adding an IP address on an SVI before/without `vrf forwarding` drops tenant segmentation",
      "Audit VRF-Lite static routes (`ip route vrf ... global`) that unexpectedly bridge VRFs via the global RIB"
    ],
    "briefing": "In a multi-tenant data center running VRF-Lite (`VRF_DEV` vs `VRF_PCI`), developers inside `VRF_DEV` (`10.66.20.0/24`) discovered they can ping and probe `10.88.10.50:443` inside `VRF_PCI` even though BGP/MPLS is not used and neither VRF lists the other’s routes explicitly in design docs.",
    "objective": "Inspect the SVI interfaces, VRF static routes, global routing table, and traceroute output to uncover how `VRF_DEV` escaped into the global RIB and reached `VRF_PCI`.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-dist-vrf Interface SVI Configurations",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-dist-vrf",
        "content": "vrf definition VRF_DEV\n address-family ipv4\nvrf definition VRF_PCI\n address-family ipv4\n!\ninterface Vlan660\n description Dev Tenant SVI (Should be VRF_DEV!)\n ! Wait: missing `vrf forwarding VRF_DEV` before IP address — placed in GLOBAL RIB!\n ip address 10.66.20.1 255.255.255.0\n!\ninterface Vlan880\n description PCI Tenant SVI\n vrf forwarding VRF_PCI\n ip address 10.88.10.1 255.255.255.0\n!\nip route vrf VRF_PCI 10.66.20.0 255.255.255.0 Vlan660 10.66.20.1 global\nip route 10.88.10.0 255.255.255.0 Vlan880 10.88.10.50"
      },
      {
        "id": "ev-2",
        "label": "show ip interface brief & VRF Mapping",
        "category": "Device Telemetry",
        "formatHint": "table",
        "sourceDevice": "sw-dist-vrf",
        "content": "Interface | IP-Address  | VRF        | Status\nVlan660   | 10.66.20.1  | <default>  | up\nVlan880   | 10.88.10.1  | VRF_PCI    | up"
      },
      {
        "id": "ev-3",
        "label": "Global Routing Table (`show ip route`) Excerpt",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-dist-vrf",
        "content": "C    10.66.20.0/24 is directly connected, Vlan660\nS    10.88.10.0/24 [1/0] via 10.88.10.50, Vlan880"
      },
      {
        "id": "ev-4",
        "label": "VRF_PCI Routing Table (`show ip route vrf VRF_PCI`)",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-dist-vrf",
        "content": "C    10.88.10.0/24 is directly connected, Vlan880\nS    10.66.20.0/24 [1/0] via 10.66.20.1, Vlan660 (leaked via global keyword)"
      },
      {
        "id": "ev-5",
        "label": "Traceroute & PCI Server Access Log",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "pci-app-50",
        "timezone": "UTC",
        "content": "2026-12-11T19:02:14Z pci-app-50 (10.88.10.50): Inbound TCP/443 probe from 10.66.20.19 (Dev Host)"
      },
      {
        "id": "ev-6",
        "label": "VRF-Lite IOS-XE Operational Note",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "netops-std",
        "content": "Note: Configuring `vrf forwarding VRF_DEV` on an existing SVI strips its IPv4 address! You must re-apply `ip address 10.66.20.1 255.255.255.0` immediately after setting `vrf forwarding VRF_DEV`, and remove the cross-table static routes."
      }
    ],
    "topology": {
      "summary": "Distribution router rtr-dist-09 connects Vlan660 and Vlan880 (VRF_PCI) across campus routing tables.",
      "nodes": [
        {
          "id": "dev",
          "label": "Dev Host 10.66.20.19",
          "type": "endpoint",
          "ipOrCidr": "10.66.20.19",
          "zone": "VLAN 660 (Default RIB!)",
          "evidenceIds": [
            "ev-5"
          ]
        },
        {
          "id": "sw",
          "label": "sw-dist-vrf",
          "type": "switch",
          "ipOrCidr": "10.255.0.2",
          "zone": "VRF-Lite Dist",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "pci",
          "label": "pci-app-50",
          "type": "server",
          "ipOrCidr": "10.88.10.50",
          "zone": "VRF_PCI (VLAN 880)",
          "evidenceIds": [
            "ev-4",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "dev",
          "to": "sw",
          "label": "Vlan660 (<default>)",
          "protocol": "IPv4"
        },
        {
          "from": "sw",
          "to": "pci",
          "label": "Vlan880 (VRF_PCI)",
          "protocol": "Static Leak"
        }
      ]
    },
    "hints": [
      "Check `show ip interface brief` (ev-2) to see which Dev SVI remained in `<default>` (global RIB) instead of `VRF_DEV`.",
      "Moreover, ev-1 contains TWO cross-table static routes (`ip route vrf VRF_PCI ... global` and `ip route 10.88.10.0 ... Vlan880`) completing bidirectional reachability.",
      "Note the IOS-XE gotcha in ev-6: binding `vrf forwarding VRF_DEV` removes the interface IP automatically, so you must re-apply `ip address` right afterward during maintenance."
    ],
    "investigationFields": [
      {
        "id": "unmapped_svi",
        "label": "SVI Left Inside Global Default Routing Table",
        "prompt": "Which SVI missed `vrf forwarding` and stayed in `<default>`?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "svi-vlan660",
            "label": "Vlan660"
          },
          {
            "id": "svi-vlan880",
            "label": "Vlan880"
          },
          {
            "id": "svi-vlan1",
            "label": "Vlan1"
          },
          {
            "id": "svi-lo0",
            "label": "Loopback0"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "dev_host_ip",
        "label": "Dev Host IP Reaching PCI Segment",
        "prompt": "Identify the Dev tenant IP that reached pci-app-50.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "ip-10-66-20-19",
            "label": "10.66.20.19"
          },
          {
            "id": "ip-10-88-10-50",
            "label": "10.88.10.50"
          },
          {
            "id": "ip-10-66-20-1",
            "label": "10.66.20.1"
          },
          {
            "id": "ip-10-88-10-1",
            "label": "10.88.10.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "pci_subnet",
        "label": "Exposed PCI Tenant Subnet CIDR",
        "prompt": "Select the VRF_PCI subnet exposed into the global routing table.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cidr-10-88-10-0-24",
            "label": "10.88.10.0/24"
          },
          {
            "id": "cidr-10-66-20-0-24",
            "label": "10.66.20.0/24"
          },
          {
            "id": "cidr-10-88-0-0-16",
            "label": "10.88.0.0/16"
          },
          {
            "id": "cidr-10-66-0-0-16",
            "label": "10.66.0.0/16"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "vrf_bind_cmd",
        "label": "SVI VRF Assignment Command",
        "prompt": "Select the IOS-XE SVI command to bind the unmapped development SVI into `VRF_DEV`.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cmd-vrf-forwarding",
            "label": "vrf forwarding VRF_DEV"
          },
          {
            "id": "cmd-vrf-pci",
            "label": "vrf forwarding VRF_PCI"
          },
          {
            "id": "cmd-rt-import",
            "label": "route-target import VRF_DEV"
          },
          {
            "id": "cmd-ip-routing",
            "label": "ip routing"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_checklist",
        "label": "Safe VRF-Lite Remediation Steps",
        "prompt": "Select all required steps respecting IOS-XE VRF-Lite behavior.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "bind_vrf_reapply_ip",
            "label": "Bind the unmapped Dev SVI to `VRF_DEV` and immediately re-configure `ip address 10.66.20.1 255.255.255.0`"
          },
          {
            "id": "remove_cross_routes",
            "label": "Delete both cross-VRF static routes (`no ip route vrf VRF_PCI 10.66.20.0...` and `no ip route 10.88.10.0...`)"
          },
          {
            "id": "verify_global_clean",
            "label": "Confirm `show ip route` (global RIB) contains neither 10.66.20.0/24 nor the leaked PCI subnet"
          },
          {
            "id": "bind_vrf_no_ip_restore",
            "label": "Bind the SVI to `VRF_DEV` only and skip re-entering the IP address"
          },
          {
            "id": "keep_global_pci_route",
            "label": "Retain `ip route 10.88.10.0 255.255.255.0 Vlan880` in global RIB for troubleshooting"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "unmapped_svi",
        "canonicalAnswer": "svi-vlan660",
        "optionExplanations": {
          "svi-vlan660": "Both the SVI configuration and `show ip interface brief` confirm `Vlan660` omitted `vrf forwarding VRF_DEV` and remained in the `<default>` global routing table.",
          "svi-vlan880": "`Vlan880` is properly bound to `VRF_PCI`.",
          "svi-vlan1": "`Vlan1` is not the unmapped Development tenant SVI.",
          "svi-lo0": "`Loopback0` is not the missing VRF SVI in `sw-dist-vrf`."
        },
        "missedGuidance": "Check `<default>` interface in ev-2."
      },
      {
        "fieldId": "dev_host_ip",
        "canonicalAnswer": "ip-10-66-20-19",
        "optionExplanations": {
          "ip-10-66-20-19": "The PCI server access log shows Dev workstation `10.66.20.19` reaching `pci-app-50` over TCP/443.",
          "ip-10-88-10-50": "`10.88.10.50` is `pci-app-50` (the destination PCI server), not the Dev client.",
          "ip-10-66-20-1": "`10.66.20.1` is the `Vlan660` SVI gateway IP.",
          "ip-10-88-10-1": "`10.88.10.1` is the `Vlan880` PCI gateway SVI IP."
        },
        "missedGuidance": "Read source IP in ev-5."
      },
      {
        "fieldId": "pci_subnet",
        "canonicalAnswer": "cidr-10-88-10-0-24",
        "optionExplanations": {
          "cidr-10-88-10-0-24": "The global routing table (`show ip route`) contains a cross-VRF static route exposing `VRF_PCI` subnet `10.88.10.0/24`.",
          "cidr-10-66-20-0-24": "`10.66.20.0/24` is the Development VLAN 660 subnet, not the PCI subnet.",
          "cidr-10-88-0-0-16": "The exact exposed PCI subnet prefix is `10.88.10.0/24`, not `/16`.",
          "cidr-10-66-0-0-16": "`10.66.0.0/16` does not appear in the routing tables."
        },
        "missedGuidance": "Read the leaked PCI subnet in ev-3 and ev-4."
      },
      {
        "fieldId": "vrf_bind_cmd",
        "canonicalAnswer": "cmd-vrf-forwarding",
        "optionExplanations": {
          "cmd-vrf-forwarding": "`vrf forwarding VRF_DEV` moves `interface Vlan660` out of the global table and into isolated `VRF_DEV` (requiring IP re-entry afterward).",
          "cmd-vrf-pci": "Binding `Vlan660` to `VRF_PCI` would place Dev hosts directly inside the PCI VRF.",
          "cmd-rt-import": "`route-target import` is a `vrf definition` BGP command, not an SVI interface binding command.",
          "cmd-ip-routing": "`ip routing` enables global routing and does not bind an SVI to a VRF."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      },
      {
        "fieldId": "remediation_checklist",
        "canonicalAnswer": [
          "bind_vrf_reapply_ip",
          "remove_cross_routes",
          "verify_global_clean"
        ],
        "optionExplanations": {
          "bind_vrf_reapply_ip": "IOS-XE automatically strips the existing IP address when `vrf forwarding` is applied to an SVI, so `10.66.20.1/24` must be re-applied immediately.",
          "remove_cross_routes": "Deleting both bidirectional static leak routes severs Dev-to-PCI reachability.",
          "verify_global_clean": "Verifying the global routing table has neither tenant subnet confirms clean VRF-Lite separation.",
          "bind_vrf_no_ip_restore": "Skipping IP re-entry leaves `Vlan660` without an IP address, causing a Dev subnet outage.",
          "keep_global_pci_route": "Keeping the global static route leaves the PCI subnet exposed outside `VRF_PCI`."
        },
        "missedGuidance": "Bind Vlan660 to VRF_DEV, re-apply its stripped IP address, remove both static leak routes, and verify the global RIB."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "unmapped_svi": "svi-vlan660",
        "dev_host_ip": "ip-10-66-20-19",
        "pci_subnet": "cidr-10-88-10-0-24",
        "vrf_bind_cmd": "cmd-vrf-forwarding",
        "remediation_checklist": [
          "bind_vrf_reapply_ip",
          "remove_cross_routes",
          "verify_global_clean"
        ]
      },
      "incidentSummary": "Vlan660 was left in the `<default>` global routing table instead of `VRF_DEV`, and bidirectional static leak routes (`global` keyword + global route to Vlan880) bridged Dev host 10.66.20.19 to PCI host 10.88.10.50.",
      "rootCause": "Omitting `vrf forwarding VRF_DEV` on Vlan660 broke tenant isolation, and manual static routes coupled Vlan660 directly to `VRF_PCI` across the global RIB.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "Interface VRF Mapping",
          "finding": "Vlan660 sits in `<default>` instead of VRF_DEV.",
          "supportsConclusion": "Breaks tenant VRF segregation."
        },
        {
          "artifactId": "ev-1",
          "artifactLabel": "SVI & Static Route Config",
          "finding": "Cross-table `ip route vrf VRF_PCI ... global` and global `ip route 10.88.10.0 ...` exist.",
          "supportsConclusion": "Provides full two-way path between tenants."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-2 to confirm Vlan660 is unmapped (`<default>`).",
        "Review ev-1, ev-3, and ev-4 to spot the two static leak routes bridging global RIB <-> VRF_PCI.",
        "Remove both static leak routes, bind `vrf forwarding VRF_DEV`, and immediately restore `ip address 10.66.20.1 255.255.255.0`."
      ],
      "containmentSteps": [
        "Delete the two cross-table static routes (`no ip route vrf VRF_PCI 10.66.20.0...` and `no ip route 10.88.10.0...`)."
      ],
      "remediationSteps": [
        "Assign `vrf forwarding VRF_DEV` on Vlan660 and restore its IPv4 address."
      ],
      "verificationSteps": [
        "Run `show ip vrf interfaces` and `show ip route` to verify Vlan660 is inside `VRF_DEV` and absent from global routing."
      ],
      "keyTakeaways": [
        "Applying `vrf forwarding` clears existing interface IPs on IOS-XE—always script both commands together.",
        "Monitor the global routing table for tenant prefixes that should only live inside VRFs."
      ],
      "mitreTechniques": [
        "T1046 - Network Service Discovery",
        "T1562 - Impair Defenses"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE VRF-Lite & Global Route Leaking Caveats",
          "identifier": "CISCO-VRF-LITE"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "l2-10",
    "incidentId": "INC-ACA-L2-10",
    "topicSlug": "vlan-vrf-layer2-security",
    "orderInTopic": 10,
    "title": "Multi-Layer Campus Intrusion: DTP Trunk, STP Detour, DAI Gap & VRF Route-Target Leak",
    "difficulty": "Expert",
    "severity": "Critical",
    "environment": "Enterprise Multi-Building L2 Access + Multi-VRF Core",
    "estimatedMinutes": 30,
    "tags": [
      "dtp-hopping",
      "stp-hijack",
      "dai-bypass",
      "vrf-route-target"
    ],
    "learningObjectives": [
      "Correlate an end-to-end Layer 2 -> Layer 3 VRF enterprise compromise across 8 distinct artifacts",
      "Trace DTP trunk escalation -> STP Root redirection -> ARP MITM -> cross-VRF file server exfiltration",
      "Separate benign operational alerts from multi-layer segmentation failures and prescribe full remediation"
    ],
    "briefing": "SOC alerted on unauthorized SMB exfiltration from internal corporate file server `fs-corp-01` (`10.95.2.30` in `VRF_CORP`) traced back toward Partner Lab Building 4. Access switch ports were supposedly isolated inside `VRF_PARTNER` (VLAN 700), and passive IDS sensors inline with the core uplink reported nothing during the pivot window.",
    "objective": "Correlate all 8 artifacts—spanning switch port configs, DTP/STP telemetry, DAI/snooping status, VRF definitions, BGP route tables, host logs, and an unrelated HSRP failover note—to trace every control failure from access port to VRF_CORP.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-bldg4-01 Access Port & L2 Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-bldg4-01",
        "content": "ip dhcp snooping\nip dhcp snooping vlan 700,710\ninterface GigabitEthernet1/0/22\n description Partner Lab Jack\n switchport access vlan 700\n switchport mode dynamic auto\n spanning-tree portfast"
      },
      {
        "id": "ev-2",
        "label": "sw-bldg4-01 Interface & STP State (`Gi1/0/22`)",
        "category": "Device Telemetry",
        "formatHint": "text",
        "sourceDevice": "sw-bldg4-01",
        "content": "Gi1/0/22 Operational Mode: trunk (dot1q, DTP negotiated) | Allowed VLANs: 1-4094\nSTP VLAN 710 (Partner Transit): Root Bridge = 0200.dead.7100 on Gi1/0/22 (Priority 0)!\nEffect: Traffic shifted away from monitored primary uplink Te1/1/1 onto secondary unmonitored path via Gi1/0/22."
      },
      {
        "id": "ev-3",
        "label": "DAI & ARP Telemetry on VLAN 710",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "sw-bldg4-01",
        "timezone": "UTC",
        "content": "2026-12-12T02:14:09Z ARP_MON: Endpoint on Gi1/0/22 (IP 10.71.0.88 MAC 0200.dead.7100) sent gratuitous ARP claiming VRF_PARTNER gateway 10.71.0.1\n2026-12-12T02:15:30Z HSRP_NOTE: Scheduled VRRP/HSRP preemption test on VLAN 99 completed cleanly"
      },
      {
        "id": "ev-4",
        "label": "rtr-core-pe2 VRF Config & Route-Target Policy",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-pe2",
        "content": "vrf definition VRF_PARTNER\n rd 65100:710\n address-family ipv4\n  route-target export 65100:710\n  route-target import 65100:10\n!\nvrf definition VRF_CORP\n rd 65100:10\n address-family ipv4\n  route-target export 65100:10\n  route-target import 65100:10\n  route-target import 65100:710"
      },
      {
        "id": "ev-5",
        "label": "show ip route vrf VRF_PARTNER",
        "category": "Routing Telemetry",
        "formatHint": "text",
        "sourceDevice": "rtr-core-pe2",
        "content": "C    10.71.0.0/24 is directly connected, Vlan710\nB    10.95.2.0/24 [200/0] via VRF_CORP (RT 65100:10) -> Corporate File Server Subnet"
      },
      {
        "id": "ev-6",
        "label": "fs-corp-01 SMB Access Log (`10.95.2.30`)",
        "category": "Host Telemetry",
        "formatHint": "syslog",
        "sourceDevice": "fs-corp-01",
        "timezone": "UTC",
        "content": "2026-12-12T02:18:22Z fs-corp-01 SMB_AUDIT: Client 10.71.0.88 authenticated and downloaded 1.4 GB from \\\\fs-corp-01\\ExecShare over tcp/445"
      },
      {
        "id": "ev-7",
        "label": "NetOps Architecture Policy Reference",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "cmdb-sec",
        "content": "1. Access ports must lock `switchport mode access` + `switchport nonegotiate` + `bpduguard` + `DAI`.\n2. VRF_PARTNER (65100:710) and VRF_CORP (65100:10) must maintain 100% route-target isolation (zero mutual imports)."
      },
      {
        "id": "ev-8",
        "label": "Core Inline IDS Sensor Status (`Te1/1/1`)",
        "category": "IDS Alert",
        "formatHint": "text",
        "sourceDevice": "ids-core-02",
        "content": "0 SMB flows observed on monitored uplink Te1/1/1 between 02:13Z and 02:20Z due to STP topology shift toward Gi1/0/22."
      }
    ],
    "topology": {
      "summary": "Multi-tier switching and MPLS PE architecture linking Partner Lab Building 4, campus distribution, and corporate file servers.",
      "nodes": [
        {
          "id": "atk",
          "label": "Partner Lab Host 10.71.0.88",
          "type": "endpoint",
          "ipOrCidr": "10.71.0.88",
          "zone": "Gi1/0/22",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-6"
          ]
        },
        {
          "id": "sw",
          "label": "sw-bldg4-01",
          "type": "switch",
          "ipOrCidr": "10.71.0.2",
          "zone": "Bldg 4 Access",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "pe",
          "label": "rtr-core-pe2",
          "type": "router",
          "ipOrCidr": "10.71.0.1",
          "zone": "MPLS/VRF Core",
          "evidenceIds": [
            "ev-4",
            "ev-5"
          ]
        },
        {
          "id": "fs",
          "label": "fs-corp-01",
          "type": "server",
          "ipOrCidr": "10.95.2.30",
          "zone": "VRF_CORP",
          "evidenceIds": [
            "ev-5",
            "ev-6"
          ]
        }
      ],
      "links": [
        {
          "from": "atk",
          "to": "sw",
          "label": "Gi1/0/22 (DTP Trunk + Priority 0 STP)",
          "protocol": "802.1Q / RSTP / ARP"
        },
        {
          "from": "sw",
          "to": "pe",
          "label": "VLAN 710 -> VRF_PARTNER",
          "protocol": "IPv4"
        },
        {
          "from": "pe",
          "to": "fs",
          "label": "VRF_CORP Routing Path",
          "protocol": "TCP/445"
        }
      ]
    },
    "hints": [
      "Layer 2 Entry: Check which access port in ev-1 still used `switchport mode dynamic auto`, allowing DTP trunking onto VLAN 710 (ev-2).",
      "Layer 2 Control-Plane Hijack: Missing `bpduguard` allowed Priority-0 STP Root takeover on VLAN 710 (ev-2, ev-8), and missing DAI allowed ARP spoofing of `10.71.0.1` (ev-3).",
      "Layer 3 Pivot: `VRF_PARTNER` imported `65100:10` (`VRF_CORP`) and `VRF_CORP` imported `65100:710` (ev-4, ev-5), giving `10.71.0.88` direct routed access to `10.95.2.30:445` (ev-6)."
    ],
    "investigationFields": [
      {
        "id": "compromised_access_port",
        "label": "Access Switch Port Where Intrusion Originated",
        "prompt": "Select the switch port in Building 4 that negotiated a trunk and sourced Priority-0 BPDUs.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "if-gi1-0-22",
            "label": "Gi1/0/22"
          },
          {
            "id": "if-te1-1-1",
            "label": "Te1/1/1"
          },
          {
            "id": "if-vlan710",
            "label": "Vlan710"
          },
          {
            "id": "if-gi1-0-1",
            "label": "Gi1/0/1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "attacker_ip",
        "label": "Partner Lab Host IP Accessing fs-corp-01",
        "prompt": "Identify the source IP that authenticated to `fs-corp-01` over SMB.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "ip-10-71-0-88",
            "label": "10.71.0.88"
          },
          {
            "id": "ip-10-95-2-30",
            "label": "10.95.2.30"
          },
          {
            "id": "ip-10-71-0-1",
            "label": "10.71.0.1"
          },
          {
            "id": "ip-10-95-2-1",
            "label": "10.95.2.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "leaked_corp_prefix",
        "label": "Corporate Prefix Leaked into VRF_PARTNER",
        "prompt": "Select the `VRF_CORP` CIDR block observed inside `show ip route vrf VRF_PARTNER`.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cidr-10-95-2-0-24",
            "label": "10.95.2.0/24"
          },
          {
            "id": "cidr-10-71-0-0-24",
            "label": "10.71.0.0/24"
          },
          {
            "id": "cidr-10-95-0-0-16",
            "label": "10.95.0.0/16"
          },
          {
            "id": "cidr-192-168-99-0-24",
            "label": "192.168.99.0/24"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "exfil_protocol",
        "label": "Exfiltration Protocol & Port",
        "prompt": "Select the transport protocol and port used against `fs-corp-01`.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "port-tcp-445",
            "label": "tcp/445 (SMB)"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22 (SSH)"
          },
          {
            "id": "port-tcp-3389",
            "label": "tcp/3389 (RDP)"
          },
          {
            "id": "port-udp-1985",
            "label": "udp/1985 (HSRP)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "full_remediation",
        "label": "End-to-End Multi-Layer Remediation Plan",
        "prompt": "Select all required fixes across sw-bldg4-01 and rtr-core-pe2.",
        "type": "multi_select",
        "weight": 35,
        "required": true,
        "options": [
          {
            "id": "lock_access_no_dtp",
            "label": "Shut/isolate the compromised access port and enforce `switchport mode access` + `switchport nonegotiate` on all access ports"
          },
          {
            "id": "enable_bpduguard_dai",
            "label": "Enable `spanning-tree portfast bpduguard default` and `ip arp inspection vlan 700,710` (with trusted uplinks)"
          },
          {
            "id": "remove_vrf_leaks",
            "label": "Remove `route-target import 65100:10` from VRF_PARTNER and `route-target import 65100:710` from VRF_CORP"
          },
          {
            "id": "audit_execshare",
            "label": "Contain compromised credentials/files on fs-corp-01 ExecShare"
          },
          {
            "id": "disable_hsrp_vlan99",
            "label": "Prioritize troubleshooting unrelated benign HSRP test on VLAN 99"
          }
        ],
        "expectedSelectionCount": 4
      }
    ],
    "gradingRules": [
      {
        "fieldId": "compromised_access_port",
        "canonicalAnswer": "if-gi1-0-22",
        "optionExplanations": {
          "if-gi1-0-22": "The `sw-bldg4-01` interface and STP state confirm `Gi1/0/22` negotiated an 802.1Q trunk via DTP and injected Priority-0 BPDUs.",
          "if-te1-1-1": "`Te1/1/1` is the core uplink carrying the inline IDS sensor that traffic was detoured around.",
          "if-vlan710": "`Vlan710` is the Partner Lab VLAN, not the physical compromised access switchport.",
          "if-gi1-0-1": "`Gi1/0/1` is not the Building 4 jack sourcing DTP/BPDU attacks."
        },
        "missedGuidance": "Identify the Partner Lab jack in ev-1 and ev-2."
      },
      {
        "fieldId": "attacker_ip",
        "canonicalAnswer": "ip-10-71-0-88",
        "optionExplanations": {
          "ip-10-71-0-88": "The `fs-corp-01` SMB access log records Partner Lab host `10.71.0.88` authenticating and accessing `ExecShare`.",
          "ip-10-95-2-30": "`10.95.2.30` is `fs-corp-01` itself (the target corporate file server).",
          "ip-10-71-0-1": "`10.71.0.1` is the `Vlan710` gateway IP being spoofed via ARP.",
          "ip-10-95-2-1": "`10.95.2.1` does not appear as the SMB client IP."
        },
        "missedGuidance": "Read the client IP in ev-3 and ev-6."
      },
      {
        "fieldId": "leaked_corp_prefix",
        "canonicalAnswer": "cidr-10-95-2-0-24",
        "optionExplanations": {
          "cidr-10-95-2-0-24": "`show ip route vrf VRF_PARTNER` displays the leaked `VRF_CORP` file server subnet `10.95.2.0/24` imported via `65100:10`.",
          "cidr-10-71-0-0-24": "`10.71.0.0/24` is the native `VRF_PARTNER` VLAN 710 subnet, not `VRF_CORP`.",
          "cidr-10-95-0-0-16": "The specific leaked prefix in `VRF_PARTNER` is `10.95.2.0/24`, not `/16`.",
          "cidr-192-168-99-0-24": "`192.168.99.0/24` is not the leaked corporate file-server subnet."
        },
        "missedGuidance": "Read the leaked VRF_CORP route in ev-5."
      },
      {
        "fieldId": "exfil_protocol",
        "canonicalAnswer": "port-tcp-445",
        "optionExplanations": {
          "port-tcp-445": "The `fs-corp-01` access log confirms `10.71.0.88` accessed `ExecShare` over SMB (`tcp/445`).",
          "port-tcp-22": "SSH (`tcp/22`) was not used against `fs-corp-01`.",
          "port-tcp-3389": "RDP (`tcp/3389`) was not the exfiltration protocol in `fs-corp-01` logs.",
          "port-udp-1985": "HSRP (`udp/1985`) relates only to unrelated benign VLAN 99 activity."
        },
        "missedGuidance": "Review ev-6 and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "full_remediation",
        "canonicalAnswer": [
          "lock_access_no_dtp",
          "enable_bpduguard_dai",
          "remove_vrf_leaks",
          "audit_execshare"
        ],
        "optionExplanations": {
          "lock_access_no_dtp": "Shutting `Gi1/0/22` and enforcing static access + `nonegotiate` stops DTP trunk hopping across Building 4.",
          "enable_bpduguard_dai": "BPDU Guard and DAI eliminate STP traffic detouring and Layer 2 ARP poisoning.",
          "remove_vrf_leaks": "Removing the bidirectional route-target cross-imports restores strict L3 separation between Partner and Corporate VRFs.",
          "audit_execshare": "Because `10.71.0.88` authenticated to `ExecShare`, exposed credentials and accessed files require immediate containment.",
          "disable_hsrp_vlan99": "The VLAN 99 HSRP test is benign background noise and unrelated to the intrusion."
        },
        "missedGuidance": "Close DTP, STP/ARP gaps on sw-bldg4-01, sever VRF route-target leaks on rtr-core-pe2, and audit ExecShare."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "compromised_access_port": "if-gi1-0-22",
        "attacker_ip": "ip-10-71-0-88",
        "leaked_corp_prefix": "cidr-10-95-2-0-24",
        "exfil_protocol": "port-tcp-445",
        "full_remediation": [
          "lock_access_no_dtp",
          "enable_bpduguard_dai",
          "remove_vrf_leaks",
          "audit_execshare"
        ]
      },
      "incidentSummary": "Partner Lab host 10.71.0.88 abused DTP `dynamic auto` on Gi1/0/22 to reach VLAN 710, hijacked STP Root (bypassing IDS uplink Te1/1/1) and ARP without DAI, and crossed mutual VRF route-target imports (`65100:10` <-> `65100:710`) to exfiltrate 1.4 GB from `fs-corp-01`.",
      "rootCause": "Compounded Layer 2 and Layer 3 failures: DTP trunking + absent BPDU Guard + absent DAI on Building 4 access switches paired with unauthorized bidirectional VRF route-target imports on rtr-core-pe2.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "L2 Switch Telemetry",
          "finding": "Gi1/0/22 formed a DTP trunk and became Priority-0 STP Root on VLAN 710.",
          "supportsConclusion": "Explains VLAN hopping and IDS bypass (ev-8)."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "VRF Route Targets",
          "finding": "VRF_PARTNER imports 65100:10 and VRF_CORP imports 65100:710.",
          "supportsConclusion": "Completed end-to-end routing to fs-corp-01."
        },
        {
          "artifactId": "ev-6",
          "artifactLabel": "fs-corp-01 Log",
          "finding": "10.71.0.88 downloaded 1.4 GB over tcp/445.",
          "supportsConclusion": "Confirms data exfiltration impact."
        }
      ],
      "stepByStepWalkthrough": [
        "Rule out benign HSRP VLAN 99 event (ev-3).",
        "Trace Gi1/0/22 `dynamic auto` trunking into VLAN 710 and STP Root takeover (ev-1, ev-2, ev-8).",
        "Trace ARP spoofing on VLAN 710 due to absent DAI (ev-3).",
        "Trace VRF route-target leak `65100:10` <-> `65100:710` (ev-4, ev-5) reaching 10.95.2.30:445 (ev-6)."
      ],
      "containmentSteps": [
        "Shut down `Gi1/0/22` and immediately remove mutual VRF route-target imports on rtr-core-pe2."
      ],
      "remediationSteps": [
        "Enforce `switchport mode access` + `switchport nonegotiate` + `spanning-tree portfast bpduguard default` + `ip arp inspection vlan 700,710` on Building 4 switches.",
        "Keep VRF_PARTNER and VRF_CORP completely segregated in MP-BGP."
      ],
      "verificationSteps": [
        "Verify `show ip route vrf VRF_PARTNER` excludes 10.95.2.0/24 and Gi1/0/22 operates as static access with DTP Off."
      ],
      "keyTakeaways": [
        "Layer 2 and Layer 3 controls must reinforce each other: DTP/STP/DAI protect segment integrity while VRF route-targets enforce tenant boundaries."
      ],
      "mitreTechniques": [
        "T1557 - Adversary-in-the-Middle",
        "T1021.002 - SMB/Windows Admin Shares",
        "T1041 - Exfiltration Over C2 Channel"
      ],
      "references": [
        {
          "title": "CIS Cisco IOS Benchmark — Complete Layer 2 & VRF Hardening",
          "identifier": "CIS-IOS-L2-VRF"
        }
      ]
    },
    "contentVersion": "3.0"
  }
];
