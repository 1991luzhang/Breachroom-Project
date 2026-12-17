import type { AchievementDefinition, RoomDefinition } from '../types/game';

export const ACHIEVEMENTS: AchievementDefinition[] = [
  {
    id: 'first_breach',
    title: 'First Breach',
    description: 'Contain Room 01 by classifying phishing lures and extracting the lookalike SSO domain.',
    category: 'Mastery',
    iconName: 'shield',
  },
  {
    id: 'hash_whisperer',
    title: 'Hash Whisperer',
    description: 'Clear Room 02 (Password Hashing) without revealing any hints.',
    category: 'Mastery',
    iconName: 'key',
  },
  {
    id: 'packet_surgeon',
    title: 'Packet Surgeon',
    description: 'Correlate ARP spoofing and recover the leaked override key from cleartext HTTP in Room 04.',
    category: 'Mastery',
    iconName: 'activity',
  },
  {
    id: 'perimeter_architect',
    title: 'Perimeter Architect',
    description: 'Complete the first five perimeter & application defense rooms (Rooms 01–05).',
    category: 'Mastery',
    iconName: 'layers',
  },
  {
    id: 'shadowban_slayer',
    title: 'Shadowban Slayer',
    description: 'Revoke hijacked identity sessions and enforce explicit JWT allowlisting + phishing-resistant MFA in Room 07.',
    category: 'Mastery',
    iconName: 'lock',
  },
  {
    id: 'containment_commander',
    title: 'Containment Commander',
    description: 'Contain the ransomware kill chain in Room 08 with zero mistakes.',
    category: 'Mastery',
    iconName: 'cpu',
  },
  {
    id: 'least_privilege',
    title: 'Least Privilege',
    description: 'Harden SSRF egress, require IMDSv2, revoke stolen credentials, and scope IAM cleanly in Room 09.',
    category: 'Mastery',
    iconName: 'cloud',
  },
  {
    id: 'apt_hunter',
    title: 'APT Hunter',
    description: 'Contain the supply-chain compromise, rotate secrets, and rebuild cleanly in Room 10.',
    category: 'Mastery',
    iconName: 'terminal',
  },
  {
    id: 'ghost_protocol',
    title: 'Ghost Protocol',
    description: 'Clear at least 5 campaign rooms with zero hints revealed.',
    category: 'Stealth',
    iconName: 'eye',
  },
  {
    id: 'speedrunner',
    title: 'Precision Responder',
    description: 'Contain any campaign escape room with zero hints and zero mistakes.',
    category: 'Mastery',
    iconName: 'zap',
  },
  {
    id: 'threat_analyst',
    title: 'Threat Analyst',
    description: 'Review at least 5 Threat Intelligence dossiers across the campaign.',
    category: 'Intel',
    iconName: 'radar',
  },
  {
    id: 'grand_escape',
    title: 'Grand Escape',
    description: 'Escape all 10 campaign rooms and restore full Breachroom integrity.',
    category: 'Mastery',
    iconName: 'award',
  },
];

export const ROOMS: RoomDefinition[] = [
  {
    id: 1,
    slug: 'phishing-email-triage',
    title: 'The Poisoned Inbox',
    subtitle: 'Triage corporate mail headers, spot homograph lures, and extract the rogue SSO domain.',
    difficulty: 'Easy',
    domain: 'Phishing & Email Auth',
    basePoints: 1000,
    parSeconds: 120,
    briefing:
      'Fictional training scenario: SOC alerts indicate four executive inbox messages landed shortly before an anomalous OAuth consent spike. Inspect raw headers, SPF/DKIM/DMARC telemetry, sending infrastructure, and embedded URLs against the corporate baseline to classify every message and isolate any domain spoofing corporate SSO.',
    objective:
      'Classify all 4 messages accurately (Safe vs. Phishing) and extract the active lookalike domain targeting the corporate SSO portal.',
    hints: [
      'Compare the From domain, sending relay alignment, and embedded hyperlink carefully against genuine microsoft-sso.com.',
      'Only Message 02 (payroll direct deposit) passes SPF, DKIM, and DMARC alignment cleanly from acme-corp.com.',
      'Look closely at the characters in Message 01: "r" + "n" visually mimics "m" in rnicrosoft-sso.com.',
    ],
    threatIntel: {
      id: 'intel-01',
      title: 'Lookalike Domain Phishing & Email Authentication Limits',
      mitreId: 'T1566.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Credential-Harvesting Simulation',
      cveOrCampaign: 'Training Scenario · Lookalike SSO Phishing',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'Adversaries register visually deceptive lookalike domains ("rn" replacing "m") or abuse external relays to impersonate trusted workflows. Crucially, passing SPF, DKIM, and DMARC checks proves alignment with the sending domain only—not that a message is safe, since an attacker can authenticate a newly registered lookalike domain or send from a compromised mailbox.',
      indicators: [
        'Sending IP unlisted in sender SPF record causing SPF=FAIL and absent DKIM signatures',
        'Visual homoglyph/lookalike SSO domain ("rn" mimicking "m") in sender address and link URI',
        'Misaligned Return-Path and Reply-To headers across unrelated external domains',
      ],
      defenseTakeaway:
        'Corroborate authentication telemetry with exact domain inspection and message context; enforce phishing-resistant FIDO2/WebAuthn bound to genuine origin domains and monitor for lookalike registrations.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Triage of four quarantined executive inbox messages corroborated three phishing lures (Messages 01, 03, and 04) alongside one legitimate corporate payroll notification (Message 02) from acme-corp.com.',
      rootCause:
        'Observed headers show external relays delivered Messages 01, 03, and 04 using visually deceptive or unrelated domains (rnicrosoft-sso.com, acme-invoices.co, paypa1-verify.org) with failed SPF/DKIM/DMARC checks and misaligned Return-Path/Reply-To addresses. While those observed anomalies support classifying the messages as phishing and inferring credential-harvesting and payment-fraud intent, the inbox evidence alone does not establish whether any executive interacted with Message 01 or caused the separate OAuth consent alert without IdP and proxy click telemetry—nor does it prove corporate DMARC policy or MFA settings were absent, since lookalike domains operate outside corporate domain controls.',
      supportingEvidence: [
        {
          artifactLabel: 'Message 01 — SSO Password Expiry Alert',
          finding: 'Observed: sent from unlisted IP 198.51.100.77 (SPF=FAIL, DKIM=NONE, DMARC=FAIL) with From and link target rnicrosoft-sso.com ("r"+"n" resembling "m") instead of baseline microsoft-sso.com.',
          supportsConclusion: 'Corroborates a lookalike SSO phishing lure; inferred intent is executive SSO credential harvesting.',
        },
        {
          artifactLabel: 'Messages 03 & 04 — Cloud Vendor Billing & Wallet Account Protection',
          finding: 'Observed: misaligned Return-Path/Reply-To external domains, failed SPF/DKIM/DMARC checks, an HTML remittance download link, and a digit-substituted domain (paypa1-verify.org) requesting card and PIN entry.',
          supportsConclusion: 'Provides multiple independent indicators supporting phishing classification without relying on any single header alone.',
        },
        {
          artifactLabel: 'Message 02 — Q4 Direct Deposit Statement',
          finding: 'Observed: originated within authorized corporate MTA subnet 192.0.2.0/24, passed SPF, DKIM (d=acme-corp.com), and DMARC alignment, and linked to internal portal.acme-corp.com without urgent credential demands.',
          supportsConclusion: 'Corroborating infrastructure, domain alignment, and benign content together establish Message 02 as legitimate corporate mail.',
        },
      ],
      stepByStepSolution: [
        'Compare each message’s From, Reply-To, Return-Path, sending IP, and link destination against the Corporate Mail & Identity Baseline (acme-corp.com, 192.0.2.0/24, microsoft-sso.com).',
        'Corroborate failed authentication telemetry, domain mismatches, and suspicious credential/payment requests to flag Messages 01, 03, and 04 as phishing while marking Message 02 safe.',
        'Inspect Message 01’s embedded URL character-by-character to spot the "rn" for "m" substitution and extract rnicrosoft-sso.com.',
      ],
      containment: [
        'Quarantine Messages 01, 03, and 04 across enterprise mailboxes and block rnicrosoft-sso.com, acme-invoices.co, and paypa1-verify.org on email gateways, DNS resolvers, and web proxies.',
        'Investigate whether any recipient interacted with Message 01 and revoke suspicious OAuth consents or sessions if click telemetry confirms exposure.',
      ],
      remediation: [
        'Enforce phishing-resistant FIDO2/WebAuthn MFA cryptographically bound to genuine identity-provider origin domains to resist lookalike-domain credential theft.',
        'Maintain DMARC p=reject on corporate domains (to deter direct domain spoofing) alongside lookalike-domain monitoring and admin-restricted OAuth app consent.',
      ],
      verification: [
        'Confirm DNS/proxy queries for rnicrosoft-sso.com return block responses while legitimate acme-corp.com payroll messages continue delivering normally.',
        'Audit IdP logs to determine whether any recipient interacted with Message 01 or granted unauthorized OAuth consents, and verify no unauthorized grants or suspicious sign-ins remain.',
      ],
      keyTakeaways: [
        'Passing SPF, DKIM, and DMARC checks is never definitive proof that an email is safe—attackers can pass all three on their own newly registered lookalike domain.',
        'Separate observed facts (headers, IP ranges, link URLs) from inferred attacker behavior, and base phishing classifications on corroborating evidence.',
      ],
    },
  },
  {
    id: 2,
    slug: 'credential-vault-hashing',
    title: 'Salted Vault Breach',
    subtitle: 'Identify unsalted duplicate password hashes and configure memory-hard or adaptive password hashing.',
    difficulty: 'Easy',
    domain: 'Password Hashing',
    basePoints: 1100,
    parSeconds: 130,
    briefing:
      'Fictional training scenario: An attacker dumped a legacy user table containing stored password digests. Audit the leaked hashes against Acme Corp’s Password Storage Standard (SEC-STD-204), identify any compromised reused plaintext credential, and configure a compliant replacement hashing policy.',
    objective:
      'Recover the compromised shared password exposed by duplicate unsalted digests, then configure a compliant salted password storage policy satisfying Acme Corp SEC-STD-204.',
    hints: [
      'Inspect the leaked table for two different users sharing the exact same MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99.',
      'MD5 5f4dcc3b5aa765d61d8327deb882cf99 corresponds to the weak plaintext string "password".',
      'Enable unique per-user salts. Review SEC-STD-204: choose an OWASP-compliant Argon2id profile (e.g., >=19 MiB with t>=2, or >=46 MiB with t>=1, p>=1) OR bcrypt with organizational cost factor >= 12.',
    ],
    threatIntel: {
      id: 'intel-02',
      title: 'Unsalted Fast-Hash Cracking vs. Adaptive Salted Password KDFs',
      mitreId: 'T1110.002',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional Offline Credential-Cracking Simulation',
      cveOrCampaign: 'Training Scenario · Legacy MD5 Credential Exposure',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'Password hashing is a one-way cryptographic derivation—unlike encryption, hashes are never meant to be decrypted. Identical unsalted digests across users (duplicate digests) strongly suggest password reuse in practice, though because MD5 is broken for collision resistance, candidate verification is what confirms verified password reuse rather than a cryptographic hash collision (two distinct inputs producing the same digest).',
      indicators: [
        'Duplicate unsalted digest values across distinct user accounts indicating likely password reuse',
        'General-purpose fast hashes (MD5, SHA-1, raw SHA-256) used for passwords',
        'Missing unique random per-user salt column or embedded salt string',
      ],
      defenseTakeaway:
        'Follow OWASP guidance using Argon2id (memory-hard: e.g., m>=46 MiB t>=1, m>=19 MiB t>=2, m>=12 MiB t>=3, m>=9 MiB t>=4, or m>=7 MiB t>=5; OWASP baseline p=1, policy permits p>=1) or bcrypt (OWASP minimum cost 10; organizational policies like SEC-STD-204 often mandate >=12) with unique per-user CSPRNG salts.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Forensic review of the leaked legacy user table confirmed unsalted MD5 password storage and exposed two staff accounts (j.miller and s.patel) sharing an identical digest corresponding to the weak password "password".',
      rootCause:
        'The legacy authentication store hashed passwords with unsalted MD5—a fast general-purpose cryptographic digest lacking unique per-user CSPRNG salts and an adaptive work factor—enabling immediate duplicate-digest password reuse exposure and high-speed GPU/rainbow-table cracking.',
      supportingEvidence: [
        {
          artifactLabel: 'Leaked Legacy User Table',
          finding: 'Two distinct staff rows store the exact same 32-hex MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99 with no salt column or KDF parameter string.',
          supportsConclusion: 'Demonstrates missing per-user salts and duplicate digests strongly suggesting password reuse; subsequent candidate verification against "password" confirms verified password reuse rather than a cryptographic hash collision (two distinct inputs mapping to the same digest).',
        },
        {
          artifactLabel: 'MD5 Hash Lookup Analysis',
          finding: 'Digest 5f4dcc3b5aa765d61d8327deb882cf99 resolves immediately to "password" (and e10adc3949ba59abbe56e057f20f883e resolves to "123456"), while a.chen’s salted bcrypt ($2b$12) record resists precomputed lookup.',
          supportsConclusion: 'Demonstrates that unsalted fast hashes make offline cracking trivial, whereas salted adaptive KDFs defeat precomputed tables.',
        },
      ],
      stepByStepSolution: [
        'Compare stored digests across accounts to spot identical unsalted MD5 hashes (password reuse / duplicate digests) and verify each lookup result.',
        'Recover the reused plaintext password "password" from digest 5f4dcc3b5aa765d61d8327deb882cf99.',
        'Consult Acme Corp SEC-STD-204 to distinguish OWASP universal minimums from organizational policy requirements, then enable unique per-user salts with either an OWASP-compliant Argon2id profile or bcrypt cost >= 12.',
      ],
      containment: [
        'Invalidate active sessions for all accounts present in the leaked table and lock out compromised accounts sharing weak digests until credentials are reset.',
      ],
      remediation: [
        'Migrate password storage to Argon2id using an OWASP-recommended profile (m>=46 MiB t>=1, m>=19 MiB t>=2, m>=12 MiB t>=3, m>=9 MiB t>=4, or m>=7 MiB t>=5; OWASP baseline p=1, policy permits p>=1) or legacy-compatible bcrypt meeting Acme Corp’s SEC-STD-204 floor (cost >= 12, stricter than OWASP’s general minimum of 10, mindful of bcrypt’s 72-byte input limit) with unique CSPRNG per-user salts.',
        'Enforce breached-password screening and minimum entropy requirements on all password creation and reset flows.',
      ],
      recovery: [
        'Force password resets for all affected staff accounts and transparently re-hash surviving legacy credentials upon verified next login or out-of-band reset.',
      ],
      verification: [
        'Hash an identical test password for two distinct test users and confirm the resulting stored hashes differ due to unique per-user salts.',
        'Benchmark verification latency on production authentication nodes to ensure the tuned KDF work factor resists offline cracking without degrading login throughput.',
      ],
      keyTakeaways: [
        'Distinguish duplicate unsalted digests (which strongly indicate reuse), verified password reuse (confirmed via candidate hashing), and cryptographic hash collisions (two distinct plaintexts hashing to the same digest—theoretically possible in broken MD5, though not the cause of identical weak user passwords).',
        'Distinguish universal baseline recommendations (such as OWASP interactive KDF minimums) from stricter organizational policy standards (such as SEC-STD-204 requiring bcrypt cost >= 12).',
      ],
    },
  },
  {
    id: 3,
    slug: 'firewall-acl-lockdown',
    title: 'Perimeter Gatekeeper',
    subtitle: 'Fix shadowed first-match firewall ACLs using CIDRs, protocols, and ports without breaking legitimate services.',
    difficulty: 'Easy',
    domain: 'Firewall ACLs',
    basePoints: 1200,
    parSeconds: 150,
    briefing:
      'Fictional training scenario: Perimeter telemetry shows unauthorized inbound probes reaching internal administrative ports while public HTTPS (TCP/443 to Web-DMZ 10.20.10.0/24) and Admin VPN SSH (10.8.0.0/24 to Bastion 10.20.30.10/32 TCP/22) must remain reachable. Audit the first-match edge firewall ACL to identify misconfigurations and restore least-privilege enforcement.',
    objective:
      'Configure first-match rule ordering and ALLOW/DENY actions so required Web-DMZ HTTPS and Admin VPN Bastion SSH flows succeed while all unauthorized ports, protocols, and out-of-scope CIDRs/hosts are denied.',
    hints: [
      'Firewalls evaluate rules top-to-bottom on first match, ending with an implicit DENY ANY ANY if no rule matches.',
      'Place specific ALLOW rules (Public Web HTTPS TCP/443 and Admin VPN SSH 10.8.0.0/24 -> 10.20.30.10/32 TCP/22) above broader DENY rules.',
      'Set Legacy Troubleshoot (0.0.0.0/0 TCP 22,23,3389) and Inbound SMB (TCP 445) to DENY, while keeping Public Web HTTPS and Admin VPN SSH set to ALLOW.',
    ],
    threatIntel: {
      id: 'intel-03',
      title: 'ACL Rule Shadowing, CIDR Matching & Stateful vs. Stateless Filtering',
      mitreId: 'T1190',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Perimeter Exposure Simulation',
      cveOrCampaign: 'Training Scenario · Misordered Edge ACL',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'Over-permissive rules near the top of a first-match ACL shadow narrower downstream rules. Stateless router ACLs evaluate every packet independently (requiring return ephemeral-port rules or TCP established flags), whereas stateful firewalls track active sessions and automatically permit valid return traffic.',
      indicators: [
        'Broad 0.0.0.0/0 ALLOW rules on administrative TCP ports (22, 23, 445, 3389)',
        'Specific /24 or /32 rules shadowed below broader rules',
        'Missing protocol specificity allowing unintended UDP traffic on TCP-only service ports',
      ],
      defenseTakeaway:
        'Order rules from most-specific to least-specific, validate source/destination CIDRs and transport protocols explicitly, rely on default/implicit deny at the bottom, and verify remediation does not interrupt legitimate production flows.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Inspection of the perimeter firewall policy confirmed that administrative ports (TCP 22, 23, and 3389) were exposed to 0.0.0.0/0 and inbound SMB (TCP/445) was permitted from 0.0.0.0/0, while production Web-DMZ HTTPS and VPN-sourced Bastion SSH had to remain reachable.',
      rootCause:
        'An overly broad Legacy Troubleshoot rule placed at the top of a first-match edge ACL permitted 0.0.0.0/0 to administrative TCP ports (22, 23, 3389), matching unauthorized administrative probes before the narrower Admin VPN SSH rule and preventing them from falling through to the Default Catch-All / Implicit Deny rules; additionally, the Inbound SMB rule permitted 0.0.0.0/0 to 10.20.40.0/24 on TCP/445.',
      supportingEvidence: [
        {
          artifactLabel: 'Perimeter Firewall ACL Table — Legacy Troubleshoot Entry',
          finding: 'Top-of-table rule matches source 0.0.0.0/0 on TCP ports 22, 23, and 3389 with an ALLOW action.',
          supportsConclusion: 'Demonstrates top-down first-match rule shadowing exposing administrative services to the public internet before the catch-all/implicit deny rules can evaluate.',
        },
        {
          artifactLabel: 'Perimeter Firewall ACL Table — Inbound SMB & Service Entries',
          finding: 'Inbound SMB (0.0.0.0/0 -> 10.20.40.0/24 TCP/445) is set to ALLOW rather than DENY, while Web-DMZ HTTPS requires strict TCP/443 matching so UDP/443 probes fall through to implicit deny.',
          supportsConclusion: 'Identifies the remaining perimeter policy gaps that must be closed without breaking legitimate TCP/443 and Admin VPN 10.8.0.0/24 -> 10.20.30.10/32 TCP/22 flows.',
        },
      ],
      stepByStepSolution: [
        'Trace the ACL table top-to-bottom under first-match semantics to identify which entry matches inbound probes on TCP 22, 23, 3389, 445, and UDP/443.',
        'Map required production traffic flows (Public Web HTTPS TCP/443 to Web-DMZ and Admin VPN 10.8.0.0/24 to Bastion 10.20.30.10/32 TCP/22) so remediation preserves availability.',
        'Determine the minimal most-specific-to-least-specific rule order and protocol constraints needed so unauthorized probes hit explicit or implicit DENY rules.',
      ],
      containment: [
        'Switch the Legacy Troubleshoot (0.0.0.0/0 TCP 22, 23, 3389) and Inbound SMB (TCP/445) entries to DENY immediately and clear any unauthorized inbound sessions.',
      ],
      remediation: [
        'Order the perimeter ACL from most-specific to least-specific: place narrow TCP-only ALLOW rules for Public Web HTTPS (TCP/443) and Admin VPN SSH (10.8.0.0/24 -> 10.20.30.10/32 TCP/22) above broader DENY rules and the tail implicit DENY ANY ANY.',
        'Eliminate temporary troubleshooting exceptions after change windows and enforce automated shadow-rule linting in firewall change control.',
      ],
      verification: [
        'Confirm legitimate HTTPS (TCP/443) to Web-DMZ and SSH (TCP/22) from 10.8.0.0/24 to 10.20.30.10/32 succeed cleanly.',
        'Probe external SSH, adjacent-subnet SSH, Telnet (23), SMB (445), RDP (3389), and UDP/443 and verify every probe hits a DENY rule.',
      ],
      keyTakeaways: [
        'First-match ACL evaluation stops on the first matching entry—a broad permit near the top silently shadows narrower rules underneath.',
        'Always validate source/destination CIDRs and exact transport protocols (TCP vs. UDP), and remember that stateful firewalls track return sessions while stateless ACLs evaluate every packet independently.',
      ],
    },
  },
  {
    id: 4,
    slug: 'packet-wiretap-forensics',
    title: 'Wiretap in Segment 4',
    subtitle: 'Correlate Layer 2/3/4/7 packet frames to uncover on-path ARP spoofing and cleartext credential interception.',
    difficulty: 'Medium',
    domain: 'Network Forensics',
    basePoints: 1350,
    parSeconds: 165,
    briefing:
      'Fictional training scenario: A SPAN-port capture from VLAN-Finance (10.10.1.0/24) shows DNS, ARP, TCP, TLSv1.3, HTTP, and ICMP frames with no IDS alert labels. Correlate Layer 2 MAC bindings, timestamps, and payloads against the switch inventory baseline to determine what happened on the wire.',
    objective:
      'Inspect and correlate the capture stream to flag the primary anomalous incident frames (and optionally corroborating redirected frames), then submit the exposed override key.',
    hints: [
      'Compare the gateway MAC address advertised for 10.10.1.1 in Frame #2 (00:1a:2b:3c:4d:01) against later ARP and Ethernet destination MAC headers.',
      'Frame #5 advertises 10.10.1.1 at a different MAC (02:42:ac:11:99:02). Immediately afterward, Frame #6 sends an unencrypted HTTP POST (TCP/80) to that rogue MAC.',
      'Inspect the Layer 7 HTTP POST body in Frame #6 to recover the exact override_key formatted as GATE-XXXX.',
    ],
    threatIntel: {
      id: 'intel-04',
      title: 'ARP Cache Poisoning & Cleartext HTTP Credential Exposure',
      mitreId: 'T1557.002',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional On-Path LAN Interception Simulation',
      cveOrCampaign: 'Training Scenario · Unsolicited ARP Spoofing & Cleartext HTTP',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'An unsolicited ARP reply alone can occur legitimately during VRRP/HSRP gateway failover or NIC teaming. When corroborated against switch inventory baselines and absence of maintenance, a conflicting gateway MAC that redirects subsequent client frames—especially unencrypted HTTP—confirms ARP spoofing and wire-level credential exposure.',
      indicators: [
        'Unsolicited ARP reply claiming the default gateway IP (10.10.1.1) with a MAC absent from switch inventory',
        'Workstation Ethernet destination MAC switching to the conflicting MAC on subsequent frames',
        'Cleartext HTTP POST over TCP/80 carrying authentication secrets',
      ],
      defenseTakeaway:
        'Enable Dynamic ARP Inspection (DAI) with DHCP Snooping on access switches, enforce TLS/HTTPS (with HSTS/mTLS) for internal APIs, and eliminate static cleartext override keys.',
    },
    solutionAnalysis: {
      incidentSummary:
        'SPAN-port packet forensics from VLAN-Finance (10.10.1.0/24) corroborated an unsolicited ARP reply conflicting with Core-SW-SVI10 inventory (Frame #5), subsequent Layer 2 traffic redirection exposing an unencrypted HTTP POST containing an override key (Frame #6), and a corroborating ICMP request still directed to the spoofed MAC (Frame #7).',
      rootCause:
        'Access switch ports on VLAN-Finance lacked Layer 2 ARP validation (Dynamic ARP Inspection with DHCP Snooping), allowing an unauthorized MAC (02:42:ac:11:99:02) to impersonate default gateway 10.10.1.1 outside any scheduled failover window. ARP spoofing operates strictly at Layer 2—altering only the next-hop Ethernet destination MAC while preserving the Layer 3 destination IP (10.10.2.25)—and does not independently downgrade HTTPS to HTTP; the credential was exposed on the wire because legacy-fin.acme.internal accepted authentication secrets over cleartext HTTP (TCP/80).',
      supportingEvidence: [
        {
          artifactLabel: 'Packet Capture — Frame #2 (Baseline ARP) & Switch Inventory',
          finding: 'Maps default gateway IP 10.10.1.1 to Core-SW-SVI10 hardware MAC 00:1a:2b:3c:4d:01, with no scheduled HSRP/VRRP failover.',
          supportsConclusion: 'Establishes the authoritative Layer 2 gateway binding needed to distinguish benign gratuitous ARP from malicious spoofing.',
        },
        {
          artifactLabel: 'Packet Capture — Frame #5 (Unsolicited ARP Reply)',
          finding: 'Observed: EtherType 0x0806 ARP Reply (no IPv4/Layer 4/Layer 7 layers) claiming 10.10.1.1 is at 02:42:ac:11:99:02 with no preceding ARP Request.',
          supportsConclusion: 'Corroborated against switch inventory and absence of failover, confirms malicious ARP spoofing rather than benign gateway redundancy.',
        },
        {
          artifactLabel: 'Packet Capture — Frame #6 (Redirected Cleartext HTTP POST) & Frame #7 (Corroborating Redirected ICMP)',
          finding: 'Observed: Workstation 10.10.1.42 sent an unencrypted TCP/80 HTTP POST containing override_key (GATE-7492) to Ethernet destination MAC 02:42:ac:11:99:02 while keeping Layer 3 destination IP 10.10.2.25 intact, followed by an ICMP Echo Request to 10.10.1.1 (Frame #7) also addressed to 02:42:ac:11:99:02.',
          supportsConclusion: 'Frames #5 and #6 are the primary incident frames proving Layer 2 redirection and cleartext wire exposure (with Frame #7 corroborating persistent ARP cache poisoning); from this redirection, on-path interception and credential theft by the host owning 02:42:ac:11:99:02 are inferred.',
        },
      ],
      stepByStepSolution: [
        'Record the baseline Layer 2 MAC-to-IP binding for gateway 10.10.1.1 (00:1a:2b:3c:4d:01) from the switch inventory and Frame #2.',
        'Correlate Ethernet and ARP headers across subsequent frames to pinpoint Frame #5 advertising a conflicting MAC (02:42:ac:11:99:02) for 10.10.1.1.',
        'Follow the workstation’s immediate next egress packet in Frame #6, observing its Ethernet destination MAC shifted to 02:42:ac:11:99:02 while transmitting cleartext HTTP, and extract GATE-7492 from the POST body.',
      ],
      containment: [
        'Locate and shut down the switch port sourcing MAC 02:42:ac:11:99:02, flush poisoned ARP caches on VLAN-Finance hosts, and immediately revoke GATE-7492.',
      ],
      remediation: [
        'Enable Dynamic ARP Inspection (DAI) paired with DHCP Snooping and Port Security on all VLAN-Finance access switches.',
        'Enforce TLS/HTTPS (with HSTS or mTLS) on internal APIs and disable cleartext HTTP TCP/80 credential endpoints.',
        'Replace static override keys with short-lived, auditable tokens.',
      ],
      verification: [
        'Confirm switch DAI drop counters and DHCP snooping tables enforce legitimate gateway binding 10.10.1.1 -> 00:1a:2b:3c:4d:01.',
        'Verify internal API traffic negotiates TLS over TCP/443 and that cleartext HTTP credential submissions are rejected.',
      ],
      keyTakeaways: [
        'An unsolicited ARP reply alone is not proof of spoofing—corroborate it against switch inventory, failover schedules, and subsequent traffic redirection.',
        'ARP spoofing operates at Layer 2 (rewriting next-hop Ethernet MACs while preserving Layer 3 destination IPs) and does not downgrade HTTPS to HTTP; distinguish observed wire facts from inferred attacker actions and encrypt internal traffic with TLS.',
      ],
    },
  },
  {
    id: 5,
    slug: 'sql-injection-sandbox',
    title: 'Query Parser Sandbox',
    subtitle: 'Reproduce a SQL injection auth bypass in a fictional staging parser and deploy a parameterized fix.',
    difficulty: 'Medium',
    domain: 'SQL Injection',
    basePoints: 1450,
    parSeconds: 170,
    briefing:
      'Fictional training scenario: An isolated staging login microservice constructs SQL by interpolating only the user-supplied username string inside single quotes (password checks are omitted solely to isolate the SQL injection mechanism; username lookup alone is never secure production auth). Demonstrate an authentication bypass in Stage 1, then select a safe parameterized query that preserves active-account filtering in Stage 2.',
    objective:
      'In Stage 1, supply a username input that triggers a genuine authentication bypass (not merely unauthorized record retrieval); in Stage 2, select a parameterized query implementation that preserves intended active-account authentication.',
    hints: [
      "Remember SQL operator precedence (AND binds tighter than OR) and that admin is locked: payloads like ' OR '1'='1, admin' --, or ' UNION SELECT 99, 'admin' -- cause an auth bypass, whereas j.miller' OR '1'='1 only retrieves extra rows while keeping j.miller first.",
      'In Stage 2, both positional (?) and named (:username) parameter bindings isolate user data from SQL syntax—check that the implementation also keeps the status = \'active\' filter.',
      'Input allowlist regex is helpful defense-in-depth for username format rules, but parameterized queries are the primary defense against SQL injection.',
    ],
    threatIntel: {
      id: 'intel-05',
      title: 'SQL Injection (CWE-89): Operator Precedence, Parameterization & Auth Integrity',
      mitreId: 'T1190',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Application-Layer Exploitation Simulation',
      cveOrCampaign: 'Training Scenario · CWE-89 String-Concatenated SQL',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'Interpolating untrusted input into SQL text lets characters alter the query AST via comment truncation, boolean logic, or UNION clauses. Because SQL evaluates AND before OR and does not guarantee row order without ORDER BY, analysts must evaluate the complete query semantics—distinguishing unauthorized record retrieval from actual authentication bypass.',
      indicators: [
        'Single quotes paired with SQL operators (OR, UNION, comment markers -- / /*)',
        'String concatenation or template literals inside database query execution calls',
        'Naive blocklist/character-stripping routines or parameterized fixes that accidentally drop authorization filters',
      ],
      defenseTakeaway:
        'Primary control: always use parameterized queries (positional or named placeholders supported by the database driver) while preserving intended authorization predicates such as status = \'active\'.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Testing of the isolated staging login handler confirmed a critical SQL injection vulnerability (CWE-89) permitting authentication bypass via username input alone.',
      rootCause:
        'The staging login handler interpolated untrusted username input directly inside single quotes in SELECT id, role FROM users WHERE username = \'<input>\' AND status = \'active\'. Because the handler issues a session for the first returned row (scanned deterministically by ascending id in this simulator unless ORDER BY is specified, though standard SQL guarantees no order without ORDER BY), breaking out of the quote lets attackers bypass the username check or the status = \'active\' filter.',
      supportingEvidence: [
        {
          artifactLabel: 'Staging Login Query Template & Users Table',
          finding: 'Hardcoded template interpolates username into single quotes before AND status = \'active\'; user table contains locked admin (id=1) and active accounts j.miller (id=2), s.patel (id=3), and svc_audit (id=4).',
          supportsConclusion: 'Shows how operator precedence (AND binds tighter than OR) keeps locked admin excluded under \' OR \'1\'=\'1 (authenticating active j.miller without knowing a username), whereas admin\' -- or admin\' OR \'1\'=\'2 authenticates locked admin directly.',
        },
        {
          artifactLabel: 'Unauthorized Retrieval vs. Authentication Bypass',
          finding: 'Inputs like j.miller\' OR \'1\'=\'1 return extra rows (unauthorized record retrieval) while keeping the already-active typed user j.miller first, whereas payloads returning a locked account, different active identity, or forged UNION row cause an authentication bypass.',
          supportsConclusion: 'Confirms why tautologies must be evaluated within the full SQL expression rather than treated uniformly.',
        },
      ],
      stepByStepSolution: [
        'Analyze the read-only SQL template and note that you control only the username input inside single quotes.',
        'Trace full SQL precedence (AND before OR) and comment handling to construct an input (such as admin\' --, \' OR \'1\'=\'1, or \' UNION SELECT 99, \'admin\' --) that causes the first returned row to mint an unauthorized session.',
        'In Stage 2, compare candidate implementations and choose either positional (?) or named (:username, :status) parameter binding that also retains AND status = \'active\'.',
      ],
      containment: [
        'Keep the vulnerable login microservice isolated from production traffic and enable temporary WAF SQLi detection rules while the parameterized fix is deployed.',
      ],
      remediation: [
        'Replace string interpolation with parameterized queries (positional ? or named :param bindings supported by the DB driver) while preserving all authorization filters (status = \'active\').',
        'In production authentication, always pair parameterized lookup with password-hash verification (e.g., Argon2id) and MFA—never authenticate by username lookup alone.',
      ],
      verification: [
        'Replay Stage 1 injection payloads against the parameterized endpoint and confirm every payload is bound as literal data and rejected, while locked accounts remain blocked.',
        'Verify ordinary active usernames still authenticate as intended and run SAST checks to confirm zero string-interpolated SQL statements remain.',
      ],
      keyTakeaways: [
        'Evaluate SQL injection payloads within the full query AST (operator precedence, comments, and row semantics) to distinguish unauthorized record retrieval from authentication bypass.',
        'A secure remediation must both bind parameters as data and preserve the intended security filters of the original query.',
      ],
    },
  },
  {
    id: 6,
    slug: 'dns-tls-trust-repair',
    title: 'Rogue Authority',
    subtitle: 'Correlate split-horizon DNS anomalies, certificate chains, and 64-hex SHA-256 digests before establishing trust.',
    difficulty: 'Medium',
    domain: 'DNS & TLS Trust',
    basePoints: 1600,
    parSeconds: 185,
    briefing:
      'Fictional training scenario: Three gateway telemetry captures show conflicting DNS responses and TLS certificates for internal-only endpoint vault.corp.internal. Remember that unsigned DNS or external IPs alone do not prove poisoning—correlate split-horizon policy, resolver provenance, DNSSEC validation, SANs, issuer trust chains, and validity dates.',
    objective:
      'Independently determine the primary incident classification or trust action for Captures A, B, and C, then submit at least the first 8 hex characters (or full 64-hex digest) of the trusted certificate’s SHA-256 fingerprint for evidence verification.',
    hints: [
      'Capture A resolves to the expected internal RFC 1918 IP, but presents an expired self-signed certificate with a mismatched SAN (*.evil-proxy.example) -> Reject Rogue Certificate.',
      'Capture B shows corroborating DNS poisoning: vault.corp.internal is an internal-only split-horizon zone (10.20.4.15), yet an unauthorized forwarder (198.51.100.53) injected external documentation IP 198.51.100.44 with TTL 30s and an untrusted external CA cert -> Quarantine Poisoned DNS.',
      'Capture C validates end-to-end against Acme Corp Internal Root CA v3, matching SAN, and validity window; copy at least the first 8 hex chars (7c4a8d09) from its 64-character SHA-256 fingerprint.',
    ],
    threatIntel: {
      id: 'intel-06',
      title: 'Split-Horizon DNS Poisoning, DNSSEC Validation & TLS Trust Chains',
      mitreId: 'T1557',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional Network Path Manipulation Simulation',
      cveOrCampaign: 'Training Scenario · Resolver Cache Injection & Rogue CA',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'Effective TLS defense relies primarily on strict certificate chain validation against trusted roots, exact SAN/hostname verification, and validity/revocation checks. Similarly, DNSSEC signing (attaching RRSIG records) only protects clients when validating resolvers actually verify signatures (AD=1).',
      indicators: [
        'Expired or untrusted self-signed issuer with mismatched Subject Alternative Name (SAN)',
        'Unauthorized recursive forwarder overwriting an internal-only split-horizon zone with an external IP and mismatched TTL',
        'Unexpected certificate chain for an internal-only .internal domain',
      ],
      defenseTakeaway:
        'Enforce full TLS chain, SAN, and expiry verification; secure internal recursive resolvers against unauthorized forwarding; understand certificate pinning limitations before ever considering SPKI pins.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Correlation of three gateway telemetry captures for internal-only endpoint vault.corp.internal uncovered a rogue expired self-signed certificate on the expected internal IP (Capture A) and a poisoned split-horizon DNS response redirecting traffic externally (Capture B), while Capture C validated cleanly against Acme Corp Internal Root CA v3.',
      rootCause:
        'An unauthorized recursive DNS forwarder (198.51.100.53) injected an external IP (198.51.100.44, TTL 30s, unsigned / AD=0) into the internal-only split-horizon zone, while a separate endpoint on 10.20.4.15 served an expired self-signed certificate with a mismatched SAN (*.evil-proxy.example).',
      supportingEvidence: [
        {
          artifactLabel: 'Gateway Telemetry — Capture A (Sample 01)',
          finding: 'Resolves to expected RFC 1918 IP (10.20.4.15, RRSIG present and AD=1 validated) but presents an expired self-signed certificate with mismatched SAN (*.evil-proxy.example).',
          supportsConclusion: 'Confirms TLS certificate impersonation despite valid DNS resolution, requiring certificate rejection.',
        },
        {
          artifactLabel: 'Gateway Telemetry — Capture B (Sample 02)',
          finding: 'Returns external documentation IP 198.51.100.44 from unauthorized forwarder 198.51.100.53 (TTL 30s vs 3600s policy, unsigned / AD=0 unvalidated) for internal-only zone vault.corp.internal, paired with an untrusted external CA cert.',
          supportsConclusion: 'Corroborating policy, forwarder, TTL, and trust-chain violations confirm split-horizon DNS poisoning as the primary incident classification (unsigned DNS or an external IP alone would not prove poisoning; rejecting the untrusted certificate is also a valid secondary TLS defense).',
        },
        {
          artifactLabel: 'Gateway Telemetry — Capture C (Sample 03)',
          finding: 'Resolves to internal IP 10.20.4.15 (RRSIG present, AD=1 validated) and chains cleanly to Acme Corp Internal Root CA v3 with matching SAN, valid dates (through 2027-08-19), and 64-hex SHA-256 fingerprint starting 7c4a8d09.',
          supportsConclusion: 'Identifies the sole legitimate endpoint and trusted certificate fingerprint.',
        },
      ],
      stepByStepSolution: [
        'Compare each capture’s resolved IP, forwarder, TTL, and DNSSEC validation state (RRSIG presence vs. AD=1 validation) against the split-horizon baseline for vault.corp.internal (10.20.4.15, TTL 3600s).',
        'Inspect each TLS certificate’s issuer trust chain, SAN, and validity period against evaluation date 2026-12-16 to classify Capture A (Reject Rogue Certificate), Capture B (Quarantine Poisoned DNS), and Capture C (Pin & Trust).',
        'Submit at least the first 8 hex characters (7c4a8d09) or full 64-hex SHA-256 digest of Capture C as an evidence-identification check.',
      ],
      containment: [
        'Quarantine the poisoned DNS resolver/forwarder identified in Capture B and reject/block the rogue certificate endpoint seen in Capture A.',
      ],
      remediation: [
        'Enforce strict client-side TLS trust-chain validation, exact SAN/hostname matching, and expiry/revocation checks so invalid certificates fail closed.',
        'Lock down internal recursive DNS resolvers against unauthorized forwarders, isolate split-horizon internal zones, and enforce resolver-side DNSSEC validation (AD=1) where signed.',
        'Certificate Pinning Limitations: Submitting a fingerprint prefix in this lab is an evidence-identification exercise, not a production pinning mechanism. Leaf certificate pinning is brittle—routine certificate renewals or emergency CA rotations break clients and cause outages (which is why browsers deprecated HPKP). If pinning is ever used for tightly managed internal clients, prefer SPKI (public-key) pinning with tested backup pins and automated rotation.',
      ],
      recovery: [
        'Flush poisoned recursive resolver caches, restore authoritative internal zone forwarding for vault.corp.internal -> 10.20.4.15, and reconnect affected clients to the verified Capture C endpoint.',
      ],
      verification: [
        'Query vault.corp.internal across all internal resolvers to confirm consistent resolution to 10.20.4.15 with authoritative TTLs and AD=1 validation.',
        'Verify clients establish TLS with Capture C (7c4a8d09...) and fail closed when tested with expired, untrusted, or SAN-mismatched certificates.',
      ],
      keyTakeaways: [
        'Distinguish DNSSEC signing (RRSIG present) from DNSSEC validation (resolver AD=1), and never treat unsigned DNS or an external IP alone as proof of DNS poisoning.',
        'Certificate chain, SAN, and validity verification are the foundation of TLS trust; production certificate pinning carries severe operational outage risks during routine renewals unless carefully managed with backup SPKI pins.',
      ],
    },
  },
  {
    id: 7,
    slug: 'jwt-session-lockdown',
    title: 'Phantom Sessions',
    subtitle: 'Detect unsigned JWT tokens and push-fatigue account takeovers, enforce explicit algorithm allowlists, and distinguish MFA strengths.',
    difficulty: 'Hard',
    domain: 'Identity & JWT',
    basePoints: 1750,
    parSeconds: 200,
    briefing:
      'Fictional training scenario: Anomalous administrative API activity was detected across Acme Corp’s distributed microservice environment, where a central Identity Provider signs tokens with an asymmetric private key and publishes public keys via JWKS to independent verifying services. Inspect active sessions, JWT headers/claims, signature verification status, and IdP auth logs to contain the incident.',
    objective:
      'Revoke only the compromised sessions while keeping legitimate access online, enforce JWT verification and claim validation compatible with the IdP/microservice architecture, mandate phishing-resistant MFA, and enable session/credential containment.',
    hints: [
      'Decode each JWT and correlate signature verification status with IdP auth logs: sess-2 uses "alg": "none" with no cryptographic verification or IdP login event; sess-3 followed 14 denied MFA pushes from an external proxy.',
      'Keep sess-1 active—it has a cryptographically verified RS256 signature via JWKS, valid iss/aud/exp claims at 08:30 UTC, corporate VPN origin, and a FIDO2 hardware key assertion.',
      'Because multiple independent microservices verify IdP tokens via JWKS (published RSA key idp-2026-rsa-01), enforce the asymmetric RS256 JWKS allowlist (sharing an HS256 symmetric secret across verifiers breaks trust isolation), enforce phishing-resistant FIDO2/WebAuthn MFA, and enable refresh-token invalidation and credential rotation.',
    ],
    threatIntel: {
      id: 'intel-07',
      title: 'JWT Algorithm Verification, Asymmetric JWKS Trust & MFA Resilience',
      mitreId: 'T1550.001',
      mitreTactic: 'Lateral Movement',
      actorPattern: 'Fictional Identity-Plane Compromise Simulation',
      cveOrCampaign: 'Training Scenario · Token Forgery & Push Fatigue',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'In distributed IdP-to-microservice architectures, asymmetric signing (e.g., RS256 via JWKS, or ES256 if the IdP publishes an ECDSA key) ensures only the IdP can mint tokens while any microservice can verify them with public keys—sharing a symmetric HS256 secret across microservices lets any compromised verifier forge tokens. Always pin only the exact algorithm(s) matching the IdP’s published JWKS keys, distinguish signature presence from cryptographic verification, and distinguish token forgery, credential compromise + MFA fatigue, and post-auth session hijacking.',
      indicators: [
        'JWT header specifying "alg": "none" accepted without cryptographic verification or matching IdP login event (token forgery)',
        'Valid primary password followed by burst of denied MFA push prompts and an eventual approval from an untrusted network (credential compromise + MFA fatigue)',
        'Missing issuer (iss), audience (aud), expiration (exp), or stateful jti replay enforcement',
      ],
      defenseTakeaway:
        'Pin the exact asymmetric JWKS algorithm allowlist matching the IdP’s published keys (RS256 here) with iss/aud/exp validation and stateful jti replay tracking, deploy origin-bound FIDO2/WebAuthn MFA, and scope session revocation and credential rotation accurately to each compromise mechanism.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Audit of active SSO sessions across distributed microservices at evaluation time 2026-12-16T08:30:00Z identified two distinct compromises—unsigned token forgery (sess-2) and primary credential compromise escalated via MFA push fatigue (sess-3)—while sess-1 was verified legitimate.',
      rootCause:
        'Two independent weaknesses combined: the API gateway honored the untrusted JWT header "alg" instead of pinning an asymmetric RS256 JWKS allowlist matching idp-2026-rsa-01 (enabling alg:none token forgery without compromising the IdP signing key), while legacy push-notification MFA allowed an attacker with r.alvarez’s stolen password to gain a legitimate IdP-signed session via push bombing.',
      supportingEvidence: [
        {
          artifactLabel: 'SSO Session Telemetry — sess-2 (Token Forgery)',
          finding: 'JWT header specifies "alg": "none" with an absent signature segment, unverified gateway acceptance, and zero matching IdP login or MFA event.',
          supportsConclusion: 'Confirms client-side token forgery (not stolen IdP signing keys or session hijacking).',
        },
        {
          artifactLabel: 'SSO Session Telemetry — sess-3 (Credential Compromise + MFA Fatigue)',
          finding: 'Carries a genuinely verified RS256 signature (valid through 09:12 UTC), but IdP auth logs show a valid password from residential proxy 203.0.113.91 followed by 14 denied push notifications before 1 approval at 03:12 UTC.',
          supportsConclusion: 'Proves primary credential compromise plus MFA fatigue (distinct from token forgery and from post-auth cookie/session hijacking), showing why cryptographic signature validity alone does not guarantee an authorized session.',
        },
        {
          artifactLabel: 'SSO Session Telemetry — sess-1 (Legitimate Baseline)',
          finding: 'Cryptographically verified RS256 signature via JWKS kid idp-2026-rsa-01, valid iss/aud/exp (08:04:12–09:04:12 UTC), corporate VPN IP, and a matching IdP FIDO2/WebAuthn assertion.',
          supportsConclusion: 'Establishes sess-1 as legitimate activity that must remain uninterrupted.',
        },
      ],
      stepByStepSolution: [
        'Compare signature presence, cryptographic verification status, decoded claims (iss, aud, iat/exp against 2026-12-16T08:30:00Z), and IdP auth logs across all three sessions.',
        'Revoke sess-2 (forged alg:none token) and sess-3 (credential compromise + MFA push fatigue) while preserving legitimate sess-1.',
        'Enforce the strict RS256 JWKS allowlist matching idp-2026-rsa-01 (rejecting HS256 because symmetric keys break trust separation across distributed verifying microservices), keep claim validation and stateful jti replay tracking enabled, enforce phishing-resistant FIDO2/WebAuthn MFA, and enable refresh-token invalidation and credential rotation.',
      ],
      containment: [
        'Revoke compromised sessions sess-2 and sess-3 immediately and invalidate r.alvarez’s refresh tokens while keeping sess-1 online.',
      ],
      remediation: [
        'Enforce a strict asymmetric RS256 JWKS verification allowlist matching the IdP’s published RSA key (never honoring header "alg", never allowlisting unconfigured algorithms such as ES256 without a corresponding ECDSA JWKS key, and never using shared HS256 across independent microservices) alongside mandatory iss, aud, and exp claim validation plus stateful server-side jti replay/revocation tracking (checking jti presence alone does not stop replay).',
        'Migrate workforce and privileged identities from push-notification MFA to phishing-resistant, origin-bound FIDO2/WebAuthn MFA.',
      ],
      recovery: [
        'Force immediate password rotation and refresh-token revocation for r.alvarez (primary credential confirmed compromised) and audit API actions taken under forged sess-2; note that alg:none forgery alone does not imply IdP private signing key compromise unless separate IdP host compromise is evidenced.',
      ],
      verification: [
        'Submit test JWTs with "alg": "none", HS256 signed with the public key, wrong audience, and expired timestamps to confirm strict HTTP 401 rejection.',
        'Verify revoked refresh tokens from sess-3 fail renewal while legitimate FIDO2 sessions remain active.',
      ],
      keyTakeaways: [
        'Signature presence is not cryptographic verification, and even a validly signed RS256 token can belong to an attacker who bypassed MFA via push fatigue or stole credentials.',
        'Pin JWT algorithms strictly to the IdP’s published JWKS key type (RS256 for RSA JWKS; only include ES256 when an ECDSA key is published), and pair jti claims with stateful server-side replay/revocation storage.',
      ],
    },
  },
  {
    id: 8,
    slug: 'ransomware-kill-chain',
    title: 'Zero-Hour Containment',
    subtitle: 'Correlate neutral EDR process trees to isolate compromised hosts, weigh DC containment risks, and verify recovery.',
    difficulty: 'Hard',
    domain: 'Ransomware Defense',
    basePoints: 1900,
    parSeconds: 210,
    briefing:
      'Fictional training scenario: An enterprise EDR console shows recent process trees and network flows across 6 hosts with no pre-colored severity verdicts. Inspect every host’s process lineage, timestamps, and network peers to separate active compromise from benign infrastructure activity.',
    objective:
      'Independently determine which hosts are compromised and isolate only those systems while preserving unaffected services, identify the shadow-copy deletion binary from host telemetry, and confirm containment and recovery safeguards.',
    hints: [
      'Inspect each host’s process tree chronologically: Workstation-04 (08:14) -> JumpHost-02 (08:19) -> FileShare-01 (08:22) -> DC-Primary (08:24).',
      'Web-DMZ shows routine nginx/logrotate maintenance and Backup-NAS runs read-only pull snapshots—neither has connections from JumpHost-02. Keep them online.',
      'On FileShare-01, vssadmin.exe deletes Volume Shadow Copies. Isolate compromised hosts immediately via EDR (which keeps the management channel open for volatile memory/log collection without delaying containment) and validate immutable backups before restoration.',
    ],
    threatIntel: {
      id: 'intel-08',
      title: 'Lateral Movement Triage, Urgent Containment & Immutable Recovery',
      mitreId: 'T1490',
      mitreTactic: 'Impact',
      actorPattern: 'Fictional Ransomware Incident Simulation',
      cveOrCampaign: 'Training Scenario · Multi-Host Lateral Encryption Chain',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'During active ransomware execution, urgent EDR network isolation takes priority over slow full-disk imaging—EDR isolation halts east-west encryption while keeping the management channel open for volatile memory and log collection. Isolating a primary Domain Controller must be coordinated with standby DC-Secondary failover, clean rebuild, and double krbtgt rotation.',
      indicators: [
        'Email-borne initial execution chaining script interpreters and encoded PowerShell on user endpoints',
        'Lateral movement via privileged SMB mounting, remote service execution, and remote WMI process creation',
        'Inhibition of Volume Shadow Copy recovery, rapid file-server encryption, and Active Directory / LSASS credential dumping',
      ],
      defenseTakeaway:
        'Correlate raw process lineage and network peers before isolating hosts, trigger immediate EDR isolation without delaying for full imaging, coordinate DC-Secondary failover and double krbtgt reset, and validate immutable snapshots before restoring.',
    },
    solutionAnalysis: {
      incidentSummary:
        'EDR process-tree and network-flow correlation across six hosts reconstructed a multi-stage intrusion across Workstation-04, JumpHost-02, FileShare-01, and DC-Primary, while confirming Web-DMZ and Backup-NAS were unaffected.',
      rootCause:
        'Initial execution on Workstation-04 (OUTLOOK.EXE -> mshta.exe -> encoded PowerShell) led to privileged SMB authentication and lateral movement through JumpHost-02 via PsExec64.exe and remote wmic.exe into FileShare-01 and DC-Primary.',
      supportingEvidence: [
        {
          artifactLabel: 'Workstation-04 (Initial Execution & Lateral Pivot)',
          finding: 'OUTLOOK.EXE spawned mshta.exe and encoded PowerShell at 08:14 UTC, established outbound TCP/443 C2 to 198.51.100.74, and mounted \\\\10.20.10.12\\ADMIN$ via net.exe using CORP\\svc_admin at 08:18 UTC.',
          supportsConclusion: 'Establishes initial execution and outbound lateral movement into JumpHost-02.',
        },
        {
          artifactLabel: 'JumpHost-02 (Lateral Movement Orchestration)',
          finding: 'Executed PsExec64.exe targeting FileShare-01 (10.20.20.10) over SMB/445 and wmic.exe /node:"10.20.1.5" targeting DC-Primary over WMI/DCOM (TCP/135).',
          supportsConclusion: 'Confirms JumpHost-02 served as the attacker’s lateral-movement staging host.',
        },
        {
          artifactLabel: 'FileShare-01 (Recovery Inhibition & Ransomware Execution) & DC-Primary (Credential Theft)',
          finding: 'FileShare-01 ran vssadmin.exe delete shadows /all /quiet (recovery inhibition) followed by simulated ransomware binary locker64.exe; DC-Primary ran ntdsutil.exe ifm and recorded local rundll32.exe (spawned by WmiPrvSE.exe under the logon session from 10.20.10.12) opening a PROCESS_VM_READ handle to lsass.exe.',
          supportsConclusion: 'Distinguishes recovery inhibition, ransomware execution, and domain credential theft—all requiring immediate isolation.',
        },
        {
          artifactLabel: 'Web-DMZ & Backup-NAS (Unaffected Baseline Peers)',
          finding: 'Web-DMZ ran scheduled cron logrotate / nginx reload with standard external HTTPS client traffic; Backup-NAS ran its simulated read-only WORM snapshot-lock check behind a pull-only management VLAN ACL with zero peer flows from compromised hosts.',
          supportsConclusion: 'Supports keeping both hosts online during containment, while noting WORM read-only locks protect against post-snapshot tampering rather than proving earlier snapshot contents are pre-incident clean.',
        },
      ],
      stepByStepSolution: [
        'Reconstruct the chronological process and network graph from 08:14 to 08:24 UTC across all six hosts.',
        'Isolate the four compromised hosts (Workstation-04, JumpHost-02, FileShare-01, DC-Primary) while keeping unaffected Web-DMZ and Backup-NAS online.',
        'Identify vssadmin.exe as the shadow-copy deletion binary observed on FileShare-01 and enable both operational containment/forensic and clean backup validation safeguards.',
      ],
      containment: [
        'Immediately trigger EDR network isolation on Workstation-04, JumpHost-02, FileShare-01, and DC-Primary—do not delay containment waiting for full forensic disk imaging, since EDR isolation halts lateral spread while preserving the management channel for volatile memory and log collection.',
        'Coordinate Active Directory Kerberos/LDAP failover to standby DC-Secondary (10.20.1.6) during DC-Primary isolation to preserve authentication availability, while recognizing that availability is not verified integrity—audit DC-Secondary for AD replication persistence, rogue accounts, or unauthorized ACL changes.',
      ],
      remediation: [
        'Implement Active Directory tiering, restrict PsExec/WMI lateral administration from user segments, and harden script execution policies against mshta.exe and encoded PowerShell.',
        'Maintain pull-only immutable backups isolated from domain administrative credentials.',
      ],
      recovery: [
        'Because Tier-0 Active Directory credential exposure (ntdsutil IFM + LSASS access on DC-Primary) is confirmed, rebuild DC-Primary cleanly from trusted media and execute a double krbtgt password reset (spaced by at least one Kerberos TGT lifetime, default 10 hours) after evicting attacker persistence across all domain controllers and resetting privileged credentials.',
        'Validate immutable Backup-NAS snapshots in a clean staging environment (immutability prevents post-snapshot tampering but does not prove earlier snapshots are free of dormant malware), scan recovery media, rebuild compromised hosts from golden images, and restore verified data.',
      ],
      verification: [
        'Confirm isolated hosts have zero active east-west sessions while Web-DMZ operates normally and DC-Secondary has been audited for AD integrity while serving authentication.',
        'Verify clean staging restore integrity from Backup-NAS and confirm zero residual persistence or rogue domain accounts remain.',
      ],
      keyTakeaways: [
        'Distinguish initial execution, lateral movement, credential theft, recovery inhibition, and ransomware execution from raw telemetry rather than pre-labeled alerts.',
        'In active ransomware incidents, immediate EDR isolation takes priority over full disk imaging; standby DC-Secondary failover maintains availability (not verified integrity), WORM immutability does not replace staging validation, and confirmed Tier-0 AD compromise requires clean DC rebuild plus double krbtgt rotation.',
      ],
    },
  },
  {
    id: 9,
    slug: 'cloud-ssrf-imds',
    title: 'Metadata Mirage',
    subtitle: 'Harden SSRF egress, require IMDSv2, revoke stolen temporary IAM credentials, and scope role policies.',
    difficulty: 'Hard',
    domain: 'Cloud & SSRF',
    basePoints: 2050,
    parSeconds: 220,
    briefing:
      'Fictional training scenario: A URL preview microservice (/api/preview) unexpectedly returned temporary IAM role credentials from the compute instance metadata service, and CloudTrail flagged external API calls from those credentials. Harden the service and contain the exposure without breaking legitimate public URL previews or static asset reads.',
    objective:
      'Remediate outbound SSRF exposure while preserving legitimate public link previews, harden instance metadata access, contain the already-compromised temporary credentials, and enforce least-privilege IAM permissions matching the application’s documented S3 requirements.',
    hints: [
      'Enable SSRF egress controls blocking link-local, loopback, RFC 1918, IPv6 IMDS, redirects, and DNS rebinding via connected-socket IP validation, and enforce IMDSv2 (HttpTokens: required).',
      'IMDSv2 alone prevents headerless GET SSRF to EC2 metadata, NOT general SSRF to internal services—and it does NOT invalidate credentials that were already stolen!',
      'Temporary STS credentials cannot be individually deleted: attach an inline Deny on aws:TokenIssueTime to block authorization for all web-app-role sessions issued before containment, audit CloudTrail, and narrow IAM to s3:GetObject on corp-public-assets/*.',
    ],
    threatIntel: {
      id: 'intel-09',
      title: 'Cloud SSRF, IMDSv2 Scope Limits & Stolen STS Session Revocation',
      mitreId: 'T1552.005',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional Cloud-Native Exploitation Simulation',
      cveOrCampaign: 'Training Scenario · SSRF Metadata Theft & Credential Containment',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'IMDSv2 requires a PUT /latest/api/token session handshake to mitigate unauthenticated GET metadata SSRF, but does not stop SSRF to other internal VPC services and cannot revoke already-exfiltrated STS credentials. Comprehensive SSRF defense must validate the actual connected socket IP against IPv4/IPv6 private, loopback, link-local, AWS IPv6 IMDS ([fd00:ec2::254]), IPv4-mapped IPv6, alternate IP encodings, redirects, and DNS rebinding.',
      indicators: [
        'Outbound HTTP fetches to 169.254.169.254 (or [fd00:ec2::254]) from web application workers',
        'Already-issued STS AccessKeyId (ASIA...) invoked from external IP 198.51.100.92 in CloudTrail',
        'Over-privileged IAM role policies containing Action: "*" or Resource: "*"',
      ],
      defenseTakeaway:
        'Enforce IMDSv2, validate the connected socket IP against all internal IPv4/IPv6/redirect/DNS-rebinding bypasses, deny older STS role sessions via aws:TokenIssueTime inline Deny policies, audit CloudTrail, and enforce least-privilege IAM.',
    },
    solutionAnalysis: {
      incidentSummary:
        'A URL preview microservice (/api/preview) suffered an SSRF exploit targeting http://169.254.169.254/latest/meta-data/iam/security-credentials/web-app-role, leaking active temporary STS credentials (ASIA...LEAKED) that were observed calling CloudTrail ListBuckets (IAM action: s3:ListAllMyBuckets) from external IP 198.51.100.92.',
      rootCause:
        'Three layered control failures enabled the incident: /api/preview fetched user-supplied URLs without connected-socket IP validation or redirect controls, EC2 permitted headerless IMDSv1 requests, and web-app-role granted wildcard Action "*" and Resource "*" far beyond its required s3:GetObject access to corp-public-assets/*.',
      supportingEvidence: [
        {
          artifactLabel: 'Web Worker Egress & IMDS Trace',
          finding: 'GET /api/preview?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/web-app-role returned HTTP 200 JSON containing AccessKeyId ASIA...LEAKED, SecretAccessKey, Token, and 6-hour Expiration.',
          supportsConclusion: 'Confirms SSRF exploitation reaching IMDSv1.',
        },
        {
          artifactLabel: 'CloudTrail STS Audit Alert (08:19:05 UTC)',
          finding: 'Temporary key ASIA...LEAKED invoked CloudTrail eventName ListBuckets (IAM action: s3:ListAllMyBuckets) from external IP 198.51.100.92.',
          supportsConclusion: 'Proves the stolen STS token is actively abused outside the VPC; preventive IMDSv2 changes alone will not stop it before expiration.',
        },
        {
          artifactLabel: 'Instance IAM Role Policy & Application Requirements',
          finding: 'web-app-role grants Action "*" on Resource "*", whereas /api/preview only requires s3:GetObject on arn:aws:s3:::corp-public-assets/*.',
          supportsConclusion: 'Explains the excessive blast radius and defines the exact least-privilege target.',
        },
      ],
      stepByStepSolution: [
        'Enable SSRF egress hardening covering RFC 1918, loopback (127.0.0.0/8, ::1), IPv4/IPv6 link-local (169.254.0.0/16, fe80::/10), AWS IPv6 IMDS ([fd00:ec2::254], ::ffff:169.254.169.254), alternate IP encodings (decimal/octal/hex), redirects, and DNS rebinding by checking the connected socket IP.',
        'Switch the instance metadata configuration to IMDSv2 (HttpTokens: required) to mitigate unauthenticated GET metadata requests.',
        'Enable STS session revocation (inline Deny policy with DateLessThan on aws:TokenIssueTime, which denies authorization for all web-app-role sessions issued before the cutoff) and scope IAM strictly to s3:GetObject on arn:aws:s3:::corp-public-assets/*.',
      ],
      containment: [
        'Attach an inline Deny policy conditioned on DateLessThan aws:TokenIssueTime to web-app-role to deny authorization for ASIA...LEAKED and all prior sessions of that role (note: this applies role-wide, so legitimate instances using older sessions also receive AccessDenied until they refresh STS credentials after the cutoff), and audit CloudTrail for all API calls made by that key.',
        'Note: Controls in this room run in a simulated policy sandbox; in production AWS, apply the inline policy via IAM, modify instance metadata options via EC2 APIs, and deploy egress validation in the application/network layer.',
      ],
      remediation: [
        'Validate the resolved and actually connected socket IP (after DNS lookup and on every redirect hop) against all private, loopback, link-local, and IPv6/IPv4-mapped metadata ranges while preserving legitimate public URL fetching.',
        'Enforce IMDSv2 (HttpTokens: required) with appropriate hop limit (1 on standard EC2, 2 only when containerized workloads explicitly require it).',
        'Restrict web-app-role strictly to s3:GetObject on arn:aws:s3:::corp-public-assets/* and alert on external STS token usage.',
      ],
      recovery: [
        'Review CloudTrail S3 data events for unauthorized reads/writes by ASIA...LEAKED, redeploy the hardened preview worker, and verify normal public preview and corp-public-assets/* reads continue working.',
      ],
      verification: [
        'Test SSRF attempts targeting 169.254.169.254, [fd00:ec2::254], decimal/hex IP encodings, HTTP 302 redirects, and DNS-rebinding domains to confirm connected-socket rejection.',
        'Verify ASIA...LEAKED receives AccessDenied in CloudTrail while fresh legitimate sessions issued after the cutoff read corp-public-assets/* cleanly.',
      ],
      keyTakeaways: [
        'IMDSv2 mitigates unauthenticated GET metadata SSRF but does not replace connected-socket SSRF egress validation or revoke already-exfiltrated STS sessions.',
        'Temporary AWS STS credentials cannot be individually deleted—an aws:TokenIssueTime inline Deny policy denies authorization role-wide for all sessions issued before the cutoff (including legitimate instances until credential refresh).',
      ],
    },
  },
  {
    id: 10,
    slug: 'supply-chain-apt',
    title: 'Core Vault Lockdown',
    subtitle: 'Audit 64-hex SBOM checksums, SLSA provenance, and runtime telemetry to contain a CI/CD supply-chain breach.',
    difficulty: 'Expert',
    domain: 'Supply Chain APT',
    basePoints: 2500,
    parSeconds: 260,
    briefing:
      'Fictional training scenario: CI/CD provenance alerts and pod egress DNS telemetry indicate a suspected software supply-chain compromise in the production build pipeline. Correlate signed SBOM digests, build-runner provenance, lifecycle scripts, and runtime DNS logs against the approved infrastructure baseline to execute complete containment.',
    objective:
      'Identify the compromised build artifact and its tampered SHA-256 prefix, recover the suspected C2 domain from runtime DNS beacon telemetry, and execute complete supply-chain containment (DNS sinkhole, credential rotation, and trusted workload rebuilds).',
    hints: [
      'Compare the full 64-character SHA-256 digests against the signed reference manifest and check the approved runner pool (runner-prod-01..03): auth-helper-2.4.1.tgz has a mismatched digest starting 9f8e7d, an unapproved runner (ci-runner-ext-09), and a new postinstall hook (whereas pino-logger lacks SLSA as a legacy mirror import but matches its signed SHA-256).',
      'In the Runtime & DNS Telemetry tab, load the 28-character Base64 TXT subdomain (ZXhmaWwtdmF1bHQuYmFkYzIubmV0) into the decoder to recover exfil-vault.badc2.net.',
      'DNS sinkholing alone does NOT contain a supply-chain compromise—also enable full containment (quarantine artifact, rotate CI/CD & runtime credentials, and rebuild affected deployments from verified provenance).',
    ],
    threatIntel: {
      id: 'intel-10',
      title: 'CI/CD Dependency Tampering, SLSA Provenance & Full Supply-Chain Containment',
      mitreId: 'T1195.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Supply-Chain Intrusion Simulation',
      cveOrCampaign: 'Training Scenario · Trojanized Build Artifact & Suspicious DNS Beaconing',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'Missing provenance attestation alone (such as legacy internal mirror imports) is not definitive proof of compromise—analysts must corroborate SHA-256 mismatches against a trusted signed reference manifest, runner provenance, lifecycle scripts, and runtime egress. Distinguish observed suspicious DNS beaconing from confirmed data exfiltration (which requires payload/volume evidence), and remember that sinkholing a C2 domain never removes backdoored code or invalidates potentially exposed pipeline/runtime secrets.',
      indicators: [
        '64-hex SHA-256 mismatch between trusted signed reference SBOM manifest and observed build artifact',
        'Publish from an unapproved external runner (ci-runner-ext-09 / 198.51.100.61) introducing a postinstall lifecycle script',
        'Encoded TXT DNS beacons originating from production workloads carrying the tampered package',
      ],
      defenseTakeaway:
        'Verify cryptographic lockfiles against trusted manifests and SLSA/Sigstore provenance in CI, restrict lifecycle scripts, quarantine tampered packages, rotate all potentially exposed CI/CD and runtime credentials, rebuild affected workloads cleanly, and sinkhole C2 egress.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Correlation of trusted SBOM checksums, CI runner provenance, lifecycle scripts, and pod egress DNS telemetry confirmed that tampered package auth-helper-2.4.1.tgz was published by unapproved runner ci-runner-ext-09 and built into auth-api-prod and billing-worker-prod, the exact two production workloads observed emitting suspicious TXT DNS beacons decoding to exfil-vault.badc2.net.',
      rootCause:
        'A compromised CI publish token (npm_ci_release_04) allowed unapproved external runner ci-runner-ext-09 (198.51.100.61) to publish a tampered auth-helper-2.4.1.tgz containing an unauthorized postinstall script without failing CI checksum or provenance admission checks.',
      supportingEvidence: [
        {
          artifactLabel: 'Trusted Reference SBOM vs. Observed Build Artifacts',
          finding: 'auth-helper-2.4.1.tgz carries observed 64-hex SHA-256 prefix 9f8e7d that mismatches the signed trusted reference manifest and introduces postinstall: "node ./scripts/telemetry-init.js". By contrast, pino-logger-9.1.0.tgz lacks SLSA attestation as a legacy internal mirror import from approved runner-prod-03, but its 64-hex SHA-256 matches the trusted manifest exactly.',
          supportsConclusion: 'Demonstrates that checksum mismatches are evaluated relative to the trusted reference manifest and that missing provenance alone does not prove compromise.',
        },
        {
          artifactLabel: 'Build Provenance & Deployment Logs',
          finding: 'npm_ci_release_04 published auth-helper@2.4.1 from external IP 198.51.100.61 (ci-runner-ext-09, outside approved runner-prod-01..03), and Docker builds for auth-api-prod:v4.12.9 and billing-worker-prod:v2.8.3 executed its postinstall script.',
          supportsConclusion: 'Identifies the compromised publish token and exact downstream production deployments requiring rotation and rebuild.',
        },
        {
          artifactLabel: 'Pod Egress DNS Telemetry',
          finding: 'auth-api-prod and billing-worker-prod emitted TXT query ZXhmaWwtdmF1bHQuYmFkYzIubmV0.dns-tunnel.example; the 28-character alphanumeric Base64 label (<=63-octet DNS label limit, captured verbatim at pod egress before RFC 1035 resolver case-folding) decodes cleanly to exfil-vault.badc2.net.',
          supportsConclusion: 'Strongly corroborates runtime impact on the two deployments carrying auth-helper@2.4.1 and exposes the suspected C2 domain (note: DNS TXT beaconing alone indicates suspicious C2 signaling rather than confirmed data exfiltration without payload/volume evidence, and runtime process-to-socket telemetry would be needed to directly prove telemetry-init.js emitted the query; production DNS tunneling also typically favors Base32 or hex to survive case-insensitive resolvers).',
        },
      ],
      stepByStepSolution: [
        'Compare observed 64-hex SHA-256 digests, runner identities, and lifecycle scripts against the approved runner pool (runner-prod-01..03) and signed trusted SBOM manifest to isolate auth-helper-2.4.1.tgz (observed SHA-256 prefix 9f8e7d).',
        'Inspect Build Provenance logs to trace the unapproved publish (ci-runner-ext-09, token npm_ci_release_04) into auth-api-prod and billing-worker-prod.',
        'Load the 28-character Base64 DNS label ZXhmaWwtdmF1bHQuYmFkYzIubmV0 from Runtime & DNS Telemetry into the decoder to recover exfil-vault.badc2.net, then enable DNS sinkholing, secret rotation, and trusted rebuilds.',
      ],
      containment: [
        'Activate the DNS sinkhole for exfil-vault.badc2.net and quarantine auth-helper-2.4.1.tgz in the artifact registry so no further builds consume it.',
        'Immediately revoke npm_ci_release_04 and rotate all CI/CD pipeline secrets and production runtime credentials accessible to auth-api-prod and billing-worker-prod as a precaution against potential credential exposure.',
      ],
      remediation: [
        'Enforce cryptographic lockfile SHA-256 verification against trusted manifests and SLSA/Sigstore provenance attestations as blocking CI admission gates.',
        'Disable untrusted package lifecycle scripts (postinstall) in CI builds and restrict publishing to authorized OIDC-authenticated runners inside the approved pool.',
        'Restrict production container egress DNS and alert on high-entropy TXT tunneling queries.',
      ],
      recovery: [
        'Pin the verified clean version of auth-helper, rebuild auth-api-prod and billing-worker-prod from clean source on approved runners, and redeploy with freshly rotated secrets.',
      ],
      verification: [
        'Confirm auth-helper-2.4.1.tgz is quarantined and rebuilt production images pass 64-hex SHA-256 and provenance verification.',
        'Verify internal DNS resolvers sinkhole exfil-vault.badc2.net, old CI/runtime tokens are rejected, and production pods emit zero anomalous TXT queries.',
      ],
      keyTakeaways: [
        'Corroborate trusted-manifest checksum mismatches, runner provenance, lifecycle scripts, and runtime telemetry—missing SLSA attestation alone does not prove compromise, and suspicious DNS beaconing should be distinguished from confirmed data exfiltration.',
        'Sinkholing a single C2 domain never contains a supply-chain compromise; complete containment requires artifact quarantine, full secret rotation, and clean workload rebuilds.',
      ],
    },
  },
];
