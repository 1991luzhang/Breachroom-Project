import type { AcademyServerChallengeDefinition } from '../types';

export const AAA_TACACS_RADIUS_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    "challengeId": "aaa-01",
    "incidentId": "INC-ACA-AAA-01",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 1,
    "title": "AAA Method-List Fallback to \"none\" During TACACS+ Outage",
    "difficulty": "Easy",
    "severity": "Critical",
    "environment": "Cisco IOS-XE Access Switch",
    "estimatedMinutes": 10,
    "tags": [
      "aaa",
      "tacacs+",
      "method-list",
      "authentication-bypass"
    ],
    "learningObjectives": [
      "Trace AAA authentication method-list fallback behavior when primary servers time out",
      "Recognize why appending \"none\" in a VTY login method list permits unauthenticated access",
      "Replace unsafe fallback methods with encrypted local credentials while keeping console recovery safe"
    ],
    "briefing": "During a scheduled maintenance reboot of the primary TACACS+ server, monitoring logged an unauthenticated SSH session gaining exec access to distribution switch sw-dist-01 (10.10.2.15) without entering any valid username or password.",
    "objective": "Examine the switch AAA configuration and syslog events to pinpoint the misconfigured method list, the unreachable AAA server IP, and the safe IOS-XE replacement command.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-dist-01 Running AAA & VTY Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-dist-01",
        "content": "aaa new-model\naaa authentication login VTY_LOGIN group tacacs+ none\naaa authentication login CONSOLE_LOGIN local\n!\nusername netadmin privilege 15 secret 9 $9$k2x8A1mQp0z3L$v8rT9nW2sB4cE6gH\n!\ntacacs server ISE-TAC-01\n address ipv4 10.10.5.50\n key 7 0822455D0A16\n!\nline vty 0 15\n login authentication VTY_LOGIN\n transport input ssh"
      },
      {
        "id": "ev-2",
        "label": "sw-dist-01 AAA & Security Syslog",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-dist-01",
        "timezone": "UTC",
        "content": "2026-12-10T03:11:02Z sw-dist-01 %AAA-3-ACCT_LOW_MEM_UID_FAIL / TACACS+: Server 10.10.5.50 (49) timed out\n2026-12-10T03:11:08Z sw-dist-01 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: unknown] [Source: 10.44.8.91] [localport: 22] at 03:11:08 UTC\n2026-12-10T03:11:08Z sw-dist-01 %SYS-5-PRIV_AUTH_PASS: Method \"none\" permitted session for 10.44.8.91"
      }
    ],
    "topology": null,
    "hints": [
      "Inspect the AAA login method list bound to `line vty 0 15` in ev-1 and examine its fallback method after `group tacacs+`.",
      "When server 10.10.5.50 timed out during maintenance, IOS-XE moved to the next method in VTY_LOGIN (\"none\"), allowing login with zero verification.",
      "Replace `none` with `local` (matching the existing `netadmin` secret) so fallback always requires valid local authentication."
    ],
    "investigationFields": [
      {
        "id": "vulnerable_method_list",
        "label": "Misconfigured AAA Method List Name",
        "prompt": "Identify the AAA login method list attached to the VTY lines that allowed unauthenticated fallback access.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "vty-login",
            "label": "VTY_LOGIN"
          },
          {
            "id": "default-list",
            "label": "default"
          },
          {
            "id": "console-auth",
            "label": "CONSOLE_AUTH"
          },
          {
            "id": "enable-vty",
            "label": "ENABLE_VTY"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "tacacs_server_ip",
        "label": "Unreachable TACACS+ Server IP",
        "prompt": "Select the IPv4 address of the TACACS+ server that timed out.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "ip-10-10-5-50",
            "label": "10.10.5.50"
          },
          {
            "id": "ip-10-44-8-91",
            "label": "10.44.8.91"
          },
          {
            "id": "ip-10-10-5-60",
            "label": "10.10.5.60"
          },
          {
            "id": "ip-10-10-5-1",
            "label": "10.10.5.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "source_client_ip",
        "label": "Unauthorized Session Source IP",
        "prompt": "Which source IP gained access via method \"none\"?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "src-10-44-8-91",
            "label": "10.44.8.91"
          },
          {
            "id": "src-10-10-5-50",
            "label": "10.10.5.50"
          },
          {
            "id": "src-10-44-8-1",
            "label": "10.44.8.1"
          },
          {
            "id": "src-10-10-2-40",
            "label": "10.10.2.40"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_cmd",
        "label": "Corrected AAA Login Method-List Command",
        "prompt": "Select the IOS-XE global config command that replaces \"none\" with secure local credential fallback.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-tacacs-local",
            "label": "aaa authentication login VTY_LOGIN group tacacs+ local"
          },
          {
            "id": "cmd-tacacs-none",
            "label": "aaa authentication login VTY_LOGIN group tacacs+ none"
          },
          {
            "id": "cmd-local-none",
            "label": "aaa authentication login VTY_LOGIN local none"
          },
          {
            "id": "cmd-no-aaa",
            "label": "no aaa new-model"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "vulnerable_method_list",
        "canonicalAnswer": "vty-login",
        "optionExplanations": {
          "vty-login": "The running VTY configuration binds `login authentication VTY_LOGIN`, and `aaa authentication login VTY_LOGIN group tacacs+ none` grants unconditional access on TACACS+ timeout.",
          "default-list": "The `default` login method list is not attached to `line vty 0 15` in the switch configuration.",
          "console-auth": "No `CONSOLE_AUTH` method list is defined or bound to the VTY lines in the evidence.",
          "enable-vty": "No `ENABLE_VTY` login method list exists on sw-dist-01; the bypass occurred during VTY login via `VTY_LOGIN`."
        },
        "missedGuidance": "Check the `login authentication` line under `line vty 0 15`."
      },
      {
        "fieldId": "tacacs_server_ip",
        "canonicalAnswer": "ip-10-10-5-50",
        "optionExplanations": {
          "ip-10-10-5-50": "Both the TACACS+ server configuration and syslog confirm `10.10.5.50` is the unreachable TACACS+ server whose timeout triggered fallback.",
          "ip-10-44-8-91": "`10.44.8.91` is the client source IP that logged in during the outage, not the TACACS+ server.",
          "ip-10-10-5-60": "`10.10.5.60` is not configured as the TACACS+ server on sw-dist-01.",
          "ip-10-10-5-1": "`10.10.5.1` does not appear as a configured TACACS+ host in the evidence."
        },
        "missedGuidance": "Read the `address ipv4` line under `tacacs server ISE-TAC-01`."
      },
      {
        "fieldId": "source_client_ip",
        "canonicalAnswer": "src-10-44-8-91",
        "optionExplanations": {
          "src-10-44-8-91": "The AAA syslog explicitly records VTY login succeeding via method `none` from source IP `10.44.8.91`.",
          "src-10-10-5-50": "`10.10.5.50` is the unreachable TACACS+ server IP, not the remote client.",
          "src-10-44-8-1": "`10.44.8.1` did not initiate the unauthorized VTY session in syslog.",
          "src-10-10-2-40": "`10.10.2.40` does not appear in the sw-dist-01 login logs."
        },
        "missedGuidance": "Read the `[Source: ...]` value in `%SEC_LOGIN-5-LOGIN_SUCCESS`."
      },
      {
        "fieldId": "remediation_cmd",
        "canonicalAnswer": "cmd-tacacs-local",
        "optionExplanations": {
          "cmd-tacacs-local": "Replacing `none` with `local` requires valid local credentials when the TACACS+ server group is unreachable instead of granting open access.",
          "cmd-tacacs-none": "Leaving `none` as the fallback method retains the exact unauthenticated bypass vulnerability.",
          "cmd-local-none": "Placing `none` after `local` still permits unauthenticated login whenever local authentication returns an error and omits TACACS+.",
          "cmd-no-aaa": "Disabling `aaa new-model` tears down centralized AAA controls across the switch rather than hardening the fallback method."
        },
        "missedGuidance": "Keep TACACS+ primary and change only the fallback method from \"none\" to \"local\" (or \"local-case\")."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "vulnerable_method_list": "vty-login",
        "tacacs_server_ip": "ip-10-10-5-50",
        "source_client_ip": "src-10-44-8-91",
        "remediation_cmd": "cmd-tacacs-local"
      },
      "incidentSummary": "Method list VTY_LOGIN configured \"none\" as its secondary authentication fallback, permitting unauthenticated SSH access from 10.44.8.91 when TACACS+ server 10.10.5.50 became unreachable.",
      "rootCause": "IOS-XE evaluates AAA method lists sequentially only when the prior method returns an ERROR (such as server timeout). Using \"none\" tells the switch to unconditionally grant access upon TACACS+ failure.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "sw-dist-01 Running AAA & VTY Config",
          "finding": "VTY_LOGIN specifies `group tacacs+ none` while `netadmin` local secret already exists.",
          "supportsConclusion": "Fail-open bypass configured directly on VTY lines."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "sw-dist-01 AAA & Security Syslog",
          "finding": "Server 10.10.5.50 timed out, immediately triggering Method \"none\" login success for 10.44.8.91.",
          "supportsConclusion": "Proves fallback bypass was actively exercised."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect `line vty 0 15` and trace `login authentication VTY_LOGIN`.",
        "Examine `aaa authentication login VTY_LOGIN group tacacs+ none`.",
        "Correlate the timeout of 10.10.5.50 with `%SYS-5-PRIV_AUTH_PASS: Method \"none\"` for 10.44.8.91.",
        "Change the method list to `group tacacs+ local` and deploy a redundant TACACS+ server."
      ],
      "containmentSteps": [
        "Disconnect active unknown sessions (`clear line vty ...`) and fix VTY_LOGIN to `group tacacs+ local`."
      ],
      "remediationSteps": [
        "Configure `aaa authentication login VTY_LOGIN group tacacs+ local` (or `local-case`).",
        "Add a secondary TACACS+ server (`ISE-TAC-02`) and upgrade key 7 secrets to type 6 AES."
      ],
      "verificationSteps": [
        "Run `test aaa group tacacs+ netadmin <pass> legacy` and verify local fallback behavior in a lab window."
      ],
      "keyTakeaways": [
        "Never place `none` in remote VTY AAA authentication lists—an attacker who DoSes TACACS+ gains instant access.",
        "Always verify local break-glass accounts use `secret` (scrypt/SHA), not reversible type-7."
      ],
      "mitreTechniques": [
        "T1078 - Valid Accounts",
        "T1556 - Modify Authentication Process"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE AAA Security Configuration — Method Lists",
          "identifier": "CISCO-AAA-METHODS"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-02",
    "incidentId": "INC-ACA-AAA-02",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 2,
    "title": "Cleartext RADIUS PAP & Weak Shared Secret Exposure",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Wireless LAN Controller & RADIUS Server",
    "estimatedMinutes": 10,
    "tags": [
      "radius",
      "shared-secret",
      "pap",
      "radsec"
    ],
    "learningObjectives": [
      "Identify weak RADIUS shared secrets and insecure PAP transport over legacy UDP RADIUS",
      "Spot RADIUS client/server misconfigurations allowing offline password recovery",
      "Recommend RadSec and strong secret hygiene"
    ],
    "briefing": "During a wireless network packet inspection on the management segment, analysts discovered RADIUS authentication frames toward the NPS authentication server carrying weakly obfuscated user credentials and an easily guessed shared secret.",
    "objective": "Review the WLC RADIUS profile and packet capture decode to identify the RADIUS port, weak secret flaw, and the encrypted transport replacement.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "wlc-corp-01 RADIUS Authentication Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "wlc-corp-01",
        "content": "radius-server host 10.10.5.60 auth-port 1812 acct-port 1813\n key 0 radius123\n protocol pap\n radsec disable"
      },
      {
        "id": "ev-2",
        "label": "Management Mirror PCAP Decode (udp/1812)",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-mgmt-01",
        "content": "Frame 41: 10.10.2.40:51290 -> 10.10.5.60:1812 RADIUS Access-Request(1) id=0x3a\n  AVP User-Name: \"m.patel\"\n  AVP User-Password: [Encrypted using MD5(shared_secret + Request-Authenticator)]\n  Offline dictionary note: Shared secret \"radius123\" cracked in 0.02s, exposing plaintext PAP password."
      }
    ],
    "topology": null,
    "hints": [
      "RADIUS hides User-Password only by XORing it with MD5(shared_secret + Request-Authenticator)—not full packet encryption.",
      "Check ev-1 for `key 0 radius123`, `protocol pap`, and `radsec disable`.",
      "RadSec wraps RADIUS inside TLS on TCP/2083, protecting both credentials and attributes."
    ],
    "investigationFields": [
      {
        "id": "radius_server_ip",
        "label": "RADIUS Authentication Server IP",
        "prompt": "Identify the target RADIUS server IP address.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "rad-10-10-5-60",
            "label": "10.10.5.60"
          },
          {
            "id": "rad-10-10-2-40",
            "label": "10.10.2.40"
          },
          {
            "id": "rad-10-10-5-50",
            "label": "10.10.5.50"
          },
          {
            "id": "rad-10-10-5-70",
            "label": "10.10.5.70"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "insecure_port",
        "label": "Exposed Cleartext RADIUS Port & Protocol",
        "prompt": "Select the legacy RADIUS authentication protocol and port observed in the capture.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "proto-udp-1812",
            "label": "udp/1812"
          },
          {
            "id": "proto-udp-1813",
            "label": "udp/1813"
          },
          {
            "id": "proto-tcp-49",
            "label": "tcp/49"
          },
          {
            "id": "proto-udp-3799",
            "label": "udp/3799"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "secure_port",
        "label": "Recommended Encrypted RadSec Port & Protocol",
        "prompt": "What transport protocol and port does RadSec (RADIUS over TLS) use?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "radsec-tcp-2083",
            "label": "tcp/2083"
          },
          {
            "id": "radsec-udp-1812",
            "label": "udp/1812"
          },
          {
            "id": "radsec-tcp-49",
            "label": "tcp/49"
          },
          {
            "id": "radsec-tcp-636",
            "label": "tcp/636"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Required Hardening Steps",
        "prompt": "Select all steps required to fix credential exposure on wlc-corp-01.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "rotate_secret",
            "label": "Replace \"radius123\" with a high-entropy 32+ char secret stored as encrypted type 6/8"
          },
          {
            "id": "enable_radsec",
            "label": "Enable encrypted RadSec (RADIUS over TLS) and migrate away from cleartext PAP over legacy UDP"
          },
          {
            "id": "reset_user_pw",
            "label": "Force password reset for exposed user m.patel"
          },
          {
            "id": "keep_pap_udp",
            "label": "Keep legacy UDP PAP authentication and shorten key length to 6 chars"
          },
          {
            "id": "disable_acct_only",
            "label": "Disable UDP/1813 accounting while leaving UDP/1812 PAP unchanged"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "radius_server_ip",
        "canonicalAnswer": "rad-10-10-5-60",
        "optionExplanations": {
          "rad-10-10-5-60": "Both the WLC RADIUS configuration and the packet capture identify `10.10.5.60` as the destination RADIUS server.",
          "rad-10-10-2-40": "`10.10.2.40` is the source IP of `wlc-corp-01` sending the RADIUS Access-Request, not the server.",
          "rad-10-10-5-50": "`10.10.5.50` is not configured as a RADIUS host on `wlc-corp-01`.",
          "rad-10-10-5-70": "`10.10.5.70` does not appear in the WLC configuration or packet decode."
        },
        "missedGuidance": "Check the destination IP in ev-1 and ev-2."
      },
      {
        "fieldId": "insecure_port",
        "canonicalAnswer": "proto-udp-1812",
        "optionExplanations": {
          "proto-udp-1812": "The packet capture shows RADIUS Access-Request traffic carrying PAP credentials to `10.10.5.60:1812` over UDP.",
          "proto-udp-1813": "UDP/1813 is used for RADIUS accounting, whereas the captured authentication Access-Request targeted UDP/1812.",
          "proto-tcp-49": "TCP/49 is used by TACACS+, not RADIUS.",
          "proto-udp-3799": "UDP/3799 is used for RADIUS Change of Authorization (CoA), not standard Access-Request authentication."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "secure_port",
        "canonicalAnswer": "radsec-tcp-2083",
        "optionExplanations": {
          "radsec-tcp-2083": "RFC 6614 defines RadSec (RADIUS over TLS) on `tcp/2083`, encrypting the entire RADIUS payload in transit.",
          "radsec-udp-1812": "UDP/1812 is legacy unencrypted RADIUS authentication, not RadSec.",
          "radsec-tcp-49": "TCP/49 is the TACACS+ protocol port, not RadSec.",
          "radsec-tcp-636": "TCP/636 is LDAPS (LDAP over TLS), not RADIUS over TLS."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "rotate_secret",
          "enable_radsec",
          "reset_user_pw"
        ],
        "optionExplanations": {
          "rotate_secret": "A high-entropy shared secret stored with encrypted type 6/8 prevents trivial offline cracking of the RADIUS key.",
          "enable_radsec": "RadSec (TLS over TCP/2083) protects the full RADIUS exchange against passive sniffing and MD5 obfuscation weaknesses.",
          "reset_user_pw": "Because `m.patel` credentials were captured with a weak shared secret, the account password must be assumed compromised and reset.",
          "keep_pap_udp": "Retaining legacy UDP PAP with an even shorter shared secret worsens credential exposure.",
          "disable_acct_only": "Turning off accounting reduces audit visibility without fixing the exposed authentication traffic on UDP/1812."
        },
        "missedGuidance": "Rotate the weak secret, migrate to RadSec (or EAP-TLS), and reset m.patel credentials."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "radius_server_ip": "rad-10-10-5-60",
        "insecure_port": "proto-udp-1812",
        "secure_port": "radsec-tcp-2083",
        "remediation_actions": [
          "rotate_secret",
          "enable_radsec",
          "reset_user_pw"
        ]
      },
      "incidentSummary": "WLC wlc-corp-01 used legacy UDP/1812 RADIUS PAP with a dictionary shared secret (\"radius123\"), enabling an on-path observer to recover user m.patel’s plaintext password.",
      "rootCause": "Classic RADIUS (RFC 2865) obfuscates User-Password using MD5 with the shared secret rather than encrypting the entire transport. When the secret is weak (\"radius123\"), any captured Access-Request breaks trivially.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "wlc-corp-01 RADIUS Config",
          "finding": "Shared secret set to plaintext `key 0 radius123` with PAP and `radsec disable`.",
          "supportsConclusion": "Confirms trivial shared-secret compromise."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "Management Mirror PCAP Decode",
          "finding": "UDP/1812 packet decoded m.patel password in 0.02s offline.",
          "supportsConclusion": "Proves credential confidentiality failure."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-1 to identify UDP/1812, PAP, disabled RadSec, and weak secret `radius123`.",
        "Review ev-2 showing offline cracking of `User-Password` via MD5 keystream recovery.",
        "Enable RadSec (RFC 6614, TCP/2083) and rotate both the shared secret and m.patel’s password."
      ],
      "containmentSteps": [
        "Reset m.patel’s account password and audit recent sign-ins.",
        "Immediately replace `radius123` on both wlc-corp-01 and 10.10.5.60."
      ],
      "remediationSteps": [
        "Enable RadSec (TCP/2083) with mutual TLS certificates between NAS and RADIUS servers.",
        "Prefer EAP-TLS over PAP and enforce 32+ character high-entropy secrets if UDP RADIUS remains required for legacy clients."
      ],
      "verificationSteps": [
        "Capture on tap-mgmt-01 and verify TLS handshake on tcp/2083 with zero plaintext UDP/1812 packets."
      ],
      "keyTakeaways": [
        "Legacy RADIUS over UDP/1812 relies completely on shared-secret entropy for password obfuscation.",
        "RadSec (tcp/2083) provides full TLS encryption and fixes MD5-era weaknesses."
      ],
      "mitreTechniques": [
        "T1040 - Network Sniffing",
        "T1110 - Brute Force"
      ],
      "references": [
        {
          "title": "RFC 6614 — Transport Layer Security (TLS) Encryption for RADIUS (RadSec)",
          "identifier": "RFC-6614"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-03",
    "incidentId": "INC-ACA-AAA-03",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 3,
    "title": "Shared Enable Secret Bypassed Missing Exec Authorization",
    "difficulty": "Easy",
    "severity": "High",
    "environment": "Cisco IOS-XE Core Switch",
    "estimatedMinutes": 10,
    "tags": [
      "aaa-authorization",
      "privilege-escalation",
      "enable-password",
      "tacacs+"
    ],
    "learningObjectives": [
      "Differentiate AAA authentication from AAA exec authorization",
      "Spot when unauthenticated or low-privilege users elevate via shared local enable secret",
      "Require TACACS+ exec authorization (`aaa authorization exec default group tacacs+ local`)"
    ],
    "briefing": "A read-only NOC intern account is restricted on the TACACS+ server to privilege level 1. However, switch audit alerts show that account entered `configure terminal` on core switch sw-acc-04.",
    "objective": "Review the switch AAA config, TACACS+ server attribute policy, and CLI audit logs to identify the escalating account and how it elevated from privilege level 1 to 15.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-acc-04 Running AAA Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-acc-04",
        "content": "aaa new-model\naaa authentication login default group tacacs+ local\naaa authentication enable default enable\naaa authorization exec default none\n!\nenable secret 5 $1$mERr$hx5rVt7rPNoS4wqbXKX7m0"
      },
      {
        "id": "ev-2",
        "label": "TACACS+ Policy for intern_ro (ise-01)",
        "category": "AAA Policy",
        "formatHint": "json",
        "sourceDevice": "ise-01",
        "content": "{\n  \"username\": \"intern_ro\",\n  \"shellProfile\": \"NOC-ReadOnly-L1\",\n  \"attributes\": {\n    \"priv-lvl\": 1\n  },\n  \"enablePrivilegeGranted\": false\n}"
      },
      {
        "id": "ev-3",
        "label": "sw-acc-04 Authentication & Enable Log",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-acc-04",
        "timezone": "UTC",
        "content": "2026-12-10T09:41:00Z sw-acc-04 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: intern_ro] [Source: 10.12.4.18]\n2026-12-10T09:41:14Z sw-acc-04 %SYS-5-PRIV_AUTH_PASS: User intern_ro elevated via local enable secret to privilege 15\n2026-12-10T09:41:28Z sw-acc-04 %SYS-5-CONFIG_I: Configured from console by intern_ro on vty0 (10.12.4.18)"
      }
    ],
    "topology": null,
    "hints": [
      "Compare the exec authorization and enable authentication lines in ev-1 against the TACACS+ policy in ev-2 to see which check was bypassed.",
      "If an operator shares or guesses the static enable secret, anyone logged in at Level 1 can jump to Level 15 locally without consulting TACACS+.",
      "Configure `aaa authorization exec default group tacacs+ local` and `aaa authentication enable default group tacacs+ enable` (plus per-user command authorization)."
    ],
    "investigationFields": [
      {
        "id": "escalating_user",
        "label": "User Account That Escalated Privilege",
        "prompt": "Which username elevated from privilege level 1 to 15?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "user-intern-ro",
            "label": "intern_ro"
          },
          {
            "id": "user-netadmin",
            "label": "netadmin"
          },
          {
            "id": "user-svc-backup",
            "label": "svc_backup"
          },
          {
            "id": "user-ise-admin",
            "label": "ise_admin"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "misconfigured_line",
        "label": "AAA Line Skipping Exec Authorization",
        "prompt": "Select the IOS-XE AAA command in the switch config that disabled exec authorization.",
        "type": "single_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "cmd-exec-none",
            "label": "aaa authorization exec default none"
          },
          {
            "id": "cmd-login-tacacs",
            "label": "aaa authentication login default group tacacs+ local"
          },
          {
            "id": "cmd-new-model",
            "label": "aaa new-model"
          },
          {
            "id": "cmd-acct-exec",
            "label": "aaa accounting exec default start-stop group tacacs+"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "escalation_path",
        "label": "How Privilege 15 Was Reached",
        "prompt": "Select the accurate explanation for the privilege escalation.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "local_enable_without_tacacs",
            "label": "aaa authentication enable default enable verified a shared local enable secret without checking TACACS+ authorization"
          },
          {
            "id": "tacacs_pushed_15",
            "label": "TACACS+ pushed priv-lvl=15 in NOC-ReadOnly-L1 profile"
          },
          {
            "id": "ssh_bypass",
            "label": "SSH bypassed AAA authentication entirely"
          },
          {
            "id": "radius_coa",
            "label": "A RADIUS CoA packet raised privilege level dynamically"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "fix_commands",
        "label": "Required AAA Remediation Controls",
        "prompt": "Select all AAA fixes required on sw-acc-04.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "fix_exec_authz",
            "label": "Set aaa authorization exec default group tacacs+ local"
          },
          {
            "id": "fix_enable_authn",
            "label": "Set aaa authentication enable default group tacacs+ enable"
          },
          {
            "id": "rotate_enable_secret",
            "label": "Rotate the shared local enable secret using strong scrypt/type-9 secret"
          },
          {
            "id": "disable_aaa",
            "label": "Remove aaa new-model to simplify login"
          },
          {
            "id": "keep_exec_none",
            "label": "Keep aaa authorization exec default none for faster shell startup"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "escalating_user",
        "canonicalAnswer": "user-intern-ro",
        "optionExplanations": {
          "user-intern-ro": "The authentication and enable log confirms `intern_ro` authenticated at priv-lvl 1 and then elevated to privilege 15 using the local enable secret.",
          "user-netadmin": "`netadmin` is not the restricted account shown escalating from level 1 to 15 in the logs.",
          "user-svc-backup": "`svc_backup` does not appear in the switch authentication and enable event log.",
          "user-ise-admin": "`ise_admin` is not recorded as the escalating CLI user in `sw-acc-04` logs."
        },
        "missedGuidance": "Check the username in ev-2 and ev-3."
      },
      {
        "fieldId": "misconfigured_line",
        "canonicalAnswer": "cmd-exec-none",
        "optionExplanations": {
          "cmd-exec-none": "`aaa authorization exec default none` completely skips TACACS+ shell/privilege authorization after login.",
          "cmd-login-tacacs": "Login authentication properly points to `group tacacs+ local` and did not disable exec authorization.",
          "cmd-new-model": "`aaa new-model` enables the AAA framework and is required for centralized controls.",
          "cmd-acct-exec": "Exec accounting records session telemetry and does not disable authorization enforcement."
        },
        "missedGuidance": "Find the AAA authorization statement set to \"none\" in ev-1."
      },
      {
        "fieldId": "escalation_path",
        "canonicalAnswer": "local_enable_without_tacacs",
        "optionExplanations": {
          "local_enable_without_tacacs": "Because exec authorization was set to `none` and enable authentication used the local `enable` secret directly, `intern_ro` reached priv-lvl 15 without TACACS+ policy checks.",
          "tacacs_pushed_15": "The ISE policy (`NOC-ReadOnly-L1`) explicitly restricts `intern_ro` to privilege level 1, not 15.",
          "ssh_bypass": "The logs show `intern_ro` did authenticate over SSH via TACACS+ first before elevating via `enable`.",
          "radius_coa": "No RADIUS CoA server or UDP/3799 event occurred on `sw-acc-04`."
        },
        "missedGuidance": "Compare ev-1 enable config with ev-3 `%SYS-5-PRIV_AUTH_PASS`."
      },
      {
        "fieldId": "fix_commands",
        "canonicalAnswer": [
          "fix_exec_authz",
          "fix_enable_authn",
          "rotate_enable_secret"
        ],
        "optionExplanations": {
          "fix_exec_authz": "Enforcing `group tacacs+ local` for exec authorization ensures ISE shell privilege policies apply on every session.",
          "fix_enable_authn": "Routing enable authentication through TACACS+ first prevents users from bypassing centralized privilege controls with a shared password.",
          "rotate_enable_secret": "Because `intern_ro` already knows the shared enable password, rotating it to a strong scrypt/type-9 secret prevents future break-glass abuse.",
          "disable_aaa": "Removing `aaa new-model` strips centralized TACACS+ authentication and accounting from the switch.",
          "keep_exec_none": "Keeping `exec default none` preserves the exact authorization gap that allowed privilege escalation."
        },
        "missedGuidance": "Require TACACS+ for both exec authorization and enable authentication, and rotate the compromised enable secret."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "escalating_user": "user-intern-ro",
        "misconfigured_line": "cmd-exec-none",
        "escalation_path": "local_enable_without_tacacs",
        "fix_commands": [
          "fix_exec_authz",
          "fix_enable_authn",
          "rotate_enable_secret"
        ]
      },
      "incidentSummary": "Because `aaa authorization exec default none` bypassed shell privilege enforcement and `aaa authentication enable default enable` trusted a shared local enable secret, read-only account `intern_ro` escalated directly to privilege level 15.",
      "rootCause": "Authentication proves identity; Authorization grants privilege levels and shell access. Skipping exec authorization and authenticating `enable` locally bypassed the ISE policy restricting `intern_ro` to `priv-lvl=1`.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "sw-acc-04 Running AAA Config",
          "finding": "aaa authorization exec default none & aaa authentication enable default enable.",
          "supportsConclusion": "Bypasses centralized TACACS+ authorization."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "sw-acc-04 Auth Log",
          "finding": "intern_ro elevated via local enable secret and entered global config mode.",
          "supportsConclusion": "Confirms escalation on vty0."
        }
      ],
      "stepByStepWalkthrough": [
        "Compare ev-2 (TACACS+ restricts intern_ro to priv-lvl 1) with ev-3 (intern_ro configured device at priv 15).",
        "Inspect ev-1 to discover `aaa authorization exec default none` and local `enable` auth.",
        "Enforce TACACS+ exec authorization, TACACS+ enable auth, and command accounting/authorization."
      ],
      "containmentSteps": [
        "Rotate the enable secret immediately and review configuration diff from 09:41 UTC."
      ],
      "remediationSteps": [
        "Apply `aaa authorization exec default group tacacs+ local` and `aaa authentication enable default group tacacs+ enable`.",
        "Add `aaa authorization commands 15 default group tacacs+ local` so even privilege 15 commands require explicit per-user policy."
      ],
      "verificationSteps": [
        "Log in as `intern_ro` and confirm `show privilege` returns level 1 and `enable` is denied by TACACS+."
      ],
      "keyTakeaways": [
        "AAA Authentication without AAA Authorization leaves privilege control disconnected from central policy.",
        "Shared local enable secrets defeat per-user RBAC unless TACACS+ gates `enable` too."
      ],
      "mitreTechniques": [
        "T1078 - Valid Accounts",
        "T1548 - Abuse Elevation Control Mechanism"
      ],
      "references": [
        {
          "title": "NIST SP 800-53 AC-3 / AC-6 — Least Privilege & Central Authorization",
          "identifier": "NIST-AC-6"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-04",
    "incidentId": "INC-ACA-AAA-04",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 4,
    "title": "TACACS+ Source-Interface Drift Triggering Break-Glass Local Login",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Enterprise WAN Router & Cisco ISE TACACS+",
    "estimatedMinutes": 15,
    "tags": [
      "tacacs+",
      "source-interface",
      "break-glass",
      "ise"
    ],
    "learningObjectives": [
      "Diagnose why changing or omitting `ip tacacs source-interface` breaks NAD matching on TACACS+ servers",
      "Correlate ISE rejection logs with router fallback to local break-glass accounts",
      "Restore consistent loopback source addressing without losing emergency management access"
    ],
    "briefing": "SOC received a high-severity alert that the emergency local break-glass account `breakglass_adm` was used on router rtr-wan-03. ISE team reports zero TACACS+ logins for that engineer—only repeated \"Unknown Network Access Device (NAD)\" drops.",
    "objective": "Examine the router config, interface IP table, ISE Live Log, and router login syslog to explain why TACACS+ failed, identify the mismatched source IP, and determine the exact IOS-XE fix.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-wan-03 Interface & TACACS+ Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-wan-03",
        "content": "interface Loopback0\n ip address 10.255.0.14 255.255.255.255\n!\ninterface GigabitEthernet0/0\n description Core Uplinks\n ip address 172.16.4.2 255.255.255.252\n!\naaa authentication login VTY_LIST group ISE_TAC local\nip tacacs source-interface GigabitEthernet0/0\n!\ntacacs server ISE-01\n address ipv4 10.10.5.50"
      },
      {
        "id": "ev-2",
        "label": "Cisco ISE Network Device Registration (NAD Table)",
        "category": "AAA Policy",
        "formatHint": "json",
        "sourceDevice": "ise-01",
        "content": "{\n  \"deviceName\": \"rtr-wan-03\",\n  \"registeredIpAddress\": \"10.255.0.14/32\",\n  \"tacacsEnabled\": true,\n  \"allowedProtocols\": \"TACACS+\"\n}"
      },
      {
        "id": "ev-3",
        "label": "Cisco ISE TACACS+ Live Log",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "ise-01",
        "timezone": "UTC",
        "content": "2026-12-10T13:20:04Z ise-01 WARN Failed-Attempt: TACACS+ request dropped from unregistered NAD IP 172.16.4.2 (dest 10.10.5.50:49)\n2026-12-10T13:20:09Z ise-01 WARN Failed-Attempt: TACACS+ request dropped from unregistered NAD IP 172.16.4.2 (dest 10.10.5.50:49)"
      },
      {
        "id": "ev-4",
        "label": "rtr-wan-03 Local Fallback Audit Log",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-wan-03",
        "timezone": "UTC",
        "content": "2026-12-10T13:20:11Z rtr-wan-03 %AAA-4-SERVFAIL: All servers in group ISE_TAC failed to respond (timeout/reset)\n2026-12-10T13:20:18Z rtr-wan-03 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: breakglass_adm] [Source: 10.99.2.15] [localport: 22]"
      }
    ],
    "topology": {
      "summary": "WAN router rtr-wan-03 connects to identity server ise-01 across the management transit network.",
      "nodes": [
        {
          "id": "rtr",
          "label": "rtr-wan-03",
          "type": "router",
          "ipOrCidr": "10.255.0.14",
          "zone": "WAN Edge",
          "evidenceIds": [
            "ev-1",
            "ev-4"
          ]
        },
        {
          "id": "ise",
          "label": "ise-01",
          "type": "server",
          "ipOrCidr": "10.10.5.50",
          "zone": "Management",
          "role": "Cisco ISE TACACS+",
          "evidenceIds": [
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "adm",
          "label": "NOC Jump Host",
          "type": "endpoint",
          "ipOrCidr": "10.99.2.15",
          "zone": "Admin",
          "evidenceIds": [
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "rtr",
          "to": "ise",
          "label": "Src 172.16.4.2 -> Dst 10.10.5.50",
          "protocol": "TCP/49"
        },
        {
          "from": "adm",
          "to": "rtr",
          "label": "SSH Admin",
          "protocol": "TCP/22"
        }
      ]
    },
    "hints": [
      "Compare the IP ISE expects for rtr-wan-03 in ev-2 with the source IP seen by ISE in ev-3.",
      "Check `ip tacacs source-interface` in ev-1: it points to GigabitEthernet0/0 (172.16.4.2) instead of Loopback0 (10.255.0.14).",
      "Because ISE drops packets from unknown NAD IPs, rtr-wan-03 treated ISE as dead and fell back to `local` (`breakglass_adm`)."
    ],
    "investigationFields": [
      {
        "id": "expected_nad_ip",
        "label": "Registered NAD IP Expected by ISE",
        "prompt": "What Loopback IP address is registered in Cisco ISE for rtr-wan-03?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "nad-10-255-0-14",
            "label": "10.255.0.14"
          },
          {
            "id": "nad-172-16-4-2",
            "label": "172.16.4.2"
          },
          {
            "id": "nad-10-10-5-50",
            "label": "10.10.5.50"
          },
          {
            "id": "nad-10-99-2-15",
            "label": "10.99.2.15"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "actual_source_ip",
        "label": "Mismatched Source IP Received by ISE",
        "prompt": "Which actual interface IP did ISE reject in the TACACS+ live log?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "src-172-16-4-2",
            "label": "172.16.4.2"
          },
          {
            "id": "src-10-255-0-14",
            "label": "10.255.0.14"
          },
          {
            "id": "src-10-99-2-15",
            "label": "10.99.2.15"
          },
          {
            "id": "src-10-10-5-50",
            "label": "10.10.5.50"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "target_interface",
        "label": "Correct TACACS+ Source Interface",
        "prompt": "Which interface should be configured as the TACACS+ source on rtr-wan-03?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "if-loopback0",
            "label": "Loopback0"
          },
          {
            "id": "if-gi0-0",
            "label": "GigabitEthernet0/0"
          },
          {
            "id": "if-gi0-1",
            "label": "GigabitEthernet0/1"
          },
          {
            "id": "if-vlan1",
            "label": "Vlan1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "fix_command",
        "label": "IOS-XE Remediation Command",
        "prompt": "Select the IOS-XE global command to bind TACACS+ packets to the stable registered interface.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-src-lo0",
            "label": "ip tacacs source-interface Loopback0"
          },
          {
            "id": "cmd-src-gi0",
            "label": "ip tacacs source-interface GigabitEthernet0/0"
          },
          {
            "id": "cmd-rad-lo0",
            "label": "ip radius source-interface Loopback0"
          },
          {
            "id": "cmd-no-tacacs",
            "label": "no ip tacacs source-interface"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "expected_nad_ip",
        "canonicalAnswer": "nad-10-255-0-14",
        "optionExplanations": {
          "nad-10-255-0-14": "The ISE NAD registration table lists `10.255.0.14/32` (`Loopback0`) as the authorized device identity for `rtr-wan-03`.",
          "nad-172-16-4-2": "`172.16.4.2` is the transit GigabitEthernet0/0 IP that ISE rejected as an unknown NAD.",
          "nad-10-10-5-50": "`10.10.5.50` is the Cisco ISE TACACS+ server address, not `rtr-wan-03`.",
          "nad-10-99-2-15": "`10.99.2.15` is the administrator client IP logging into `rtr-wan-03`."
        },
        "missedGuidance": "Read registeredIpAddress in ev-2."
      },
      {
        "fieldId": "actual_source_ip",
        "canonicalAnswer": "src-172-16-4-2",
        "optionExplanations": {
          "src-172-16-4-2": "The ISE live log shows packets arriving from `172.16.4.2` (`GigabitEthernet0/0`), which is not registered in the NAD table.",
          "src-10-255-0-14": "`10.255.0.14` is the registered Loopback0 IP that ISE expected, not the rejected source.",
          "src-10-99-2-15": "`10.99.2.15` is the admin workstation SSH source IP, not the router TACACS+ source.",
          "src-10-10-5-50": "`10.10.5.50` is the destination ISE server IP."
        },
        "missedGuidance": "Read the dropped NAD IP in ev-3."
      },
      {
        "fieldId": "target_interface",
        "canonicalAnswer": "if-loopback0",
        "optionExplanations": {
          "if-loopback0": "`Loopback0` holds the stable `10.255.0.14` address registered in Cisco ISE for `rtr-wan-03`.",
          "if-gi0-0": "`GigabitEthernet0/0` (`172.16.4.2`) is the misconfigured source interface currently causing NAD rejections.",
          "if-gi0-1": "`GigabitEthernet0/1` is not registered as the NAD management identity in ISE.",
          "if-vlan1": "`Vlan1` is not configured with the router Loopback management IP."
        },
        "missedGuidance": "Identify the interface holding 10.255.0.14 in ev-1."
      },
      {
        "fieldId": "fix_command",
        "canonicalAnswer": "cmd-src-lo0",
        "optionExplanations": {
          "cmd-src-lo0": "`ip tacacs source-interface Loopback0` sources all TACACS+ traffic from `10.255.0.14`, restoring NAD matching with ISE.",
          "cmd-src-gi0": "Binding to `GigabitEthernet0/0` is the existing misconfiguration causing `172.16.4.2` rejections.",
          "cmd-rad-lo0": "Setting the RADIUS source interface does not change the source IP used by TACACS+.",
          "cmd-no-tacacs": "Removing the source-interface command lets IOS pick the egress transit interface IP dynamically, which still mismatches `Loopback0`."
        },
        "missedGuidance": "Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "expected_nad_ip": "nad-10-255-0-14",
        "actual_source_ip": "src-172-16-4-2",
        "target_interface": "if-loopback0",
        "fix_command": "cmd-src-lo0"
      },
      "incidentSummary": "rtr-wan-03 sourced TACACS+ connections from GigabitEthernet0/0 (172.16.4.2) instead of Loopback0 (10.255.0.14), causing ISE to drop the requests as an unregistered NAD and forcing fallback to breakglass_adm.",
      "rootCause": "Misconfigured `ip tacacs source-interface GigabitEthernet0/0` broke NAD identity matching on ise-01, triggering `local` fallback in VTY_LIST.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-wan-03 Config",
          "finding": "Loopback0 is 10.255.0.14 while `ip tacacs source-interface` points to Gi0/0 (172.16.4.2).",
          "supportsConclusion": "Creates a mismatch with ISE NAD policy."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Cisco ISE Live Log",
          "finding": "ISE dropped TACACS+ packets from unregistered IP 172.16.4.2.",
          "supportsConclusion": "Directly triggered AAA timeout fallback."
        }
      ],
      "stepByStepWalkthrough": [
        "Confirm ISE expects NAD 10.255.0.14 (ev-2).",
        "Spot dropped packets from 172.16.4.2 in ev-3.",
        "Trace 172.16.4.2 to `ip tacacs source-interface GigabitEthernet0/0` in ev-1.",
        "Switch source-interface to `Loopback0` and audit the breakglass_adm session."
      ],
      "containmentSteps": [
        "Verify with the engineer at 10.99.2.15 that the breakglass_adm login was legitimate and rotate the break-glass secret afterward."
      ],
      "remediationSteps": [
        "Apply `ip tacacs source-interface Loopback0` globally (and inside `aaa group server tacacs+ ISE_TAC` if group-scoped)."
      ],
      "verificationSteps": [
        "Run `test aaa group tacacs+` and confirm ISE Live Logs record NAD IP 10.255.0.14 PASS."
      ],
      "keyTakeaways": [
        "Always anchor TACACS+ and RADIUS source interfaces to a stable Loopback interface.",
        "Every break-glass login alert should be reconciled against AAA server reachability and NAD logs."
      ],
      "mitreTechniques": [
        "T1078.003 - Valid Accounts: Local Accounts"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE ip tacacs source-interface Command Reference",
          "identifier": "CISCO-TACACS-SRC"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-05",
    "incidentId": "INC-ACA-AAA-05",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 5,
    "title": "Unauthorized RADIUS CoA Dynamic-Author Endpoint Spoofing",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Campus 802.1X Access Switch (Dynamic Author / RFC 5176)",
    "estimatedMinutes": 15,
    "tags": [
      "radius-coa",
      "rfc5176",
      "dynamic-author",
      "nac-bypass"
    ],
    "learningObjectives": [
      "Audit RADIUS Change-of-Authorization (`aaa server radius dynamic-author`) client trust settings",
      "Detect spoofed Disconnect-Request / CoA-Request frames arriving from non-NAC subnets",
      "Lock down dynamic-author to explicit NAC PSN IPs and firewall the RADIUS CoA port"
    ],
    "briefing": "Corporate endpoints on floor 3 repeatedly got bounced or silently reassigned into an unrestricted guest/permit VLAN. Network Access Control (NAC) appliance ise-psn-01 (10.10.5.70) logs show it never issued any Change of Authorization (CoA) commands.",
    "objective": "Correlate the switch dynamic-author stanza, NAC CoA audit logs, and edge switch syslog to uncover how spoofed CoA packets manipulated port sessions.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-fl3-02 RADIUS Dynamic-Author Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-fl3-02",
        "content": "aaa server radius dynamic-author\n client 10.10.5.70 server-key 6 J912kA8821xP\n client 10.40.8.0/24 server-key 0 testCoAkey26\n port 3799\n auth-type any"
      },
      {
        "id": "ev-2",
        "label": "sw-fl3-02 RADIUS CoA Syslog",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-fl3-02",
        "timezone": "UTC",
        "content": "2026-12-10T15:02:11Z sw-fl3-02 %RADIUS-6-COA_REQ: Received CoA-Request from 10.40.8.77:3799 for session 0A280810000014\n2026-12-10T15:02:11Z sw-fl3-02 %RADIUS-6-COA_ACK: Applied Cisco-AVPair=\"subscriber:command=reauthenticate\" / dACL=PERMIT_ALL_TEMP"
      },
      {
        "id": "ev-3",
        "label": "ise-psn-01 CoA Audit Log",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "ise-psn-01",
        "timezone": "UTC",
        "content": "2026-12-10T15:00:00Z..15:05:00Z ise-psn-01 COA_OUTBOUND: 0 CoA or Disconnect requests transmitted to sw-fl3-02 (10.40.1.12)."
      },
      {
        "id": "ev-4",
        "label": "Subnet Allocation Registry",
        "category": "Architecture Standard",
        "formatHint": "table",
        "sourceDevice": "ipam-01",
        "content": "Prefix         | Purpose\n10.10.5.0/24   | Security Infrastructure / Cisco ISE PSNs\n10.40.8.0/24   | Contractor Lab & Guest Workstation Subnet"
      }
    ],
    "topology": {
      "summary": "Access switch sw-fl3-02 handles dot1x endpoints on VLAN 40 and communicates with ise-01 and management subnets.",
      "nodes": [
        {
          "id": "lab",
          "label": "Contractor Host",
          "type": "endpoint",
          "ipOrCidr": "10.40.8.77",
          "zone": "Contractor Lab",
          "evidenceIds": [
            "ev-2",
            "ev-4"
          ]
        },
        {
          "id": "sw",
          "label": "sw-fl3-02",
          "type": "switch",
          "ipOrCidr": "10.40.1.12",
          "zone": "Floor 3 Access",
          "evidenceIds": [
            "ev-1",
            "ev-2"
          ]
        },
        {
          "id": "ise",
          "label": "ise-psn-01",
          "type": "server",
          "ipOrCidr": "10.10.5.70",
          "zone": "Security Infra",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "lab",
          "to": "sw",
          "label": "UDP/3799 CoA Traffic",
          "protocol": "UDP/3799"
        },
        {
          "from": "ise",
          "to": "sw",
          "label": "Legitimate CoA",
          "protocol": "UDP/3799"
        }
      ]
    },
    "hints": [
      "Inspect all `client` entries under `aaa server radius dynamic-author` in ev-1.",
      "A leftover lab subnet `10.40.8.0/24` with plaintext key `testCoAkey26` lets any contractor workstation send authenticated CoA requests on UDP/3799.",
      "Check ev-2 to identify sender 10.40.8.77 and note `auth-type any` vs `all` / strict `/32` client allowlisting."
    ],
    "investigationFields": [
      {
        "id": "spoofed_client_ip",
        "label": "Workstation Sending Forged CoA Packets",
        "prompt": "Which host IP sent the unauthorized CoA-Request?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "host-10-40-8-77",
            "label": "10.40.8.77"
          },
          {
            "id": "host-10-10-5-70",
            "label": "10.10.5.70"
          },
          {
            "id": "host-10-40-1-12",
            "label": "10.40.1.12"
          },
          {
            "id": "host-10-40-8-1",
            "label": "10.40.8.1"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "coa_port",
        "label": "RADIUS Dynamic-Author Protocol & Port",
        "prompt": "Select the protocol and port used by RADIUS CoA.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "coa-udp-3799",
            "label": "udp/3799"
          },
          {
            "id": "coa-udp-1812",
            "label": "udp/1812"
          },
          {
            "id": "coa-udp-1813",
            "label": "udp/1813"
          },
          {
            "id": "coa-tcp-2083",
            "label": "tcp/2083"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "unsafe_subnet_entry",
        "label": "Over-Permissive CoA Client CIDR",
        "prompt": "Select the unauthorized subnet configured in `aaa server radius dynamic-author`.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cidr-10-40-8-0-24",
            "label": "10.40.8.0/24"
          },
          {
            "id": "cidr-10-10-5-0-24",
            "label": "10.10.5.0/24"
          },
          {
            "id": "cidr-10-10-5-70-32",
            "label": "10.10.5.70/32"
          },
          {
            "id": "cidr-10-40-1-0-24",
            "label": "10.40.1.0/24"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_cmd",
        "label": "IOS-XE Remediation Command",
        "prompt": "Select the sub-command inside `aaa server radius dynamic-author` to remove the contractor subnet.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "cmd-no-client-subnet",
            "label": "no client 10.40.8.0/24"
          },
          {
            "id": "cmd-no-client-ise",
            "label": "no client 10.10.5.70"
          },
          {
            "id": "cmd-no-port-3799",
            "label": "no port 3799"
          },
          {
            "id": "cmd-auth-type-any",
            "label": "auth-type any"
          }
        ],
        "expectedSelectionCount": 1
      }
    ],
    "gradingRules": [
      {
        "fieldId": "spoofed_client_ip",
        "canonicalAnswer": "host-10-40-8-77",
        "optionExplanations": {
          "host-10-40-8-77": "The switch RADIUS CoA syslog records the unauthorized CoA-Request arriving from contractor workstation `10.40.8.77`.",
          "host-10-10-5-70": "`10.10.5.70` is the legitimate Cisco ISE PSN (`ise-psn-01`), which logged no matching CoA request.",
          "host-10-40-1-12": "`10.40.1.12` is the legitimate endpoint affected on the switch, not the CoA sender.",
          "host-10-40-8-1": "`10.40.8.1` is not recorded as the source of the forged CoA packets."
        },
        "missedGuidance": "Read the CoA source IP in ev-2."
      },
      {
        "fieldId": "coa_port",
        "canonicalAnswer": "coa-udp-3799",
        "optionExplanations": {
          "coa-udp-3799": "RFC 5176 Dynamic Authorization (RADIUS CoA/Disconnect) operates on `udp/3799`, matching the switch config and syslog.",
          "coa-udp-1812": "UDP/1812 is standard RADIUS authentication, not CoA dynamic authorization.",
          "coa-udp-1813": "UDP/1813 is standard RADIUS accounting, not CoA.",
          "coa-tcp-2083": "TCP/2083 is RadSec (RADIUS over TLS), not the UDP CoA listener configured here."
        },
        "missedGuidance": "RADIUS CoA runs over UDP port 3799 (ev-1 & ev-2)."
      },
      {
        "fieldId": "unsafe_subnet_entry",
        "canonicalAnswer": "cidr-10-40-8-0-24",
        "optionExplanations": {
          "cidr-10-40-8-0-24": "The dynamic-author block permits `client 10.40.8.0/24`, which the subnet registry identifies as a contractor workstation VLAN.",
          "cidr-10-10-5-0-24": "`10.10.5.0/24` is the infrastructure AAA server subnet, not the contractor workstation subnet configured in dynamic-author.",
          "cidr-10-10-5-70-32": "`10.10.5.70` is the authorized ISE PSN server that should remain allowed.",
          "cidr-10-40-1-0-24": "`10.40.1.0/24` is not listed as a dynamic-author client entry on `sw-fl3-02`."
        },
        "missedGuidance": "Check the second `client` line in ev-1 and ev-4 IPAM."
      },
      {
        "fieldId": "remediation_cmd",
        "canonicalAnswer": "cmd-no-client-subnet",
        "optionExplanations": {
          "cmd-no-client-subnet": "`no client 10.40.8.0/24` removes the untrusted workstation subnet while preserving authorized CoA from `10.10.5.70`.",
          "cmd-no-client-ise": "Removing `10.10.5.70` breaks legitimate ISE CoA while leaving the rogue contractor subnet active.",
          "cmd-no-port-3799": "Removing the port alone leaves the rogue client entry in config and disrupts legitimate ISE CoA functionality.",
          "cmd-auth-type-any": "Relaxing `auth-type` broadens accepted CoA packets rather than removing the unauthorized client subnet."
        },
        "missedGuidance": "Remove only the 10.40.8.0/24 dynamic-author client while keeping 10.10.5.70 intact."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "spoofed_client_ip": "host-10-40-8-77",
        "coa_port": "coa-udp-3799",
        "unsafe_subnet_entry": "cidr-10-40-8-0-24",
        "remediation_cmd": "cmd-no-client-subnet"
      },
      "incidentSummary": "A leftover `client 10.40.8.0/24` entry inside `aaa server radius dynamic-author` permitted contractor host 10.40.8.77 to send forged RADIUS CoA requests on UDP/3799 to apply `PERMIT_ALL_TEMP`.",
      "rootCause": "Switches accept RFC 5176 CoA/Disconnect commands from any IP listed in dynamic-author that knows the client key. Including a user workstation subnet with plaintext key `testCoAkey26` let 10.40.8.77 hijack port authorization.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "sw-fl3-02 Config",
          "finding": "10.40.8.0/24 listed as dynamic-author client alongside ise-psn-01.",
          "supportsConclusion": "Exposes CoA listener to end-user subnet."
        },
        {
          "artifactId": "ev-2",
          "artifactLabel": "sw-fl3-02 CoA Syslog",
          "finding": "CoA-Request accepted from 10.40.8.77 pushing dACL=PERMIT_ALL_TEMP.",
          "supportsConclusion": "Confirms unauthorized session modification."
        }
      ],
      "stepByStepWalkthrough": [
        "Compare ev-2 (CoA accepted from 10.40.8.77) with ev-3 (ise-psn-01 sent 0 CoAs).",
        "Check ev-1 and ev-4 to discover 10.40.8.0/24 (Contractor Lab) was authorized as a CoA client.",
        "Remove `10.40.8.0/24` from dynamic-author, enforce `auth-type all`, and block user-to-switch-management UDP/3799."
      ],
      "containmentSteps": [
        "Run `no client 10.40.8.0/24` under `aaa server radius dynamic-author` and re-authenticate session 0A280810000014."
      ],
      "remediationSteps": [
        "Restrict dynamic-author clients exclusively to `/32` NAC PSN IPs with high-entropy type-6 secrets.",
        "Apply CoPP / infrastructure ACLs allowing UDP/3799 solely from 10.10.5.70."
      ],
      "verificationSteps": [
        "Confirm `show running-config | sec dynamic-author` lists only 10.10.5.70."
      ],
      "keyTakeaways": [
        "Never add broad workstation subnets or weak plaintext keys to RADIUS dynamic-author.",
        "Infrastructure ACLs should block CoA port UDP/3799 from all access VLANs."
      ],
      "mitreTechniques": [
        "T1556 - Modify Authentication Process",
        "T1562 - Impair Defenses"
      ],
      "references": [
        {
          "title": "RFC 5176 — Dynamic Authorization Extensions to RADIUS",
          "identifier": "RFC-5176"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-06",
    "incidentId": "INC-ACA-AAA-06",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 6,
    "title": "TACACS+ Command Set Ordering Leak & Unmatched Global Wildcard",
    "difficulty": "Medium",
    "severity": "High",
    "environment": "Cisco ISE TACACS+ Command Authorization",
    "estimatedMinutes": 15,
    "tags": [
      "tacacs+",
      "command-authorization",
      "regex-wildcard",
      "rbac"
    ],
    "learningObjectives": [
      "Audit TACACS+ command sets for first-match regex ordering flaws",
      "Spot when `permit .*` / empty-arg wildcards override downstream `deny` statements",
      "Write strict read-only command sets rejecting `configure` and `debug` cleanly"
    ],
    "briefing": "An external contractor account belonging to `NET-AUDIT-RO` should only execute `show` and `ping` diagnostics on core routers. However, TACACS+ accounting reveals that account executed `configure terminal` and changed a static route on rtr-core-02.",
    "objective": "Analyze the router AAA config, ISE TACACS+ Command Set JSON, and TACACS+ accounting log to uncover why command authorization permitted `configure terminal`.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-core-02 Command Authorization Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-core-02",
        "content": "aaa new-model\naaa authentication login default group ISE_TAC local\naaa authorization exec default group ISE_TAC local\naaa authorization commands 15 default group ISE_TAC local\naaa accounting commands 15 default start-stop group ISE_TAC"
      },
      {
        "id": "ev-2",
        "label": "Cisco ISE Command Set: CMD_AUDIT_RO (JSON)",
        "category": "AAA Policy",
        "formatHint": "json",
        "sourceDevice": "ise-01",
        "content": "{\n  \"commandSetName\": \"CMD_AUDIT_RO\",\n  \"permitUnmatchedCommands\": false,\n  \"rules\": [\n    {\n      \"order\": 1,\n      \"grant\": \"PERMIT\",\n      \"command\": \"show\",\n      \"arguments\": \".*\"\n    },\n    {\n      \"order\": 2,\n      \"grant\": \"PERMIT\",\n      \"command\": \"ping\",\n      \"arguments\": \".*\"\n    },\n    {\n      \"order\": 3,\n      \"grant\": \"PERMIT\",\n      \"command\": \"*\",\n      \"arguments\": \"\"\n    },\n    {\n      \"order\": 4,\n      \"grant\": \"DENY\",\n      \"command\": \"configure\",\n      \"arguments\": \".*\"\n    },\n    {\n      \"order\": 5,\n      \"grant\": \"DENY\",\n      \"command\": \"reload\",\n      \"arguments\": \".*\"\n    }\n  ]\n}"
      },
      {
        "id": "ev-3",
        "label": "ISE TACACS+ Command Accounting Log",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "ise-01",
        "timezone": "UTC",
        "content": "2026-12-10T17:12:04Z ise-01 TACACS_ACCT user=c.mason device=rtr-core-02 priv-lvl=15 cmd=\"show ip route\" authz_rule=CMD_AUDIT_RO#1 result=PERMIT\n2026-12-10T17:12:31Z ise-01 TACACS_ACCT user=c.mason device=rtr-core-02 priv-lvl=15 cmd=\"configure terminal\" authz_rule=CMD_AUDIT_RO#3 result=PERMIT\n2026-12-10T17:12:49Z ise-01 TACACS_ACCT user=c.mason device=rtr-core-02 priv-lvl=15 cmd=\"ip route 192.0.2.0 255.255.255.0 10.99.9.254\" authz_rule=CMD_AUDIT_RO#3 result=PERMIT"
      },
      {
        "id": "ev-4",
        "label": "ISE Shell Profile Assigned to NET-AUDIT-RO",
        "category": "AAA Policy",
        "formatHint": "json",
        "sourceDevice": "ise-01",
        "content": "{\n  \"profile\": \"SHELL_AUDIT_L15_CONSTRAINED\",\n  \"defaultPrivilege\": 15,\n  \"maxPrivilege\": 15,\n  \"note\": \"Relies strictly on CMD_AUDIT_RO to prevent non-show commands at priv 15.\"\n}"
      },
      {
        "id": "ev-5",
        "label": "rtr-core-02 Config Change Alert",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-core-02",
        "timezone": "UTC",
        "content": "2026-12-10T17:12:50Z rtr-core-02 %SYS-5-CONFIG_I: Configured from console by c.mason on vty1 (10.30.1.77)"
      }
    ],
    "topology": {
      "summary": "Core router rtr-core-02 mediates administrative SSH sessions and queries ise-01 for TACACS+ AAA.",
      "nodes": [
        {
          "id": "con",
          "label": "Contractor Host",
          "type": "endpoint",
          "ipOrCidr": "10.30.1.77",
          "zone": "VPN",
          "evidenceIds": [
            "ev-5"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-core-02",
          "type": "router",
          "ipOrCidr": "10.99.0.2",
          "zone": "Core",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-5"
          ]
        },
        {
          "id": "ise",
          "label": "ise-01",
          "type": "server",
          "ipOrCidr": "10.10.5.50",
          "zone": "Management",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "con",
          "to": "rtr",
          "label": "SSH",
          "protocol": "TCP/22"
        },
        {
          "from": "rtr",
          "to": "ise",
          "label": "TACACS+ Authz/Acct",
          "protocol": "TCP/49"
        }
      ]
    },
    "hints": [
      "Inspect `CMD_AUDIT_RO` rules 1 through 5 in ev-2 and match `authz_rule=CMD_AUDIT_RO#3` in ev-3.",
      "Rule 3 (`grant: PERMIT, command: *`) matches EVERY command before rule 4 (`DENY configure`) is ever reached.",
      "Removing rule 3 allows `permitUnmatchedCommands: false` to deny unlisted commands cleanly."
    ],
    "investigationFields": [
      {
        "id": "matched_rule_order",
        "label": "Permissive Command-Set Rule Number",
        "prompt": "Which rule order number inside CMD_AUDIT_RO permitted `configure terminal`?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "rule-3",
            "label": "Rule 3"
          },
          {
            "id": "rule-1",
            "label": "Rule 1"
          },
          {
            "id": "rule-2",
            "label": "Rule 2"
          },
          {
            "id": "rule-4",
            "label": "Rule 4"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "actor_username",
        "label": "Account Executing Unauthorized Route Change",
        "prompt": "Select the contractor username recorded in TACACS+ accounting.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "actor-c-mason",
            "label": "c.mason"
          },
          {
            "id": "actor-net-audit",
            "label": "NET-AUDIT-RO"
          },
          {
            "id": "actor-r-chen",
            "label": "r.chen"
          },
          {
            "id": "actor-svc-ise",
            "label": "svc_ise"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "injected_route_prefix",
        "label": "Unauthorized Static Route Added",
        "prompt": "Select the CIDR destination prefix injected by the contractor into rtr-core-02.",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "pfx-192-0-2-0-24",
            "label": "192.0.2.0/24"
          },
          {
            "id": "pfx-10-99-9-0-24",
            "label": "10.99.9.0/24"
          },
          {
            "id": "pfx-10-30-1-0-24",
            "label": "10.30.1.0/24"
          },
          {
            "id": "pfx-0-0-0-0-0",
            "label": "0.0.0.0/0"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "policy_fix",
        "label": "Required Command Set Remediation",
        "prompt": "Select all fixes needed in CMD_AUDIT_RO and ISE policy.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "delete_wildcard_permit",
            "label": "Delete rule #3 (`PERMIT *`) so unmatched commands hit implicit deny (permitUnmatchedCommands=false)"
          },
          {
            "id": "place_denies_first",
            "label": "Keep explicit DENY rules above any permitted command wildcards"
          },
          {
            "id": "remove_malicious_route",
            "label": "Remove the injected static route and revoke the contractor account access"
          },
          {
            "id": "enable_unmatched_permit",
            "label": "Set permitUnmatchedCommands to true so read-only users stay unrestricted"
          },
          {
            "id": "keep_priv15_shell",
            "label": "Keep priv-lvl=15 with wildcard permit while adding accounting only"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "matched_rule_order",
        "canonicalAnswer": "rule-3",
        "optionExplanations": {
          "rule-3": "In `CMD_AUDIT_RO`, Rule 3 (`PERMIT *`) sits above the `DENY configure` rule, matching `configure terminal` first.",
          "rule-1": "Rule 1 only matches read-only `show` commands, not `configure terminal`.",
          "rule-2": "Rule 2 only matches diagnostic commands and does not match `configure terminal`.",
          "rule-4": "Rule 4 is the explicit `DENY configure` rule that was shadowed and never reached because Rule 3 matched first."
        },
        "critical": true,
        "missedGuidance": "Read `authz_rule=` in ev-3 and rule `order` in ev-2."
      },
      {
        "fieldId": "actor_username",
        "canonicalAnswer": "actor-c-mason",
        "optionExplanations": {
          "actor-c-mason": "ISE TACACS+ command accounting explicitly logs `c.mason` executing `configure terminal` and adding the static route.",
          "actor-net-audit": "`NET-AUDIT-RO` is the ISE policy/group name assigned to the user, not the individual account username.",
          "actor-r-chen": "`r.chen` is not recorded as the account modifying the routing table in `rtr-core-02`.",
          "actor-svc-ise": "`svc_ise` does not appear in the command accounting log."
        },
        "missedGuidance": "Read `user=` in ev-3."
      },
      {
        "fieldId": "injected_route_prefix",
        "canonicalAnswer": "pfx-192-0-2-0-24",
        "optionExplanations": {
          "pfx-192-0-2-0-24": "The TACACS+ accounting and config alert show `ip route 192.0.2.0 255.255.255.0 10.99.9.254`, which is CIDR prefix `192.0.2.0/24`.",
          "pfx-10-99-9-0-24": "`10.99.9.254` was the next-hop gateway of the static route, not the destination prefix.",
          "pfx-10-30-1-0-24": "`10.30.1.77` was the client source IP of `c.mason`, not the injected destination prefix.",
          "pfx-0-0-0-0-0": "No default route `0.0.0.0/0` was injected by `c.mason`."
        },
        "missedGuidance": "Review ev-3 carefully to extract the exact IP address or CIDR prefix involved."
      },
      {
        "fieldId": "policy_fix",
        "canonicalAnswer": [
          "delete_wildcard_permit",
          "place_denies_first",
          "remove_malicious_route"
        ],
        "optionExplanations": {
          "delete_wildcard_permit": "Removing Rule 3 (`PERMIT *`) eliminates the catch-all allow that bypassed the read-only boundary.",
          "place_denies_first": "Because TACACS+ command sets are evaluated top-down on first match, explicit DENY rules must precede broad permits.",
          "remove_malicious_route": "The unauthorized `192.0.2.0/24` static route must be backed out and `c.mason` access revoked as part of containment.",
          "enable_unmatched_permit": "Setting `permitUnmatchedCommands=true` reintroduces a fail-open allow-all policy for read-only users.",
          "keep_priv15_shell": "Accounting only logs abuse after the fact; leaving `priv-lvl=15` with a wildcard permit fails to prevent unauthorized changes."
        },
        "missedGuidance": "Delete rule #3 wildcard permit, enforce deny-first order, and clean up the injected static route."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "matched_rule_order": "rule-3",
        "actor_username": "actor-c-mason",
        "injected_route_prefix": "pfx-192-0-2-0-24",
        "policy_fix": [
          "delete_wildcard_permit",
          "place_denies_first",
          "remove_malicious_route"
        ]
      },
      "incidentSummary": "Rule #3 (`PERMIT *`) inside ISE command set CMD_AUDIT_RO shadowed downstream DENY rules (#4/#5), allowing contractor `c.mason` at priv-lvl=15 to run `configure terminal` and inject a route for 192.0.2.0/24.",
      "rootCause": "TACACS+ command sets are evaluated top-down on first match. Granting `priv-lvl=15` alongside a wildcard `PERMIT *` before `DENY configure` effectively handed full admin rights to a read-only audit role.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "ISE Command Set CMD_AUDIT_RO",
          "finding": "Rule 3 permits command `*` before rules 4 and 5 deny `configure` and `reload`.",
          "supportsConclusion": "Wildcard shadows all lower deny statements."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "ISE TACACS+ Command Accounting",
          "finding": "configure terminal and ip route matched authz_rule=CMD_AUDIT_RO#3.",
          "supportsConclusion": "Proves exact rule abused."
        }
      ],
      "stepByStepWalkthrough": [
        "Inspect ev-3 to verify `configure terminal` matched `CMD_AUDIT_RO#3`.",
        "Check ev-2 rule #3 (`PERMIT *`) sitting above rule #4 (`DENY configure`).",
        "Remove rule #3, remove the static route to 192.0.2.0/24, and enforce strict allowlist-only command sets."
      ],
      "containmentSteps": [
        "Suspend `c.mason` and revert `ip route 192.0.2.0 255.255.255.0 10.99.9.254` on rtr-core-02."
      ],
      "remediationSteps": [
        "Delete rule #3 (`PERMIT *`) from CMD_AUDIT_RO; keep `permitUnmatchedCommands: false`.",
        "Where `priv-lvl=1` suffices, restrict shell profile `defaultPrivilege`/`maxPrivilege` to 1 instead of 15."
      ],
      "verificationSteps": [
        "Test `configure terminal` under `NET-AUDIT-RO` and verify TACACS+ rejects it at Command Authorization."
      ],
      "keyTakeaways": [
        "Avoid broad wildcard `PERMIT *` in TACACS+ command sets; use explicit allowlists with `permitUnmatchedCommands=false`.",
        "Combine least-privilege shell levels with command authorization."
      ],
      "mitreTechniques": [
        "T1078 - Valid Accounts",
        "T1098 - Account Manipulation"
      ],
      "references": [
        {
          "title": "Cisco ISE TACACS+ Command Sets Configuration Guide",
          "identifier": "ISE-CMD-SET"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-07",
    "incidentId": "INC-ACA-AAA-07",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 7,
    "title": "RADIUS vs TACACS+ Device Admin Gap & Overbroad AD Group Mapping",
    "difficulty": "Hard",
    "severity": "High",
    "environment": "Data Center Leaf Switches (RADIUS Device Admin)",
    "estimatedMinutes": 20,
    "tags": [
      "radius-vs-tacacs",
      "command-accounting",
      "ad-group-mapping",
      "privilege-escalation"
    ],
    "learningObjectives": [
      "Contrast RADIUS (session-level only, no per-command authz/acct) vs TACACS+ for infrastructure CLI admin",
      "Trace over-broad AD group mapping returning `shell:priv-lvl=15` via RADIUS",
      "Migrate network device CLI administration to TACACS+ with granular command accounting"
    ],
    "briefing": "A BGP session on data center leaf switch leaf-dc-07 dropped abruptly after a helpdesk user logged in over SSH. Management asks for the exact CLI commands entered—but the RADIUS server only logged session start/stop timestamps, and AD logs show the helpdesk user should never have received Level 15 CLI rights.",
    "objective": "Analyze the leaf switch AAA config, RADIUS NPS attribute policy, AD group memberships, and accounting logs to uncover why per-command audit is missing and how a helpdesk user received privilege 15.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "leaf-dc-07 Running AAA Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "leaf-dc-07",
        "content": "aaa new-model\naaa authentication login default group NPS_RAD local\naaa authorization exec default group NPS_RAD local\naaa accounting exec default start-stop group NPS_RAD\n!\nradius server NPS-01\n address ipv4 10.10.5.60 auth-port 1812 acct-port 1813"
      },
      {
        "id": "ev-2",
        "label": "NPS Network Policy Rules (nps-01)",
        "category": "AAA Policy",
        "formatHint": "json",
        "sourceDevice": "nps-01",
        "content": "{\n  \"policies\": [\n    {\n      \"order\": 1,\n      \"name\": \"Switch-Admin-Access\",\n      \"conditionGroup\": \"AD\\\\VPN-Support\",\n      \"protocol\": \"RADIUS\",\n      \"replyAttributes\": [\n        \"Cisco-AVPair = \\\"shell:priv-lvl=15\\\"\"\n      ]\n    },\n    {\n      \"order\": 2,\n      \"name\": \"NetOps-Core\",\n      \"conditionGroup\": \"AD\\\\NetOps-Admins\",\n      \"protocol\": \"RADIUS\",\n      \"replyAttributes\": [\n        \"Cisco-AVPair = \\\"shell:priv-lvl=15\\\"\"\n      ]\n    }\n  ]\n}"
      },
      {
        "id": "ev-3",
        "label": "RADIUS Accounting Record (nps-01)",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "nps-01",
        "timezone": "UTC",
        "content": "2026-12-11T10:04:01Z NPS_ACCT Acct-Status-Type=Start User-Name=\"h.gomez\" NAS-IP-Address=10.88.0.17 Matched-Policy=\"Switch-Admin-Access\"\n2026-12-11T10:06:44Z NPS_ACCT Acct-Status-Type=Stop  User-Name=\"h.gomez\" NAS-IP-Address=10.88.0.17 Acct-Session-Time=163"
      },
      {
        "id": "ev-4",
        "label": "leaf-dc-07 Syslog Configuration & BGP Alert",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "leaf-dc-07",
        "timezone": "UTC",
        "content": "2026-12-11T10:05:19Z leaf-dc-07 %BGP-5-ADJCHANGE: neighbor 10.88.255.1 Down User reset\n2026-12-11T10:06:40Z leaf-dc-07 %SYS-5-CONFIG_I: Configured from console by h.gomez on vty0 (10.18.4.50)"
      },
      {
        "id": "ev-5",
        "label": "Active Directory User Record (h.gomez)",
        "category": "Identity Context",
        "formatHint": "json",
        "sourceDevice": "dc-corp-01",
        "content": "{\n  \"sAMAccountName\": \"h.gomez\",\n  \"department\": \"Tier-1 Helpdesk\",\n  \"memberOf\": [\n    \"CN=Helpdesk-Tier1\",\n    \"CN=VPN-Support\"\n  ]\n}"
      }
    ],
    "topology": {
      "summary": "Data center leaf switch leaf-dc-07 authenticates administrative logins against NPS server nps-01.",
      "nodes": [
        {
          "id": "hd",
          "label": "Helpdesk Desktop",
          "type": "endpoint",
          "ipOrCidr": "10.18.4.50",
          "zone": "Corporate",
          "evidenceIds": [
            "ev-4"
          ]
        },
        {
          "id": "leaf",
          "label": "leaf-dc-07",
          "type": "switch",
          "ipOrCidr": "10.88.0.17",
          "zone": "Data Center",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "nps",
          "label": "nps-01",
          "type": "server",
          "ipOrCidr": "10.10.5.60",
          "zone": "Management",
          "role": "RADIUS Server",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        }
      ],
      "links": [
        {
          "from": "hd",
          "to": "leaf",
          "label": "SSH Admin",
          "protocol": "TCP/22"
        },
        {
          "from": "leaf",
          "to": "nps",
          "label": "RADIUS Auth/Acct",
          "protocol": "UDP/1812,1813"
        }
      ]
    },
    "hints": [
      "Check ev-2 + ev-5 to see why Tier-1 Helpdesk user `h.gomez` got `shell:priv-lvl=15`.",
      "RADIUS combines authentication and authorization into a single `Access-Accept` and lacks per-command authorization or per-command accounting.",
      "Migrate device CLI admin to TACACS+ (TCP/49) and remove `AD\\VPN-Support` from Switch-Admin-Access."
    ],
    "investigationFields": [
      {
        "id": "culprit_ad_group",
        "label": "Misconfigured AD Group Granting Switch Admin",
        "prompt": "Which Active Directory group in NPS policy granted `h.gomez` privilege 15?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "grp-vpn-support",
            "label": "VPN-Support"
          },
          {
            "id": "grp-netops-admins",
            "label": "NetOps-Admins"
          },
          {
            "id": "grp-helpdesk-ro",
            "label": "Helpdesk-RO"
          },
          {
            "id": "grp-domain-users",
            "label": "Domain-Users"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "missing_protocol",
        "label": "Required Device-Admin Protocol & Port",
        "prompt": "Which AAA protocol and port natively supports per-command authorization and per-command accounting for CLI management?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "proto-tcp-49",
            "label": "tcp/49 (TACACS+)"
          },
          {
            "id": "proto-udp-1812",
            "label": "udp/1812 (RADIUS Auth)"
          },
          {
            "id": "proto-udp-1813",
            "label": "udp/1813 (RADIUS Acct)"
          },
          {
            "id": "proto-udp-3799",
            "label": "udp/3799 (RADIUS CoA)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "audit_gap_reason",
        "label": "Why RADIUS Missed Exact CLI Commands",
        "prompt": "Why did nps-01 only log session Start/Stop times instead of each command entered?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "reason-radius-session-only",
            "label": "RADIUS only provides session-level accounting and lacks per-command authorization and accounting compared to TACACS+"
          },
          {
            "id": "reason-ntp-drift",
            "label": "NTP clock drift caused NPS to drop individual command packets"
          },
          {
            "id": "reason-udp-blocked",
            "label": "A firewall blocked UDP/1813 so no accounting records reached NPS"
          },
          {
            "id": "reason-priv1-limit",
            "label": "Cisco IOS-XE disables command logging whenever privilege level 15 is assigned"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Remediation Plan",
        "prompt": "Select all required fixes across NPS/ISE, AD, and leaf-dc-07.",
        "type": "multi_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "remove_vpn_support_policy",
            "label": "Remove the misconfigured support AD group from Switch-Admin-Access so only NetOps-Admins receive switch access"
          },
          {
            "id": "migrate_to_tacacs",
            "label": "Migrate leaf-dc-07 CLI authentication, command authorization, and command accounting to TACACS+"
          },
          {
            "id": "audit_leaf_diff",
            "label": "Inspect leaf-dc-07 running-config archive to reverse unauthorized BGP/config changes"
          },
          {
            "id": "keep_radius_add_pap",
            "label": "Keep RADIUS UDP/1812 and switch authentication to PAP"
          },
          {
            "id": "disable_bgp_logging",
            "label": "Disable BGP syslog alerts to reduce noise during CLI sessions"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "culprit_ad_group",
        "canonicalAnswer": "grp-vpn-support",
        "optionExplanations": {
          "grp-vpn-support": "The NPS `Switch-Admin-Access` rule matched `VPN-Support`, of which `h.gomez` is a member, and returned `Cisco-AVPair shell:priv-lvl=15`.",
          "grp-netops-admins": "`h.gomez` is not a member of `NetOps-Admins`; that is the legitimate group that should retain switch admin access.",
          "grp-helpdesk-ro": "`Helpdesk-RO` did not match the privilege-15 NPS policy rule.",
          "grp-domain-users": "`Domain-Users` is not configured in the `Switch-Admin-Access` NPS policy condition."
        },
        "missedGuidance": "Compare ev-2 policy order #1 with ev-5 memberOf list."
      },
      {
        "fieldId": "missing_protocol",
        "canonicalAnswer": "proto-tcp-49",
        "optionExplanations": {
          "proto-tcp-49": "TACACS+ (`tcp/49`) separates Authentication, Authorization, and Accounting, supporting granular per-command CLI authorization and logging.",
          "proto-udp-1812": "RADIUS (`udp/1812`) combines authentication and initial authorization and cannot authorize individual CLI commands.",
          "proto-udp-1813": "RADIUS accounting (`udp/1813`) tracks session start/stop records rather than per-command CLI audit trails.",
          "proto-udp-3799": "UDP/3799 handles dynamic session disconnect/CoA rather than interactive per-command CLI authorization."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "audit_gap_reason",
        "canonicalAnswer": "reason-radius-session-only",
        "optionExplanations": {
          "reason-radius-session-only": "RADIUS is designed for network access sessions (Start/Stop/Interim) and does not natively inspect or log every CLI command entered.",
          "reason-ntp-drift": "Clock drift does not strip command-level records from RADIUS; the protocol itself lacks per-command accounting.",
          "reason-udp-blocked": "NPS did receive session Start/Stop records on UDP/1813, proving accounting traffic was not blocked.",
          "reason-priv1-limit": "IOS-XE supports full privilege-15 command accounting when paired with TACACS+."
        },
        "missedGuidance": "Contrast RADIUS session-only accounting with TACACS+ per-command authorization and accounting."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "remove_vpn_support_policy",
          "migrate_to_tacacs",
          "audit_leaf_diff"
        ],
        "optionExplanations": {
          "remove_vpn_support_policy": "Tightening the policy condition to `NetOps-Admins` eliminates unauthorized privilege-15 escalation by VPN support staff.",
          "migrate_to_tacacs": "Migrating CLI device administration to TACACS+ enables per-command authorization and full command audit logs.",
          "audit_leaf_diff": "Because `h.gomez` modified configuration and triggered a BGP alert, the running config must be diffed and restored.",
          "keep_radius_add_pap": "Switching to PAP over UDP/1812 neither adds command-level authorization nor improves credential security.",
          "disable_bgp_logging": "Suppressing BGP alerts hides unauthorized routing changes instead of remediating the root cause."
        },
        "missedGuidance": "Fix the AD group mapping, migrate device CLI admin to TACACS+, and diff leaf-dc-07 config."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "culprit_ad_group": "grp-vpn-support",
        "missing_protocol": "proto-tcp-49",
        "audit_gap_reason": "reason-radius-session-only",
        "remediation_actions": [
          "remove_vpn_support_policy",
          "migrate_to_tacacs",
          "audit_leaf_diff"
        ]
      },
      "incidentSummary": "NPS policy #1 mapped `AD\\VPN-Support` to `shell:priv-lvl=15` over RADIUS, allowing Tier-1 helpdesk user `h.gomez` to alter BGP on leaf-dc-07 with zero per-command audit visibility.",
      "rootCause": "Two design errors combined: (1) over-broad NPS policy matching `VPN-Support` for switch admin privileges; (2) using RADIUS instead of TACACS+ for CLI device administration, losing command-level authorization and accounting.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "NPS Policy Rules",
          "finding": "Switch-Admin-Access matches AD\\VPN-Support and returns priv-lvl=15.",
          "supportsConclusion": "Explains why helpdesk got Level 15."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "RADIUS Accounting Record",
          "finding": "Only Start and Stop packets logged; zero commands captured.",
          "supportsConclusion": "Demonstrates inherent RADIUS device-admin audit gap."
        }
      ],
      "stepByStepWalkthrough": [
        "Match h.gomez AD group `VPN-Support` (ev-5) to Switch-Admin-Access (ev-2).",
        "Verify RADIUS accounting (ev-3) captured only session start/stop despite BGP reset and `%SYS-5-CONFIG_I` (ev-4).",
        "Migrate device CLI AAA to TACACS+ (tcp/49) with `aaa authorization commands 15` and `aaa accounting commands 15`, and remove `VPN-Support`."
      ],
      "containmentSteps": [
        "Disable Switch-Admin-Access on nps-01 immediately and check config rollback diff on leaf-dc-07."
      ],
      "remediationSteps": [
        "Use TACACS+ (TCP/49) for network device CLI AAA (separate AuthN/AuthZ/Acct + per-command control).",
        "Reserve RADIUS/RadSec for network access (802.1X / VPN / Wi-Fi)."
      ],
      "verificationSteps": [
        "Test `h.gomez` SSH to leaf-dc-07 and verify Access-Reject; verify `NetOps-Admins` CLI commands appear individually in TACACS+ accounting."
      ],
      "keyTakeaways": [
        "Use TACACS+ for device administration and RADIUS/RadSec for network access control.",
        "Regularly audit NPS/ISE group-to-privilege mappings against least-privilege RBAC."
      ],
      "mitreTechniques": [
        "T1078 - Valid Accounts",
        "T1562 - Impair Defenses"
      ],
      "references": [
        {
          "title": "RFC 8907 — Terminal Access Controller Access-Control System Plus (TACACS+)",
          "identifier": "RFC-8907"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-08",
    "incidentId": "INC-ACA-AAA-08",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 8,
    "title": "Legacy UDP RADIUS Integrity Attack & Management-Segment MITM",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Legacy VPN Concentrator & FreeRADIUS Infrastructure",
    "estimatedMinutes": 25,
    "tags": [
      "radius",
      "md5-collision",
      "integrity-protection",
      "radsec"
    ],
    "learningObjectives": [
      "Identify BlastRADIUS exploitation indicators on UDP/1812 MD5 RADIUS packets",
      "Spot missing RADIUS response integrity attributes (Attribute 80) and missing `Proxy-State` enforcement",
      "Remediate via RadSec (TLS) and strict `require_message_authenticator` enforcement"
    ],
    "briefing": "SOC flagged an unauthorized administrator session on VPN gateway vpn-gw-01 under username `guest_temp` that somehow received `Filter-Id = \"FULL_CORP_ADMIN\"`. FreeRADIUS logs confirm `guest_temp` is actually a failed/rejected guest profile—raising suspicion of on-path UDP RADIUS Response-Authenticator forgery.",
    "objective": "Analyze the FreeRADIUS configuration, VPN client config, PCAP telemetry, and on-path ARP/mirror alert to uncover how a non-admin account was promoted to admin via RADIUS forgery.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "vpn-gw-01 RADIUS Client Stanza",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "vpn-gw-01",
        "content": "aaa-server RADIUS_CORP protocol radius\n host 10.10.5.65 port 1812\n transport udp\n send-message-authenticator false\n require-message-authenticator false"
      },
      {
        "id": "ev-2",
        "label": "FreeRADIUS clients.conf & policy (radius-02)",
        "category": "AAA Policy",
        "formatHint": "config",
        "sourceDevice": "radius-02",
        "content": "client vpn-gw-01 {\n  ipaddr = 10.10.2.90\n  proto = udp\n  require_message_authenticator = no\n  limit_proxy_state = no\n}"
      },
      {
        "id": "ev-3",
        "label": "Management Segment PCAP Decode (10.10.2.90 <-> 10.10.5.65)",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-mgmt-02",
        "content": "Frame 810: 10.10.2.90:49102 -> 10.10.5.65:1812 RADIUS Access-Request(1) id=0x7f User-Name=\"guest_temp\" Proxy-State=0x.. (0x50 bytes, NO Message-Authenticator(80))\nFrame 811: 10.10.5.65:1812 -> 10.10.2.90:49102 RADIUS Access-Reject(3) id=0x7f [Intercepted/Dropped by on-path host]\nFrame 812: 10.10.5.65:1812 -> 10.10.2.90:49102 RADIUS Access-Accept(2) id=0x7f Filter-Id=\"FULL_CORP_ADMIN\" [Forged MD5 chosen-prefix collision Response-Authenticator; NO Message-Authenticator(80)]"
      },
      {
        "id": "ev-4",
        "label": "radius-02 Authentication Audit Log",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "radius-02",
        "timezone": "UTC",
        "content": "2026-12-11T14:22:01Z radius-02 Auth: (810) Login incorrect (Invalid password): [guest_temp] (from client vpn-gw-01 port 0)\n2026-12-11T14:22:01Z radius-02 NOTE: Sent Access-Reject(3) to 10.10.2.90; NEVER sent Access-Accept."
      },
      {
        "id": "ev-5",
        "label": "Management VLAN ARP Inspection Alert",
        "category": "IDS Alert",
        "formatHint": "syslog",
        "sourceDevice": "sw-mgmt-01",
        "timezone": "UTC",
        "content": "2026-12-11T14:21:55Z sw-mgmt-01 %DAI-4-PACKET_LOG: Anomalous ARP spoofing observed from host 10.10.2.48 claiming 10.10.5.65 on vlan 105"
      },
      {
        "id": "ev-6",
        "label": "vpn-gw-01 Session Table",
        "category": "State Table",
        "formatHint": "syslog",
        "sourceDevice": "vpn-gw-01",
        "timezone": "UTC",
        "content": "2026-12-11T14:22:02Z vpn-gw-01 %VPN-5-AUTH_SUCCESS: user=\"guest_temp\" policy=\"FULL_CORP_ADMIN\" src=192.0.2.150"
      }
    ],
    "topology": {
      "summary": "VPN gateway vpn-gw-01 and RADIUS server radius-02 share management VLAN 105 alongside administrative hosts.",
      "nodes": [
        {
          "id": "vpn",
          "label": "vpn-gw-01",
          "type": "firewall",
          "ipOrCidr": "10.10.2.90",
          "zone": "DMZ/Mgmt",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-6"
          ]
        },
        {
          "id": "mitm",
          "label": "Mgmt Host 10.10.2.48",
          "type": "endpoint",
          "ipOrCidr": "10.10.2.48",
          "zone": "Mgmt VLAN",
          "evidenceIds": [
            "ev-3",
            "ev-5"
          ]
        },
        {
          "id": "rad",
          "label": "radius-02",
          "type": "server",
          "ipOrCidr": "10.10.5.65",
          "zone": "Security Infra",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-4"
          ]
        }
      ],
      "links": [
        {
          "from": "vpn",
          "to": "mitm",
          "label": "VLAN 105 L2 Segment",
          "protocol": "UDP/1812"
        },
        {
          "from": "mitm",
          "to": "rad",
          "label": "Intercepted RADIUS",
          "protocol": "UDP/1812"
        }
      ]
    },
    "hints": [
      "Notice ev-4 says radius-02 actually returned Access-Reject, yet ev-6 shows vpn-gw-01 accepted `guest_temp` with `FULL_CORP_ADMIN`.",
      "Look at ev-1, ev-2, and ev-3: `require_message_authenticator` is disabled on both client and server, and `Access-Request` lacks Attribute 80 (`Message-Authenticator`), enabling BlastRADIUS (CVE-2024-3596) MD5 collision forgery.",
      "Enable RadSec (TLS over TCP/2083) AND set `require_message_authenticator = yes` + `limit_proxy_state = yes` + DAI ARP protection."
    ],
    "investigationFields": [
      {
        "id": "vulnerability_cve",
        "label": "RADIUS Cryptographic Vulnerability / Attack Name",
        "prompt": "Select the CVE ID associated with the UDP RADIUS MD5 Response-Authenticator forgery attack.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cve-2024-3596",
            "label": "CVE-2024-3596 (Blast-RADIUS)"
          },
          {
            "id": "cve-2023-20198",
            "label": "CVE-2023-20198 (IOS-XE WebUI)"
          },
          {
            "id": "cve-2024-3094",
            "label": "CVE-2024-3094 (XZ Utils Backdoor)"
          },
          {
            "id": "cve-2021-44228",
            "label": "CVE-2021-44228 (Log4Shell)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "missing_attribute",
        "label": "Missing Integrity Attribute in Requests/Responses",
        "prompt": "Which RADIUS attribute prevents MD5 chosen-prefix Response-Authenticator forgery when required?",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "attr-message-authenticator",
            "label": "Message-Authenticator (Attribute 80)"
          },
          {
            "id": "attr-proxy-state",
            "label": "Proxy-State (Attribute 33)"
          },
          {
            "id": "attr-session-timeout",
            "label": "Session-Timeout (Attribute 27)"
          },
          {
            "id": "attr-nas-identifier",
            "label": "NAS-Identifier (Attribute 32)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "mitm_host_ip",
        "label": "On-Path ARP Spoofing Host IP",
        "prompt": "Identify the internal host performing the MITM interception on VLAN 105.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "mitm-10-10-2-48",
            "label": "10.10.2.48"
          },
          {
            "id": "mitm-10-10-2-90",
            "label": "10.10.2.90"
          },
          {
            "id": "mitm-10-10-5-65",
            "label": "10.10.5.65"
          },
          {
            "id": "mitm-192-0-2-150",
            "label": "192.0.2.150"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "mitm_mechanism",
        "label": "How Access-Reject Became Access-Accept",
        "prompt": "Select the accurate technical description of the exploit observed.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "blastradius_md5_collision",
            "label": "On-path MITM exploited missing response integrity protection via MD5 chosen-prefix collision to forge Access-Accept from Access-Reject"
          },
          {
            "id": "shared_secret_bruteforce",
            "label": "Client cracked PAP User-Password locally using radius123"
          },
          {
            "id": "coa_spoofing",
            "label": "Attacker sent a CoA-Request on UDP/3799"
          },
          {
            "id": "dns_cache_poisoning",
            "label": "DNS cache poisoning redirected radius-02 hostname"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_actions",
        "label": "Remediation Controls",
        "prompt": "Select all controls needed to remediate this UDP RADIUS vulnerability and contain the management-segment interception.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "migrate_radsec",
            "label": "Migrate RADIUS transport from UDP/1812 to RadSec (TLS over TCP/2083)"
          },
          {
            "id": "enforce_msg_auth",
            "label": "Patch and enforce require_message_authenticator=yes and limit_proxy_state=yes on both NAS and server"
          },
          {
            "id": "contain_mitm_and_dai",
            "label": "Isolate the ARP-spoofing host, enforce DAI on VLAN 105, and kill guest_temp VPN session"
          },
          {
            "id": "disable_msg_auth_everywhere",
            "label": "Keep require_message_authenticator=no for performance"
          },
          {
            "id": "increase_proxy_state",
            "label": "Allow unlimited Proxy-State attributes to handle retries"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "vulnerability_cve",
        "canonicalAnswer": "cve-2024-3596",
        "optionExplanations": {
          "cve-2024-3596": "CVE-2024-3596 (Blast-RADIUS) exploits MD5 chosen-prefix collisions against UDP RADIUS Response-Authenticator when `Message-Authenticator` is not enforced.",
          "cve-2023-20198": "CVE-2023-20198 is an IOS-XE HTTP WebUI privilege escalation vulnerability, unrelated to RADIUS protocol forgery.",
          "cve-2024-3094": "CVE-2024-3094 affects XZ Utils/OpenSSH libraries, not RADIUS UDP authentication.",
          "cve-2021-44228": "CVE-2021-44228 is a Java Log4j JNDI injection vulnerability, not a RADIUS cryptographic flaw."
        },
        "missedGuidance": "Re-examine the evidence artifacts to identify the exact technical indicator, setting, or value documented in the telemetry."
      },
      {
        "fieldId": "missing_attribute",
        "canonicalAnswer": "attr-message-authenticator",
        "optionExplanations": {
          "attr-message-authenticator": "Attribute 80 (`Message-Authenticator`) uses HMAC-MD5 over the entire packet, neutralizing chosen-prefix Response-Authenticator forgery.",
          "attr-proxy-state": "`Proxy-State` attributes are actually abused by the attacker as padding to construct the MD5 collision block.",
          "attr-session-timeout": "`Session-Timeout` only specifies session duration and provides no cryptographic packet integrity.",
          "attr-nas-identifier": "`NAS-Identifier` carries a plaintext NAS name string and does not authenticate packet contents."
        },
        "missedGuidance": "Check the missing attribute noted in ev-1, ev-2, and ev-3."
      },
      {
        "fieldId": "mitm_host_ip",
        "canonicalAnswer": "mitm-10-10-2-48",
        "optionExplanations": {
          "mitm-10-10-2-48": "The VLAN 105 ARP inspection alert identifies `10.10.2.48` spoofing ARP bindings between the VPN gateway and RADIUS server.",
          "mitm-10-10-2-90": "`10.10.2.90` is `vpn-gw-01`, the legitimate RADIUS client being intercepted.",
          "mitm-10-10-5-65": "`10.10.5.65` is `radius-02`, the legitimate FreeRADIUS server.",
          "mitm-192-0-2-150": "`192.0.2.150` is the remote external IP of the `guest_temp` VPN client."
        },
        "missedGuidance": "Read the ARP spoofing host IP in ev-5."
      },
      {
        "fieldId": "mitm_mechanism",
        "canonicalAnswer": "blastradius_md5_collision",
        "optionExplanations": {
          "blastradius_md5_collision": "With `require_message_authenticator=no`, the on-path ARP MITM appended `Proxy-State` blocks to collide MD5 and turn `Access-Reject` into `Access-Accept`.",
          "shared_secret_bruteforce": "The server actually returned `Access-Reject`, and the attacker forged the response without cracking the shared secret.",
          "coa_spoofing": "No UDP/3799 CoA packet was involved; the forged packet was an `Access-Accept` reply on UDP/1812.",
          "dns_cache_poisoning": "Interception occurred via Layer 2 ARP spoofing on VLAN 105, not DNS redirection."
        },
        "missedGuidance": "Correlate ARP MITM (ev-5), missing Message-Authenticator (ev-3), and Access-Reject vs Access-Accept (ev-4)."
      },
      {
        "fieldId": "remediation_actions",
        "canonicalAnswer": [
          "migrate_radsec",
          "enforce_msg_auth",
          "contain_mitm_and_dai"
        ],
        "optionExplanations": {
          "migrate_radsec": "RadSec wraps RADIUS inside TLS over TCP/2083, completely eliminating legacy UDP MD5 forgery risk.",
          "enforce_msg_auth": "Requiring HMAC-MD5 `Message-Authenticator` and restricting `Proxy-State` directly mitigates CVE-2024-3596 on UDP RADIUS.",
          "contain_mitm_and_dai": "Isolating `10.10.2.48`, terminating the forged `guest_temp` session, and enabling Dynamic ARP Inspection stops active MITM.",
          "disable_msg_auth_everywhere": "Leaving `require_message_authenticator=no` keeps the RADIUS deployment exploitable.",
          "increase_proxy_state": "Allowing arbitrary `Proxy-State` attributes actively facilitates Blast-RADIUS collision padding."
        },
        "missedGuidance": "Enforce RadSec, require Message-Authenticator + limit_proxy_state, and contain 10.10.2.48 + DAI."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "vulnerability_cve": "cve-2024-3596",
        "missing_attribute": "attr-message-authenticator",
        "mitm_host_ip": "mitm-10-10-2-48",
        "mitm_mechanism": "blastradius_md5_collision",
        "remediation_actions": [
          "migrate_radsec",
          "enforce_msg_auth",
          "contain_mitm_and_dai"
        ]
      },
      "incidentSummary": "Host 10.10.2.48 executed an ARP-spoofed BlastRADIUS (CVE-2024-3596) MITM attack on UDP/1812, turning a legitimate FreeRADIUS Access-Reject for `guest_temp` into a forged Access-Accept granting `FULL_CORP_ADMIN`.",
      "rootCause": "Unencrypted UDP/1812 RADIUS relies on MD5 Response-Authenticator without HMAC-MD5 `Message-Authenticator` (Attribute 80). Disabling `require_message_authenticator` on both vpn-gw-01 and radius-02 left the link vulnerable to MD5 chosen-prefix collision attacks.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "vpn-gw-01 Config",
          "finding": "Uses UDP/1812 with send-message-authenticator false and require-message-authenticator false.",
          "supportsConclusion": "Disables integrity protection against forgery."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "PCAP Decode",
          "finding": "Access-Request lacks Attr 80; server Access-Reject dropped while forged Access-Accept injected FULL_CORP_ADMIN.",
          "supportsConclusion": "Signature of BlastRADIUS response forgery."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "DAI Alert",
          "finding": "10.10.2.48 spoofed ARP for radius-02 on VLAN 105.",
          "supportsConclusion": "Identifies the exact on-path attacker."
        }
      ],
      "stepByStepWalkthrough": [
        "Compare ev-4 (radius-02 sent Access-Reject) with ev-6 (vpn-gw-01 granted FULL_CORP_ADMIN).",
        "Spot ARP spoofing from 10.10.2.48 in ev-5 establishing the MITM position.",
        "Confirm missing Message-Authenticator (ev-1/ev-2/ev-3) enabled CVE-2024-3596 BlastRADIUS.",
        "Upgrade to RadSec (TCP/2083) and enforce `require_message_authenticator` + `limit_proxy_state`."
      ],
      "containmentSteps": [
        "Terminate `guest_temp` VPN session from 192.0.2.150 and shut down port hosting 10.10.2.48."
      ],
      "remediationSteps": [
        "Enable RadSec (TLS over TCP/2083) between vpn-gw-01 and radius-02.",
        "If UDP RADIUS persists temporarily, patch both NAS and FreeRADIUS and require `Message-Authenticator` + `limit_proxy_state`.",
        "Enable Dynamic ARP Inspection (DAI) with DHCP snooping on VLAN 105."
      ],
      "verificationSteps": [
        "Verify FreeRADIUS drops any UDP/1812 Access-Request missing Message-Authenticator and confirms TLS session on tcp/2083."
      ],
      "keyTakeaways": [
        "MD5-based UDP RADIUS without Message-Authenticator is cryptographically broken against MITM attackers.",
        "RadSec (TCP/2083) eliminates MD5 transport exposure entirely."
      ],
      "mitreTechniques": [
        "T1557.002 - Adversary-in-the-Middle: ARP Cache Poisoning",
        "T1556 - Modify Authentication Process"
      ],
      "references": [
        {
          "title": "CVE-2024-3596 (BlastRADIUS) Security Advisory & RFC Errata",
          "identifier": "CVE-2024-3596"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-09",
    "incidentId": "INC-ACA-AAA-09",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 9,
    "title": "TACACS+ Command Authorization Fail-Open Under Control-Plane Flood",
    "difficulty": "Hard",
    "severity": "Critical",
    "environment": "Data Center Aggregation Router (IOS-XE)",
    "estimatedMinutes": 25,
    "tags": [
      "tacacs+",
      "authorization-fallback",
      "fail-open",
      "control-plane-dos"
    ],
    "learningObjectives": [
      "Understand the security danger of fail-open fallback methods inside `aaa authorization commands`",
      "Correlate targeted TACACS+ reachability exhaustion with low-privilege CLI command execution",
      "Remove fail-open authorization fallback methods and enforce safe local or explicit deny behavior"
    ],
    "briefing": "Monitoring indicates read-only operator `ops_view` (authenticated earlier at privilege 15 with strict command set) dumped running configs and cleared IPSec SAs on rtr-agg-01 at 21:14 UTC. Oddly, TACACS+ server `10.10.5.50` reported brief connection saturation right at 21:13:55 UTC.",
    "objective": "Inspect the router AAA config, TACACS+ health telemetry, CoPP/syslog records, and CLI accounting gap to trace how server timeout triggered a fail-open command authorization bypass.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "rtr-agg-01 AAA Configuration",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "rtr-agg-01",
        "content": "aaa new-model\naaa group server tacacs+ TAC_DC\n server name ISE-TAC-01\n!\naaa authentication login VTY_IN group TAC_DC local\naaa authorization exec VTY_EXEC group TAC_DC local\naaa authorization commands 15 VTY_CMD group TAC_DC if-authenticated\naaa accounting commands 15 VTY_ACCT start-stop group TAC_DC\n!\nline vty 0 4\n authorization commands 15 VTY_CMD\n accounting commands 15 VTY_ACCT\n login authentication VTY_IN\n authorization exec VTY_EXEC"
      },
      {
        "id": "ev-2",
        "label": "ISE-TAC-01 Policy for ops_view",
        "category": "AAA Policy",
        "formatHint": "json",
        "sourceDevice": "ise-tac-01",
        "content": "{\n  \"user\": \"ops_view\",\n  \"shellPriv\": 15,\n  \"commandSet\": \"RO_SHOW_ONLY\",\n  \"permittedCommands\": [\n    \"show interface*\",\n    \"show ip bgp summary\"\n  ],\n  \"deniedCommands\": [\n    \"show running-config*\",\n    \"clear crypto*\",\n    \"configure*\"\n  ]\n}"
      },
      {
        "id": "ev-3",
        "label": "Management Plane Telemetry & NetFlow (21:13 UTC)",
        "category": "Network Flow Log",
        "formatHint": "syslog",
        "sourceDevice": "fw-mgmt-01",
        "timezone": "UTC",
        "content": "2026-12-11T21:13:52Z fw-mgmt-01 ALERT TCP SYN/RST burst from 10.33.7.19 targeting 10.10.5.50:49 (18,500 pps)\n2026-12-11T21:13:56Z rtr-agg-01 %TACACS-3-CONN_FAIL: Connection to 10.10.5.50:49 timed out (no backup server in TAC_DC)"
      },
      {
        "id": "ev-4",
        "label": "rtr-agg-01 Local Syslog Archive & CLI Buffer (21:14 UTC)",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "rtr-agg-01",
        "timezone": "UTC",
        "content": "2026-12-11T21:10:02Z rtr-agg-01 %SEC_LOGIN-5-LOGIN_SUCCESS: [user: ops_view] [Source: 10.33.7.19]\n2026-12-11T21:14:03Z rtr-agg-01 %AAA-6-AUTHZ_IF_AUTH: TACACS group TAC_DC unreachable; method \"if-authenticated\" auto-permitted cmd=\"show running-config\" for user ops_view\n2026-12-11T21:14:15Z rtr-agg-01 %AAA-6-AUTHZ_IF_AUTH: method \"if-authenticated\" auto-permitted cmd=\"clear crypto sa\" for user ops_view\n2026-12-11T21:14:16Z rtr-agg-01 %CRYPTO-5-IPSEC_SA_DELETED: All IPsec SAs cleared by ops_view"
      },
      {
        "id": "ev-5",
        "label": "ise-tac-01 Command Accounting Gaps",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "ise-tac-01",
        "timezone": "UTC",
        "content": "2026-12-11T21:10:12Z ise-tac-01 PERMIT ops_view cmd=\"show ip bgp summary\"\n2026-12-11T21:13:55Z..21:14:30Z ise-tac-01 NOTE: 0 command accounting records received during TCP/49 exhaustion window."
      }
    ],
    "topology": {
      "summary": "Aggregation router rtr-agg-01 authenticates operator sessions via TACACS+ server ise-tac-01 across the management tier.",
      "nodes": [
        {
          "id": "ws",
          "label": "Operator Host 10.33.7.19",
          "type": "endpoint",
          "ipOrCidr": "10.33.7.19",
          "zone": "Operations",
          "evidenceIds": [
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "rtr",
          "label": "rtr-agg-01",
          "type": "router",
          "ipOrCidr": "10.99.0.10",
          "zone": "Aggregation",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-4"
          ]
        },
        {
          "id": "ise",
          "label": "ise-tac-01",
          "type": "server",
          "ipOrCidr": "10.10.5.50",
          "zone": "Management",
          "evidenceIds": [
            "ev-2",
            "ev-3",
            "ev-5"
          ]
        }
      ],
      "links": [
        {
          "from": "ws",
          "to": "rtr",
          "label": "Existing SSH Session",
          "protocol": "TCP/22"
        },
        {
          "from": "ws",
          "to": "ise",
          "label": "TCP/49 Management Traffic",
          "protocol": "TCP/49"
        },
        {
          "from": "rtr",
          "to": "ise",
          "label": "TACACS+ Group TAC_DC",
          "protocol": "TCP/49"
        }
      ]
    },
    "hints": [
      "Notice in ev-4 that `ops_view` logged in normally at 21:10:02 BEFORE the flood started at 21:13:52.",
      "Look at `aaa authorization commands 15 VTY_CMD group TAC_DC if-authenticated`: if TAC_DC stops answering, `if-authenticated` automatically PERMITS every command for any logged-in session!",
      "Notice also `TAC_DC` has only a single TACACS+ server (`ISE-TAC-01`), making it a single point of failure."
    ],
    "investigationFields": [
      {
        "id": "fail_open_keyword",
        "label": "Fail-Open AAA Authorization Method",
        "prompt": "Which AAA authorization fallback keyword auto-permitted commands when TAC_DC became unreachable?",
        "type": "single_select",
        "weight": 25,
        "required": true,
        "options": [
          {
            "id": "kw-if-authenticated",
            "label": "if-authenticated"
          },
          {
            "id": "kw-local",
            "label": "local"
          },
          {
            "id": "kw-enable",
            "label": "enable"
          },
          {
            "id": "kw-start-stop",
            "label": "start-stop"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "attacker_ip",
        "label": "Workstation Sourcing Both SSH & Flood",
        "prompt": "Identify the internal host IP flooding the AAA server over its management port.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "att-10-33-7-19",
            "label": "10.33.7.19"
          },
          {
            "id": "att-10-10-5-50",
            "label": "10.10.5.50"
          },
          {
            "id": "att-10-33-7-1",
            "label": "10.33.7.1"
          },
          {
            "id": "att-10-10-5-51",
            "label": "10.10.5.51"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "blocked_aaa_port",
        "label": "Targeted TACACS+ Service Port",
        "prompt": "Identify the protocol and port flooded at 21:13:52 UTC.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "port-tcp-49",
            "label": "tcp/49"
          },
          {
            "id": "port-udp-1812",
            "label": "udp/1812"
          },
          {
            "id": "port-tcp-22",
            "label": "tcp/22"
          },
          {
            "id": "port-udp-161",
            "label": "udp/161"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "safe_cmd_authz",
        "label": "Safe IOS-XE Command Authorization Line",
        "prompt": "Select the safest TACACS+ command authorization configuration to replace the fail-open fallback on rtr-agg-01.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "cmd-authz-local",
            "label": "aaa authorization commands 15 VTY_CMD group TAC_DC local"
          },
          {
            "id": "cmd-authz-if-auth",
            "label": "aaa authorization commands 15 VTY_CMD group TAC_DC if-authenticated"
          },
          {
            "id": "cmd-authz-none",
            "label": "aaa authorization commands 15 VTY_CMD none"
          },
          {
            "id": "cmd-no-authz",
            "label": "no aaa authorization commands 15 VTY_CMD"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "hardening_measures",
        "label": "Resilience & Security Fixes",
        "prompt": "Select all architectural and control-plane measures needed to prevent AAA DoS-to-fail-open escalation.",
        "type": "multi_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "remove_if_auth",
            "label": "Remove the fail-open authorization fallback keyword from VTY_CMD and use group TAC_DC local (with local priv-15 limited)"
          },
          {
            "id": "add_redundant_tacacs",
            "label": "Add a secondary TACACS+ server (ISE-TAC-02) to server group TAC_DC"
          },
          {
            "id": "acl_tacacs_plane",
            "label": "Restrict TACACS+ management access to 10.10.5.50 strictly to network NAD IP addresses via management ACL"
          },
          {
            "id": "grant_ro_no_authz",
            "label": "Disable command authorization on VTY lines entirely"
          },
          {
            "id": "expose_tacacs_workstations",
            "label": "Allow all user workstation subnets to connect to tcp/49 on ISE-TAC-01"
          }
        ],
        "expectedSelectionCount": 3
      }
    ],
    "gradingRules": [
      {
        "fieldId": "fail_open_keyword",
        "canonicalAnswer": "kw-if-authenticated",
        "optionExplanations": {
          "kw-if-authenticated": "`if-authenticated` succeeds automatically whenever the prior TACACS+ group times out for an already-authenticated user, failing open.",
          "kw-local": "`local` checks the local user privilege database rather than unconditionally allowing all level-15 commands.",
          "kw-enable": "`enable` is an authentication method for enable passwords, not the fail-open command authorization keyword here.",
          "kw-start-stop": "`start-stop` is an accounting trigger keyword, not an authorization fallback method."
        },
        "missedGuidance": "Check the final token on `aaa authorization commands 15 VTY_CMD` in ev-1 and ev-4."
      },
      {
        "fieldId": "attacker_ip",
        "canonicalAnswer": "att-10-33-7-19",
        "optionExplanations": {
          "att-10-33-7-19": "NetFlow and SSH logs correlate `10.33.7.19` as both the `ops_view` SSH client and the source of the TCP/49 flood against `10.10.5.50`.",
          "att-10-10-5-50": "`10.10.5.50` is the targeted TACACS+ server (`ISE-TAC-01`), not the flood source.",
          "att-10-33-7-1": "`10.33.7.1` does not appear as the flood source in management plane NetFlow.",
          "att-10-10-5-51": "`10.10.5.51` is not recorded as the attacking workstation."
        },
        "missedGuidance": "Read the source IP in ev-3 and ev-4."
      },
      {
        "fieldId": "blocked_aaa_port",
        "canonicalAnswer": "port-tcp-49",
        "optionExplanations": {
          "port-tcp-49": "Management NetFlow shows a high-rate SYN/connection flood targeting TACACS+ on `tcp/49` at `10.10.5.50`.",
          "port-udp-1812": "UDP/1812 is RADIUS authentication; `rtr-agg-01` relies on TACACS+ over TCP/49.",
          "port-tcp-22": "SSH (`tcp/22`) was the normal session channel used by `ops_view`, not the flooded AAA server port.",
          "port-udp-161": "SNMP (`udp/161`) was not targeted in the 21:13:52 UTC flood."
        },
        "missedGuidance": "Re-examine the evidence artifacts and specify both the transport protocol and port number (e.g., tcp/<port> or udp/<port>)."
      },
      {
        "fieldId": "safe_cmd_authz",
        "canonicalAnswer": "cmd-authz-local",
        "optionExplanations": {
          "cmd-authz-local": "Using `group TAC_DC local` fails closed against local privilege constraints instead of granting unrestricted level-15 commands when TACACS+ is unreachable.",
          "cmd-authz-if-auth": "Retaining `if-authenticated` leaves the router open to the exact DoS-to-fail-open escalation.",
          "cmd-authz-none": "Setting authorization to `none` permanently disables level-15 command authorization even when TACACS+ is healthy.",
          "cmd-no-authz": "Removing the command authorization list altogether eliminates command-level enforcement."
        },
        "missedGuidance": "Replace `if-authenticated` with `local` (or strict fail-closed `group TAC_DC`) on VTY_CMD."
      },
      {
        "fieldId": "hardening_measures",
        "canonicalAnswer": [
          "remove_if_auth",
          "add_redundant_tacacs",
          "acl_tacacs_plane"
        ],
        "optionExplanations": {
          "remove_if_auth": "Eliminating `if-authenticated` ensures a TACACS+ outage cannot grant low-privilege sessions full level-15 command access.",
          "add_redundant_tacacs": "A redundant TACACS+ server in `TAC_DC` prevents single-node exhaustion from triggering fallback.",
          "acl_tacacs_plane": "Blocking workstation subnets like `10.33.7.19` from reaching `10.10.5.50:49` prevents user-initiated AAA DoS.",
          "grant_ro_no_authz": "Disabling command authorization removes all command restrictions permanently.",
          "expose_tacacs_workstations": "User workstations have no legitimate reason to speak TACACS+ directly to ISE; only NAD loopbacks should reach `tcp/49`."
        },
        "missedGuidance": "Eliminate if-authenticated, add TACACS+ server redundancy, and restrict tcp/49 strictly to authorized NADs."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "fail_open_keyword": "kw-if-authenticated",
        "attacker_ip": "att-10-33-7-19",
        "blocked_aaa_port": "port-tcp-49",
        "safe_cmd_authz": "cmd-authz-local",
        "hardening_measures": [
          "remove_if_auth",
          "add_redundant_tacacs",
          "acl_tacacs_plane"
        ]
      },
      "incidentSummary": "An already-authenticated user (`ops_view` at 10.33.7.19) flooded the sole TACACS+ server 10.10.5.50:49, triggering `if-authenticated` fail-open on rtr-agg-01 to dump running-config and clear IPsec SAs.",
      "rootCause": "`if-authenticated` bypasses command authorization checks whenever the AAA server group becomes unreachable, granting unrestricted privilege-15 command execution to any previously authenticated session.",
      "supportingEvidence": [
        {
          "artifactId": "ev-1",
          "artifactLabel": "rtr-agg-01 AAA Config",
          "finding": "VTY_CMD uses `group TAC_DC if-authenticated` with only one server in TAC_DC.",
          "supportsConclusion": "Creates a DoS-to-privilege-escalation path."
        },
        {
          "artifactId": "ev-3",
          "artifactLabel": "Management Telemetry",
          "finding": "18,500 pps flood from 10.33.7.19 to 10.10.5.50:49 caused TACACS+ timeout.",
          "supportsConclusion": "Shows intentional AAA exhaustion."
        },
        {
          "artifactId": "ev-4",
          "artifactLabel": "rtr-agg-01 Syslog",
          "finding": "if-authenticated auto-permitted `show running-config` and `clear crypto sa`.",
          "supportsConclusion": "Proves exact fail-open mechanism."
        }
      ],
      "stepByStepWalkthrough": [
        "Note `ops_view` held a `priv-lvl=15` shell gated ONLY by `RO_SHOW_ONLY` command authorization (ev-2).",
        "Correlate the 21:13:52 TCP/49 flood from 10.33.7.19 (ev-3) with the 21:14:03 `%AAA-6-AUTHZ_IF_AUTH` logs (ev-4).",
        "Remove `if-authenticated`, add redundant TACACS+ servers, restrict TCP/49 reachability to NADs only, and assign low `shellPriv` to read-only roles."
      ],
      "containmentSteps": [
        "Revoke `ops_view`, rotate all secrets exposed in `show running-config`, and block 10.33.7.19 from management planes."
      ],
      "remediationSteps": [
        "Replace `if-authenticated` with `local` (with read-only/minimal local privileges) or fail-closed `group TAC_DC`.",
        "Deploy multiple geographically/rack-diverse TACACS+ servers and protect tcp/49 with strict management firewall rules."
      ],
      "verificationSteps": [
        "Simulate primary TACACS+ disconnect in lab and verify denied CLI commands remain blocked."
      ],
      "keyTakeaways": [
        "Never pair high shell privilege (`priv-lvl=15`) + `if-authenticated` for read-only accounts.",
        "AAA infrastructure must be isolated from user/operator networks via management ACLs."
      ],
      "mitreTechniques": [
        "T1498 - Network Denial of Service",
        "T1548 - Abuse Elevation Control Mechanism"
      ],
      "references": [
        {
          "title": "Cisco IOS-XE AAA Authorization Command Authorization Failover",
          "identifier": "CISCO-AAA-IFAUTH"
        }
      ]
    },
    "contentVersion": "3.0"
  },
  {
    "challengeId": "aaa-10",
    "incidentId": "INC-ACA-AAA-10",
    "topicSlug": "aaa-tacacs-radius",
    "orderInTopic": 10,
    "title": "Multi-Stage Enterprise AAA Compromise: RadSec Downgrade, CoA Hijack & Local Secret Leak",
    "difficulty": "Expert",
    "severity": "Critical",
    "environment": "Multi-Campus Enterprise AAA (ISE + Edge Switches + Core Routers)",
    "estimatedMinutes": 30,
    "tags": [
      "radsec-downgrade",
      "password-obfuscation",
      "radius-coa",
      "tacacs-fallback"
    ],
    "learningObjectives": [
      "Trace an enterprise AAA intrusion spanning RadSec-to-UDP fallback, reversible local credentials, and unauthorized CoA override",
      "Distinguish genuine certificate expiration outages from malicious bypass behavior",
      "Synthesize an end-to-end AAA recovery plan restoring cryptographic secrets, RadSec TLS trust, and strict CoA allowlists"
    ],
    "briefing": "At 04:00 UTC, an attacker pivoted from a building IoT/guest segment (`10.55.20.0/24`) onto core switch `sw-core-05`, extracted local break-glass configurations, and escalated network access across multiple switches. Security logs show `ise-node-02` had an expired RadSec certificate earlier in the night, triggering unexpected fallback policies across the campus.",
    "objective": "Correlate all 8 artifacts—spanning RadSec daemon logs, switch AAA and local credential configs, CoA logs, ISE policies, packet captures, and NTP telemetry—to reconstruct all three AAA weaknesses and specify complete remediation.",
    "evidence": [
      {
        "id": "ev-1",
        "label": "sw-core-05 Running AAA & Local Credential Config",
        "category": "Device Configuration",
        "formatHint": "config",
        "sourceDevice": "sw-core-05",
        "content": "aaa new-model\naaa authentication login VTY_AUTH group TAC_CORE local\naaa server radius dynamic-author\n client 10.10.5.71 server-key 6 X98aKp20Lm\n client 10.55.20.0/24 server-key 0 campusTest26\n!\nusername emerg_ops privilege 15 password 7 094F471A1A0A\n!\nradius server ISE-RADSEC-02\n address ipv4 10.10.5.72 auth-port 2083 acct-port 2083\n radsec\n  fallback-udp auth-port 1812 acct-port 1813 key 0 LegacyFallback26"
      },
      {
        "id": "ev-2",
        "label": "ise-node-02 RadSec Daemon Log",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "ise-node-02",
        "timezone": "UTC",
        "content": "2026-12-12T03:45:00Z ise-node-02 RADSEC_TLS_ERR: Server certificate CN=ise-node-02.corp.internal expired at 2026-12-12T03:44:59Z\n2026-12-12T03:45:04Z ise-node-02 INFO: NAS 10.55.0.5 (sw-core-05) fell back to UDP/1812 legacy listener."
      },
      {
        "id": "ev-3",
        "label": "Management Segment Capture Summary (03:47 UTC)",
        "category": "PCAP Summary",
        "formatHint": "pcap",
        "sourceDevice": "tap-campus-01",
        "content": "Frame 1204: 10.55.0.5 -> 10.10.5.72:1812 UDP RADIUS Access-Request User-Name=\"svc_netmon\" (cleartext fallback after RadSec TLS fail)\nFrame 1205: Offline crack note — legacy fallback key \"LegacyFallback26\" exposed svc_netmon password in 14s.\nFrame 1310: 10.10.2.199:123 -> 10.55.0.5:123 NTP symmetric mode poll (Stratum 2 sync)"
      },
      {
        "id": "ev-4",
        "label": "sw-core-05 VTY & CoA Event Logs (03:52 UTC)",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-core-05",
        "timezone": "UTC",
        "content": "2026-12-12T03:51:10Z sw-core-05 %RADIUS-6-COA_REQ: Accepted CoA-Request from 10.55.20.44:3799 applying dACL=\"UNRESTRICTED_MGMT\"\n2026-12-12T03:52:40Z sw-core-05 %SEC_LOGIN-5-LOGIN_SUCCESS: [user: svc_netmon] [Source: 10.55.20.44] (via TAC_CORE read-only)\n2026-12-12T03:53:05Z sw-core-05 %AAA-6-CMD: user=svc_netmon cmd=\"show running-config\" PERMIT (matched read-only profile leak)\n2026-12-12T03:54:12Z sw-core-05 %SEC_LOGIN-5-LOGIN_SUCCESS: [user: emerg_ops] [Source: 10.55.20.44] [priv: 15]"
      },
      {
        "id": "ev-5",
        "label": "TACACS+ Command Accounting (ise-tac-01)",
        "category": "AAA Logs",
        "formatHint": "syslog",
        "sourceDevice": "ise-tac-01",
        "timezone": "UTC",
        "content": "2026-12-12T03:53:05Z ise-tac-01 TACACS_ACCT user=svc_netmon device=sw-core-05 cmd=\"show running-config\" result=PERMIT (NOTE: Type-7 hashes displayed in output)\n2026-12-12T03:54:30Z ise-tac-01 NOTE: 0 TACACS+ records for emerg_ops (logged in via VTY_AUTH local fallback)"
      },
      {
        "id": "ev-6",
        "label": "sw-core-05 Emergency Config Audit at 03:55 UTC",
        "category": "Device Logs",
        "formatHint": "syslog",
        "sourceDevice": "sw-core-05",
        "timezone": "UTC",
        "content": "2026-12-12T03:54:02Z sw-core-05 %AAA-3-SERVFAIL: TAC_CORE unreachable (TCP/49 egress from 10.55.0.5 dropped by active CoA dACL)\n2026-12-12T03:54:12Z sw-core-05 Authenticated emerg_ops locally with privilege 15; disabled VTY ACLs."
      },
      {
        "id": "ev-7",
        "label": "Cisco IOS Type-7 Password Audit Tool Output",
        "category": "Security Audit",
        "formatHint": "text",
        "sourceDevice": "sec-audit-01",
        "content": "Decoded local user entry from running-config:\n  username emerg_ops privilege 15 password 7 094F471A1A0A -> reversible Vigenere obfuscation (Cisco Type-7 is trivially decoded offline)."
      },
      {
        "id": "ev-8",
        "label": "Enterprise AAA Architecture Standard",
        "category": "Architecture Standard",
        "formatHint": "text",
        "sourceDevice": "cmdb-sec",
        "content": "1. RadSec (tcp/2083) must NEVER fail back to cleartext UDP/1812; configure redundant RadSec nodes instead.\n2. Local emergency accounts MUST use `secret` (type 8/9 scrypt/PBKDF2), never `password 7`.\n3. CoA dynamic-author clients are restricted strictly to /32 ISE PSN nodes (10.10.5.71)."
      }
    ],
    "topology": {
      "summary": "Core switch sw-core-05 integrates with ISE AAA services and management workstations across campus and DC segments.",
      "nodes": [
        {
          "id": "host",
          "label": "Host 10.55.20.44",
          "type": "endpoint",
          "ipOrCidr": "10.55.20.44",
          "zone": "IoT/Guest Segment",
          "evidenceIds": [
            "ev-4",
            "ev-6"
          ]
        },
        {
          "id": "sw",
          "label": "sw-core-05",
          "type": "switch",
          "ipOrCidr": "10.55.0.5",
          "zone": "Campus Core",
          "evidenceIds": [
            "ev-1",
            "ev-3",
            "ev-4",
            "ev-6"
          ]
        },
        {
          "id": "radsec",
          "label": "ise-node-02",
          "type": "server",
          "ipOrCidr": "10.10.5.72",
          "zone": "Security Infra",
          "role": "RadSec Server",
          "evidenceIds": [
            "ev-1",
            "ev-2",
            "ev-3"
          ]
        },
        {
          "id": "psn",
          "label": "ise-psn-01",
          "type": "server",
          "ipOrCidr": "10.10.5.71",
          "zone": "Security Infra",
          "role": "CoA PSN",
          "evidenceIds": [
            "ev-1"
          ]
        }
      ],
      "links": [
        {
          "from": "host",
          "to": "sw",
          "label": "CoA UDP/3799 + SSH",
          "protocol": "UDP/3799,TCP/22"
        },
        {
          "from": "sw",
          "to": "radsec",
          "label": "RadSec -> UDP Fallback",
          "protocol": "TCP/2083 -> UDP/1812"
        },
        {
          "from": "psn",
          "to": "sw",
          "label": "Authorized CoA",
          "protocol": "UDP/3799"
        }
      ]
    },
    "hints": [
      "Stage 1: Trace why sw-core-05 stopped using encrypted RadSec on ise-node-02 (ev-2) and inspect the resulting fallback authentication capture (ev-3).",
      "Stage 2: `svc_netmon` ran `show running-config` (ev-5), revealing reversible `password 7` for `emerg_ops` (ev-7).",
      "Stage 3: 10.55.20.44 used the rogue dynamic-author entry `10.55.20.0/24` to CoA-block TAC_CORE (ev-4, ev-6), forcing `VTY_AUTH` local fallback where `emerg_ops` logged in at privilege 15."
    ],
    "investigationFields": [
      {
        "id": "attacker_ip",
        "label": "Internal Host Executing CoA & Break-Glass Login",
        "prompt": "Identify the source IP of the rogue CoA packets and `emerg_ops` login.",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "att-10-55-20-44",
            "label": "10.55.20.44"
          },
          {
            "id": "att-10-10-5-71",
            "label": "10.10.5.71"
          },
          {
            "id": "att-10-55-0-5",
            "label": "10.55.0.5"
          },
          {
            "id": "att-10-10-2-199",
            "label": "10.10.2.199"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "downgraded_service",
        "label": "Insecure Fallback Protocol & Port Triggered by Expired Cert",
        "prompt": "What insecure transport protocol and port did `sw-core-05` fall back to after RadSec TLS failed?",
        "type": "single_select",
        "weight": 15,
        "required": true,
        "options": [
          {
            "id": "svc-udp-1812",
            "label": "udp/1812"
          },
          {
            "id": "svc-tcp-2083",
            "label": "tcp/2083"
          },
          {
            "id": "svc-udp-123",
            "label": "udp/123"
          },
          {
            "id": "svc-tcp-49",
            "label": "tcp/49"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "weak_password_type",
        "label": "Weak Local Credential Algorithm Exposed in Config",
        "prompt": "Identify the reversible Cisco credential type used on `emerg_ops` that allowed offline decoding.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "pw-type-7",
            "label": "Type-7 (reversible Vigenere obfuscation)"
          },
          {
            "id": "pw-type-9",
            "label": "Type-9 (scrypt)"
          },
          {
            "id": "pw-type-8",
            "label": "Type-8 (PBKDF2-SHA256)"
          },
          {
            "id": "pw-type-5",
            "label": "Type-5 (MD5 salted hash)"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "escalation_chain",
        "label": "How Attacker Forced Local Fallback for emerg_ops",
        "prompt": "Select the accurate summary of the two-stage chain that allowed `10.55.20.44` to force local fallback authentication for `emerg_ops`.",
        "type": "single_select",
        "weight": 20,
        "required": true,
        "options": [
          {
            "id": "chain-coa-tac-fallback",
            "label": "Abused 10.55.20.0/24 dynamic-author CoA to block TAC_CORE and force VTY_AUTH local fallback"
          },
          {
            "id": "chain-ntp-drift-cert",
            "label": "Spoofed NTP packets from 10.10.2.199 to expire the TLS certificate and trigger enable bypass"
          },
          {
            "id": "chain-bgp-hijack",
            "label": "Injected a BGP route redirecting TACACS+ to an external rogue server"
          },
          {
            "id": "chain-ssh-v1-crack",
            "label": "Downgraded SSH to v1 to recover the TACACS+ shared secret"
          }
        ],
        "expectedSelectionCount": 1
      },
      {
        "id": "remediation_plan",
        "label": "Complete Enterprise AAA Remediation",
        "prompt": "Select all required fixes matching Enterprise AAA Standard.",
        "type": "multi_select",
        "weight": 30,
        "required": true,
        "options": [
          {
            "id": "renew_cert_remove_udp",
            "label": "Renew ise-node-02 TLS certificate, add secondary RadSec node, and remove `fallback-udp` completely"
          },
          {
            "id": "upgrade_type9_secret",
            "label": "Replace `emerg_ops` reversible local password with type 8/9 `secret` and rotate svc_netmon credentials"
          },
          {
            "id": "prune_coa_subnet",
            "label": "Delete `client 10.55.20.0/24` from dynamic-author and isolate the unauthorized CoA sender"
          },
          {
            "id": "restrict_show_run",
            "label": "Remove `show running-config` from svc_netmon TACACS+ command set"
          },
          {
            "id": "block_ntp_noise",
            "label": "Ignore AAA configs and focus only on NTP peer 10.10.2.199"
          }
        ],
        "expectedSelectionCount": 4
      }
    ],
    "gradingRules": [
      {
        "fieldId": "attacker_ip",
        "canonicalAnswer": "att-10-55-20-44",
        "optionExplanations": {
          "att-10-55-20-44": "The VTY and CoA event logs identify `10.55.20.44` (within the overbroad `10.55.20.0/24` dynamic-author subnet) as the source of both the forged CoA and `emerg_ops` login.",
          "att-10-10-5-71": "`10.10.5.71` is the primary ISE RadSec node (`ise-node-02`), not the attacker host.",
          "att-10-55-0-5": "`10.55.0.5` is the legitimate monitoring server running `svc_netmon`.",
          "att-10-10-2-199": "`10.10.2.199` is the legitimate NTP peer generating benign port 123 sync traffic."
        },
        "missedGuidance": "Read the CoA and login source IP in ev-4."
      },
      {
        "fieldId": "downgraded_service",
        "canonicalAnswer": "svc-udp-1812",
        "optionExplanations": {
          "svc-udp-1812": "When the `ise-node-02` RadSec certificate failed, `fallback-udp` downgraded RADIUS authentication from TLS (`tcp/2083`) to cleartext `udp/1812`.",
          "svc-tcp-2083": "`tcp/2083` is the encrypted RadSec port that failed due to the expired TLS certificate.",
          "svc-udp-123": "`udp/123` is unrelated NTP time synchronization traffic.",
          "svc-tcp-49": "`tcp/49` is TACACS+, not the RADIUS UDP fallback port."
        },
        "missedGuidance": "Check ev-1, ev-2, and ev-3 for the fallback RADIUS port."
      },
      {
        "fieldId": "weak_password_type",
        "canonicalAnswer": "pw-type-7",
        "optionExplanations": {
          "pw-type-7": "`emerg_ops` was configured with `password 7 ...`, a trivially reversible Vigenere obfuscation decoded offline once `show running-config` was read.",
          "pw-type-9": "Type-9 uses scrypt, a strong one-way key derivation function that cannot be trivially decoded offline.",
          "pw-type-8": "Type-8 uses PBKDF2-SHA256, a strong one-way hash rather than reversible obfuscation.",
          "pw-type-5": "Type-5 is a legacy one-way MD5 hash, whereas the config and audit tool explicitly flagged Type-7."
        },
        "missedGuidance": "Inspect `emerg_ops` in ev-1 and ev-7."
      },
      {
        "fieldId": "escalation_chain",
        "canonicalAnswer": "chain-coa-tac-fallback",
        "optionExplanations": {
          "chain-coa-tac-fallback": "After decoding `emerg_ops` from `show running-config`, the attacker abused the overbroad `10.55.20.0/24` dynamic-author entry to apply a CoA ACL blocking `TAC_CORE`, forcing `VTY_AUTH` onto local fallback.",
          "chain-ntp-drift-cert": "The `10.10.2.199` NTP messages are benign background traffic and did not trigger `TAC_CORE` loss.",
          "chain-bgp-hijack": "No BGP route injection occurred on `sw-core-05`.",
          "chain-ssh-v1-crack": "The credential leak came from Type-7 config exposure via `svc_netmon`, not an SSHv1 downgrade."
        },
        "missedGuidance": "Connect the CoA from 10.55.20.44 (ev-4) with TAC_CORE unreachable forcing `local` fallback (ev-6)."
      },
      {
        "fieldId": "remediation_plan",
        "canonicalAnswer": [
          "renew_cert_remove_udp",
          "upgrade_type9_secret",
          "prune_coa_subnet",
          "restrict_show_run"
        ],
        "optionExplanations": {
          "renew_cert_remove_udp": "Restoring valid TLS certificates with a redundant RadSec peer and removing `fallback-udp` prevents plaintext downgrade.",
          "upgrade_type9_secret": "Upgrading `emerg_ops` to scrypt/PBKDF2 (`secret`) and rotating `svc_netmon` eliminates reversible local credentials.",
          "prune_coa_subnet": "Removing `10.55.20.0/24` from dynamic-author stops workstations from injecting rogue CoA ACLs against `TAC_CORE`.",
          "restrict_show_run": "Preventing monitoring accounts like `svc_netmon` from dumping `show running-config` cuts off local secret harvesting.",
          "block_ntp_noise": "NTP traffic to `10.10.2.199` is normal infrastructure sync and not part of the compromise."
        },
        "missedGuidance": "Address RadSec TLS renewal + fallback removal, Type-9 secret upgrade, CoA client cleanup, and TACACS+ least privilege."
      }
    ],
    "solution": {
      "canonicalAnswersByField": {
        "attacker_ip": "att-10-55-20-44",
        "downgraded_service": "svc-udp-1812",
        "weak_password_type": "pw-type-7",
        "escalation_chain": "chain-coa-tac-fallback",
        "remediation_plan": [
          "renew_cert_remove_udp",
          "upgrade_type9_secret",
          "prune_coa_subnet",
          "restrict_show_run"
        ]
      },
      "incidentSummary": "An expired RadSec certificate caused UDP/1812 fallback exposing `svc_netmon`, which read `password 7` for `emerg_ops` from `show running-config`; the attacker then used an exposed `10.55.20.0/24` CoA client trust entry to blackhole TACACS+ and authenticate locally as `emerg_ops` at privilege 15.",
      "rootCause": "Four linked AAA defects: (1) insecure UDP fallback (`fallback-udp`) on RadSec certificate failure; (2) `svc_netmon` permitted `show running-config`; (3) reversible Cisco Type-7 password on `emerg_ops`; (4) contractor subnet `10.55.20.0/24` trusted in RADIUS `dynamic-author`.",
      "supportingEvidence": [
        {
          "artifactId": "ev-2",
          "artifactLabel": "ise-node-02 RadSec Log",
          "finding": "Certificate expiry at 03:44:59Z forced switch fallback to UDP/1812.",
          "supportsConclusion": "Created initial credential exposure."
        },
        {
          "artifactId": "ev-5",
          "artifactLabel": "TACACS+ Accounting",
          "finding": "svc_netmon ran `show running-config`, viewing Type-7 credentials.",
          "supportsConclusion": "Leaked break-glass password."
        },
        {
          "artifactId": "ev-6",
          "artifactLabel": "sw-core-05 Failure Log",
          "finding": "CoA ACL blocked TAC_CORE, letting emerg_ops log in locally at priv 15.",
          "supportsConclusion": "Completed privilege escalation."
        }
      ],
      "stepByStepWalkthrough": [
        "Rule out NTP polling noise from 10.10.2.199 in ev-3.",
        "Trace RadSec TLS failure (ev-2) -> UDP/1812 fallback -> cracked `svc_netmon` password (ev-3).",
        "Trace `svc_netmon` reading `emerg_ops password 7` (ev-5, ev-7).",
        "Trace rogue CoA from 10.55.20.44 forcing TACACS+ offline (ev-4, ev-6) to unlock local privilege-15 login."
      ],
      "containmentSteps": [
        "Isolate 10.55.20.44, restore VTY ACLs on sw-core-05, and immediately rotate `svc_netmon`, `emerg_ops`, and all RADIUS/CoA keys."
      ],
      "remediationSteps": [
        "Renew ise-node-02 certificate with automated expiry alerting, remove `fallback-udp`, and configure redundant RadSec peers.",
        "Enforce `username ... secret` (type 8/9) across all local break-glass accounts and remove `show running-config` from monitoring accounts.",
        "Lock RADIUS `dynamic-author` exclusively to `/32` ISE PSN hosts."
      ],
      "verificationSteps": [
        "Confirm `show running-config | i password 7` returns zero hits, RadSec operates on tcp/2083, and CoA is rejected from non-PSN subnets."
      ],
      "keyTakeaways": [
        "Fallback-to-cleartext defeats TLS security precisely when certificates expire or under downgrade attack.",
        "Never leave Type-7 passwords or broad CoA client subnets on enterprise switches."
      ],
      "mitreTechniques": [
        "T1552.001 - Credentials In Files",
        "T1556 - Modify Authentication Process",
        "T1078.003 - Local Accounts"
      ],
      "references": [
        {
          "title": "RFC 6614 — RadSec Security & Failover Guidelines",
          "identifier": "RFC-6614"
        },
        {
          "title": "Cisco IOS Password Encryption Types (Type 7 vs Type 8/9)",
          "identifier": "CISCO-PWD-TYPES"
        }
      ]
    },
    "contentVersion": "3.0"
  }
];
