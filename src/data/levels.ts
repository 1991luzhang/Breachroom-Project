import escapeVaultHeroImg from '../assets/images/escape_vault_hero_1796853429179.jpg';
import intelCryptoVaultImg from '../assets/images/intel_crypto_vault_1796853430479.jpg';
import intelFirewallGateImg from '../assets/images/intel_firewall_gate_1796853429828.jpg';
import intelPhishingLureImg from '../assets/images/intel_phishing_lure_1796853428836.jpg';
import type { AchievementDefinition, RoomDefinition } from '../types/game';

export const HERO_VAULT_IMAGE = escapeVaultHeroImg;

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
    image: intelPhishingLureImg,
    briefing:
      'Fictional training scenario: SOC alerts indicate four executive inbox messages landed just before an anomalous OAuth consent spike. Inspect SPF, DKIM, DMARC alignment, sender infrastructure, and lookalike domains to separate benign payroll mail from active credential harvesters.',
    objective:
      'Classify all 4 messages accurately and extract the exact lookalike SSO domain from Message 01.',
    hints: [
      'Compare the From domain, sending relay alignment, and embedded hyperlink carefully against genuine microsoft-sso.com.',
      'Only Message 02 (payroll direct deposit) passes SPF, DKIM, and DMARC alignment cleanly from acme-corp.com.',
      'Look closely at the characters in Message 01: "r" + "n" visually mimics "m" in rnicrosoft-sso.com.',
    ],
    threatIntel: {
      id: 'intel-01',
      title: 'Lookalike Domain Phishing & Email Authentication Failures',
      mitreId: 'T1566.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Credential-Harvesting Simulation',
      cveOrCampaign: 'Training Scenario · Lookalike SSO Phishing',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'Adversaries register visually deceptive lookalike domains ("rn" replacing "m") and send lures from unauthorized mail relays. Note that even a newly registered lookalike domain can pass SPF/DKIM if the attacker configures DNS records for their own domain—analysts must inspect both authentication alignment AND domain authenticity.',
      indicators: [
        'Unauthorized sending IP causing SPF=FAIL and missing DKIM signatures',
        'Visual homoglyph/lookalike SSO domain ("rn" mimicking "m") in login redirect URI',
        'Misaligned Return-Path and Reply-To headers across unrelated external domains',
      ],
      defenseTakeaway:
        'Enforce phishing-resistant FIDO2/WebAuthn credentials bound to genuine origin domains, publish DMARC p=reject on corporate domains, and flag lookalike domain registrations.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Triage of four executive inbox messages confirmed three credential-harvesting and invoice-fraud lures delivered alongside an anomalous OAuth consent spike, while Message 02 (Q4 Direct Deposit Statement) was legitimate corporate mail.',
      rootCause:
        'External actors spoofed executive and SaaS workflows from unauthorized sending relays and leveraged the visually deceptive lookalike domain rnicrosoft-sso.com ("rn" replacing "m") because corporate mail lacked DMARC p=reject enforcement and authentication was not bound to origin domains.',
      supportingEvidence: [
        {
          artifactLabel: 'Message 01 — SSO Password Expiry Alert',
          finding: 'Fails SPF with no DKIM alignment and redirects credentials to lookalike domain rnicrosoft-sso.com.',
          supportsConclusion: 'Confirms a homoglyph credential-harvesting lure targeting executive SSO logins.',
        },
        {
          artifactLabel: 'Messages 03 & 04 — Cloud Vendor Billing & Wallet Account Protection',
          finding: 'Exhibit mismatched Return-Path and Reply-To headers routed through unrelated external domains and a digit-substituted lookalike domain (paypa1-verify.org).',
          supportsConclusion: 'Proves both messages are spoofed external fraud lures rather than internal corporate correspondence.',
        },
        {
          artifactLabel: 'Message 02 — Q4 Direct Deposit Statement',
          finding: 'Passes SPF, DKIM, and DMARC alignment cleanly from legitimate corporate domain acme-corp.com.',
          supportsConclusion: 'Establishes Message 02 as genuine payroll mail that should not be quarantined.',
        },
      ],
      stepByStepSolution: [
        'Inspect SPF, DKIM, and DMARC authentication results across all four messages to separate aligned corporate senders from unauthorized relays.',
        'Cross-check Return-Path, Reply-To, and embedded destination URLs to flag Messages 01, 03, and 04 as phishing while confirming Message 02 is authentic.',
        'Examine Message 01’s login URI character-by-character to uncover the "rn" for "m" visual substitution and extract the exact IOC rnicrosoft-sso.com.',
      ],
      containment: [
        'Quarantine Messages 01, 03, and 04 across all enterprise mailboxes and block rnicrosoft-sso.com on email gateways, DNS resolvers, and web proxies.',
        'Revoke any anomalous OAuth app consents and active sessions for executives who clicked Message 01.',
      ],
      remediation: [
        'Publish DMARC p=reject with strict SPF and DKIM alignment across all corporate mail domains.',
        'Enforce phishing-resistant FIDO2/WebAuthn MFA cryptographically bound to genuine identity-provider origin domains.',
        'Deploy automated lookalike-domain monitoring and restrict user OAuth consent to admin-approved applications.',
      ],
      verification: [
        'Confirm mail gateway logs reject unaligned spoofed mail under DMARC p=reject while legitimate acme-corp.com payroll mail still delivers.',
        'Verify DNS/proxy queries for rnicrosoft-sso.com return sinkhole or block responses and confirm IdP logs show zero residual unauthorized OAuth grants.',
      ],
      keyTakeaways: [
        'SPF and DKIM can pass on an attacker-owned lookalike domain—always evaluate both authentication alignment and exact domain authenticity.',
        'Character-substitution domains ("rn" vs. "m") are defeated reliably by origin-bound FIDO2/WebAuthn authentication rather than user vigilance alone.',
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
    image: intelCryptoVaultImg,
    briefing:
      'Fictional training scenario: An attacker dumped a legacy user table containing raw unsalted MD5 digests. Two staff accounts share an identical digest, proving password reuse and missing per-user salts.',
    objective:
      'Crack the shared password from the duplicate MD5 digest, then configure a hardened salted password hashing policy using either Argon2id (memory, iterations, parallelism) or bcrypt (logarithmic cost factor >= 12).',
    hints: [
      'Inspect the leaked table for two different users sharing the exact same MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99.',
      'MD5 5f4dcc3b5aa765d61d8327deb882cf99 corresponds to the weak plaintext string "password".',
      'Enable unique per-user salts. Choose Argon2id (at least 19 MiB memory, 2+ iterations, parallelism >= 1) OR bcrypt (cost factor >= 12).',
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
        'Password hashing is a one-way cryptographic derivation—unlike encryption, hashes are never meant to be decrypted. Without unique CSPRNG per-user salts and deliberately slow KDFs, identical passwords produce identical digests and can be cracked at billions of guesses per second on GPUs.',
      indicators: [
        'Duplicate digest values across distinct user accounts',
        'General-purpose fast hashes (MD5, SHA-1, raw SHA-256) used for passwords',
        'Missing unique random per-user salt column or embedded salt string',
      ],
      defenseTakeaway:
        'Prefer Argon2id (memory-hard: tunes memory MiB, iterations, and parallelism independently to resist GPUs/ASICs) or bcrypt (CPU-bound logarithmic cost factor >= 12, noting its 72-byte input limit). Always use unique per-user salts.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Forensic review of the leaked legacy user table confirmed unsalted MD5 password storage and exposed two staff accounts sharing an identical digest corresponding to the weak password "password".',
      rootCause:
        'The legacy authentication store hashed passwords with unsalted MD5—a fast general-purpose cryptographic digest lacking unique per-user CSPRNG salts and an adaptive work factor—enabling instant collision detection and high-speed GPU/rainbow-table cracking.',
      supportingEvidence: [
        {
          artifactLabel: 'Leaked Legacy User Table',
          finding: 'Two distinct staff rows store the exact same 32-hex MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99 with no salt column or KDF parameter string.',
          supportsConclusion: 'Proves passwords are stored unsalted and reveals credential reuse across accounts.',
        },
        {
          artifactLabel: 'MD5 Hash Lookup Analysis',
          finding: 'Digest 5f4dcc3b5aa765d61d8327deb882cf99 resolves immediately to the common plaintext string "password".',
          supportsConclusion: 'Demonstrates that unsalted fast hashes make offline cracking of leaked tables trivial.',
        },
      ],
      stepByStepSolution: [
        'Scan the leaked user table for identical hash strings across different user IDs to confirm the absence of per-user salting.',
        'Match the duplicated 32-hex MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99 against known weak-password hashes to recover plaintext "password".',
        'Evaluate replacement password KDF parameters to identify a safe memory-hard (Argon2id) or adaptive CPU-bound (bcrypt) configuration with unique per-user salts.',
      ],
      containment: [
        'Invalidate active sessions for all accounts present in the leaked table and lock out compromised accounts sharing weak digests until credentials are reset.',
      ],
      remediation: [
        'Migrate password storage to Argon2id (memory >= 19 MiB, iterations >= 2, parallelism >= 1) or bcrypt (cost factor >= 12, mindful of its 72-byte input limit) with unique CSPRNG per-user salts.',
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
        'Password hashing is one-way key derivation, not encryption; fast digests like MD5, SHA-1, and raw SHA-256 are fundamentally unsafe for password storage.',
        'Unique per-user salts defeat precomputed tables and cross-account reuse detection, while memory-hard KDFs like Argon2id raise the hardware cost of GPU/ASIC cracking.',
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
    image: intelFirewallGateImg,
    briefing:
      'Fictional training scenario: A misordered top-of-table legacy rule is shadowing the perimeter firewall ACL, exposing TCP 22, 23, and 3389 from 0.0.0.0/0 while public HTTPS (TCP/443 to Web-DMZ) and Admin VPN SSH (10.8.0.0/24 to Bastion TCP/22) must remain reachable.',
    objective:
      'Configure first-match rule ordering and ALLOW/DENY actions so legitimate HTTPS and Admin VPN SSH succeed while unauthorized external SSH, adjacent-subnet SSH, Telnet, SMB, RDP, and UDP/443 probes are denied.',
    hints: [
      'Firewalls evaluate rules top-to-bottom on first match, ending with an implicit DENY ANY ANY if no rule matches.',
      'Place specific ALLOW rules (Public Web HTTPS TCP/443 and Admin VPN SSH 10.8.0.0/24 -> 10.20.30.10/32 TCP/22) above broader DENY rules.',
      'Set Legacy Troubleshoot (0.0.0.0/0 TCP 22,23,3389) and Lateral SMB (TCP 445) to DENY, while keeping Public Web HTTPS and Admin VPN SSH set to ALLOW.',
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
        'Inspection of the perimeter firewall policy confirmed that administrative ports (TCP 22, 23, and 3389) were exposed to 0.0.0.0/0 and lateral SMB (TCP/445) lacked deny enforcement, while production Web-DMZ HTTPS and VPN-sourced Bastion SSH had to remain reachable.',
      rootCause:
        'An overly broad Legacy Troubleshoot rule placed near the top of a first-match ACL permitted 0.0.0.0/0 to administrative TCP ports (22, 23, 3389), shadowing narrower downstream deny rules before they could be evaluated.',
      supportingEvidence: [
        {
          artifactLabel: 'Perimeter Firewall ACL Table — Legacy Troubleshoot Entry',
          finding: 'Top-of-table rule matches source 0.0.0.0/0 on TCP ports 22, 23, and 3389 with an ALLOW action.',
          supportsConclusion: 'Demonstrates top-down first-match rule shadowing exposing administrative services to the public internet.',
        },
        {
          artifactLabel: 'Perimeter Firewall ACL Table — Lateral SMB & Service Entries',
          finding: 'Lateral SMB (TCP/445) lacks explicit DENY enforcement, while Web-DMZ HTTPS requires strict TCP/443 matching so UDP/443 probes fall through to implicit deny.',
          supportsConclusion: 'Identifies the remaining policy gaps that must be closed without breaking legitimate TCP/443 and Admin VPN 10.8.0.0/24 -> 10.20.30.10/32 TCP/22 flows.',
        },
      ],
      stepByStepSolution: [
        'Trace the ACL table top-to-bottom under first-match semantics to identify which entry matches inbound probes on TCP 22, 23, 3389, 445, and UDP/443.',
        'Map required production traffic flows (Public Web HTTPS TCP/443 to Web-DMZ and Admin VPN 10.8.0.0/24 to Bastion 10.20.30.10/32 TCP/22) so remediation preserves availability.',
        'Determine the minimal most-specific-to-least-specific rule order and protocol constraints needed so unauthorized probes hit explicit or implicit DENY rules.',
      ],
      containment: [
        'Switch the Legacy Troubleshoot (0.0.0.0/0 TCP 22, 23, 3389) and Lateral SMB (TCP/445) entries to DENY immediately and clear any unauthorized inbound sessions.',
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
    image: intelFirewallGateImg,
    briefing:
      'Fictional training scenario: A SPAN-port capture from VLAN-Finance (10.10.1.0/24) shows routine DNS, ARP, TLSv1.3, HTTP, and ICMP frames. Raw packets contain no IDS alert labels—correlate MAC-to-IP bindings across frames to pinpoint what changed on the wire.',
    objective:
      'Correlate multiple frames to flag the 2 anomalous frames (conflicting ARP mapping and redirected cleartext credential transfer), then submit the exposed override key.',
    hints: [
      'Compare the gateway MAC address advertised for 10.10.1.1 in Frame #2 (00:1a:2b:3c:4d:01) against later ARP and Ethernet destination MAC headers.',
      'Frame #5 advertises 10.10.1.1 at a different MAC (02:42:ac:11:99:02). Immediately afterward, Frame #6 sends an unencrypted HTTP POST (TCP/80) to that rogue MAC.',
      'Inspect the Layer 7 HTTP POST body in Frame #6 to recover the exact override_key formatted as GATE-XXXX.',
    ],
    threatIntel: {
      id: 'intel-04',
      title: 'ARP Cache Poisoning & Cleartext HTTP Credential Interception',
      mitreId: 'T1557.002',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional On-Path LAN Interception Simulation',
      cveOrCampaign: 'Training Scenario · Gratuitous ARP Spoofing & Cleartext HTTP',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'In an ARP cache poisoning attack, an on-path host broadcasts or unicasts an unsolicited ARP reply binding the default gateway IP to a rogue MAC address. Subsequent client traffic shifts its Ethernet destination MAC to the interceptor, exposing any unencrypted Layer 7 protocols such as cleartext HTTP POST requests.',
      indicators: [
        'Conflicting MAC address claiming the default gateway IP (10.10.1.1)',
        'Workstation Ethernet destination MAC switching to the new MAC on subsequent frames',
        'Cleartext HTTP POST over TCP/80 carrying authentication secrets',
      ],
      defenseTakeaway:
        'Enable Dynamic ARP Inspection (DAI) with DHCP Snooping on access switches, enforce TLS/HTTPS (with HSTS/mTLS) for internal APIs, and eliminate static cleartext override keys.',
    },
    solutionAnalysis: {
      incidentSummary:
        'SPAN-port packet forensics from VLAN-Finance (10.10.1.0/24) confirmed an on-path ARP cache poisoning attack that redirected workstation traffic to a rogue MAC address and intercepted an unencrypted HTTP POST containing an override key.',
      rootCause:
        'Access switch ports on VLAN-Finance lacked Layer 2 ARP validation (Dynamic ARP Inspection with DHCP Snooping), enabling a rogue host to spoof default gateway 10.10.1.1, while the internal application transmitted secrets over cleartext HTTP (TCP/80).',
      supportingEvidence: [
        {
          artifactLabel: 'Packet Capture — Frame #2 (Baseline ARP)',
          finding: 'Maps default gateway IP 10.10.1.1 to legitimate hardware MAC 00:1a:2b:3c:4d:01.',
          supportsConclusion: 'Establishes the ground-truth gateway MAC binding against which later frames are compared.',
        },
        {
          artifactLabel: 'Packet Capture — Frame #5 (Gratuitous ARP Reply)',
          finding: 'Advertises gateway IP 10.10.1.1 with conflicting MAC address 02:42:ac:11:99:02.',
          supportsConclusion: 'Proves active ARP cache poisoning attempting to impersonate the default gateway on VLAN-Finance.',
        },
        {
          artifactLabel: 'Packet Capture — Frame #6 (Cleartext HTTP POST)',
          finding: 'Sends an unencrypted TCP/80 HTTP POST containing override_key (GATE-XXXX) to Ethernet destination MAC 02:42:ac:11:99:02.',
          supportsConclusion: 'Confirms the workstation accepted the poisoned ARP mapping and leaked the override secret to the on-path interceptor.',
        },
      ],
      stepByStepSolution: [
        'Record the baseline Layer 2 MAC-to-IP binding for gateway 10.10.1.1 (00:1a:2b:3c:4d:01) from Frame #2.',
        'Correlate Ethernet and ARP headers across subsequent frames to pinpoint Frame #5 advertising a conflicting MAC (02:42:ac:11:99:02) for 10.10.1.1.',
        'Follow the workstation’s immediate next egress packet in Frame #6, observing that its destination MAC shifted to 02:42:ac:11:99:02 while transmitting cleartext HTTP, and extract the exposed override_key from the Layer 7 payload.',
      ],
      containment: [
        'Locate and shut down the switch port sourcing MAC 02:42:ac:11:99:02, flush poisoned ARP caches on VLAN-Finance hosts, and immediately revoke the leaked override_key.',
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
        'Raw packet forensics relies on correlating Layer 2 MAC bindings with Layer 3/4/7 payloads across time rather than waiting for IDS alert labels.',
        'Encrypting east-west internal traffic with TLS ensures that even a Layer 2 on-path compromise cannot harvest cleartext credentials.',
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
    image: intelFirewallGateImg,
    briefing:
      'Fictional training scenario: An isolated staging login microservice constructs SQL via raw string interpolation. Demonstrate why untrusted input can alter SQL query syntax, then deploy a primary parameterized-query fix.',
    objective:
      'Trigger a valid authentication bypass in Stage 1 (tautology, comment truncation, or UNION injection), then select a valid parameterized query implementation in Stage 2.',
    hints: [
      "Any valid SQL injection breaking out of the single-quoted literal works: e.g., ' OR '1'='1, ' OR 1=1 --, ' OR TRUE --, or admin' --.",
      'In Stage 2, both Positional Prepared Statements (?) and Named Bound Parameters (:username) separate SQL syntax from user data at the parser level.',
      'Input allowlist regex is helpful defense-in-depth for username format rules, but parameterized queries are the primary defense against SQL injection.',
    ],
    threatIntel: {
      id: 'intel-05',
      title: 'SQL Injection (CWE-89): Parameterization vs. Input Validation',
      mitreId: 'T1190',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Application-Layer Exploitation Simulation',
      cveOrCampaign: 'Training Scenario · CWE-89 String-Concatenated SQL',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'Interpolating untrusted strings directly into SQL command text lets input change the SQL abstract syntax tree (via boolean tautologies, comment truncation like --, or UNION queries). Parameterized queries bind values outside the SQL grammar so data can never become executable SQL syntax.',
      indicators: [
        'Single quotes paired with SQL operators (OR, UNION, comment markers -- / /*)',
        'String concatenation or template literals inside database query execution calls',
        'Naive blocklist/character-stripping routines instead of bound parameters',
      ],
      defenseTakeaway:
        'Primary control: always use parameterized queries (positional placeholders, named parameters, or ORM bindings). Defense-in-depth: apply strict input validation and least-privilege DB accounts.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Testing of the staging login microservice confirmed a critical SQL injection vulnerability (CWE-89) permitting complete authentication bypass without valid credentials.',
      rootCause:
        'The authentication handler interpolated untrusted username input directly into a raw SQL command string inside single quotes, allowing metacharacters (quotes, boolean operators, or comment markers) to modify the parsed SQL abstract syntax tree.',
      supportingEvidence: [
        {
          artifactLabel: 'Staging Login Query Parser',
          finding: 'Concatenates user input verbatim into a single-quoted SQL WHERE clause without parameter binding.',
          supportsConclusion: 'Reveals the direct data-to-code injection sink responsible for CWE-89.',
        },
        {
          artifactLabel: 'Stage 1 Authentication Bypass Reproduction',
          finding: 'Payloads such as \' OR \'1\'=\'1, \' OR 1=1 --, or admin\' -- alter the WHERE clause to evaluate true or comment out the status=\'active\' predicate.',
          supportsConclusion: 'Demonstrates deterministic authentication bypass caused by raw SQL string interpolation.',
        },
      ],
      stepByStepSolution: [
        'Inspect how the staging login query constructs its WHERE clause around the single-quoted username literal and status=\'active\' check.',
        'Validate exploitability by supplying syntax-altering input (tautology, comment truncation, or UNION payload) that breaks out of the string literal and forces an unauthorized row match.',
        'Compare candidate fixes to distinguish parser-level parameterization (positional ? or named :username bindings) from incomplete blocklist filtering.',
      ],
      containment: [
        'Keep the vulnerable login microservice isolated from production traffic and enable temporary WAF SQLi detection rules while the code fix is deployed.',
      ],
      remediation: [
        'Replace raw string interpolation with parameterized queries (positional placeholders ?, named bound parameters :username, or safe ORM query bindings) across all database queries.',
        'Apply strict username allowlist validation and least-privilege database credentials as defense-in-depth.',
      ],
      verification: [
        'Replay the Stage 1 SQL injection payloads against the parameterized endpoint and confirm every payload is bound strictly as a literal string and rejected.',
        'Run SAST and code review checks across the repository to confirm zero string-interpolated SQL statements remain.',
      ],
      keyTakeaways: [
        'Parameterized queries are the primary defense against SQL injection because they bind untrusted data outside the SQL grammar at the parser level.',
        'Input validation and WAF filters provide useful defense-in-depth but never substitute for proper query parameterization.',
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
    image: intelCryptoVaultImg,
    briefing:
      'Fictional training scenario: Three gateway telemetry captures show conflicting DNS responses and TLS certificates for internal-only endpoint vault.corp.internal. Remember that unsigned DNS or external IPs alone do not prove compromise—correlate split-horizon policy, resolver logs, SANs, issuer trust chains, and validity.',
    objective:
      'Assign the right action to Captures A, B, and C, and submit at least the first 8 hex characters (or full 64-hex digest) of the verified SHA-256 certificate fingerprint.',
    hints: [
      'Capture A resolves to the expected internal RFC 1918 IP, but presents an expired self-signed certificate with a mismatched SAN (*.evil-proxy.example) -> Reject Rogue Certificate.',
      'Capture B shows corroborating DNS poisoning: vault.corp.internal is an internal-only split-horizon zone (10.20.4.15), yet an unauthorized forwarder (198.51.100.53) injected external documentation IP 198.51.100.44 with TTL 30s and an untrusted external CA cert -> Quarantine Poisoned DNS.',
      'Capture C validates end-to-end against Acme Corp Internal Root CA v3, matching SAN, and validity window; copy at least the first 8 hex chars (7c4a8d09) from its 64-character SHA-256 fingerprint.',
    ],
    threatIntel: {
      id: 'intel-06',
      title: 'Split-Horizon DNS Poisoning & TLS Certificate Validation',
      mitreId: 'T1557',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional Network Path Manipulation Simulation',
      cveOrCampaign: 'Training Scenario · Resolver Cache Injection & Rogue CA',
      observedDate: 'Fictional Lab',
      severity: 'High',
      summary:
        'Effective TLS defense relies primarily on strict certificate chain validation against trusted roots, exact SAN/hostname verification, and validity/revocation checks. Certificate pinning (especially SPKI pinning rather than brittle leaf pinning) is optional for tightly controlled clients and carries operational rotation risks.',
      indicators: [
        'Expired or untrusted self-signed issuer with mismatched Subject Alternative Name (SAN)',
        'Unauthorized recursive forwarder overwriting an internal-only split-horizon zone with an external IP and mismatched TTL',
        'Unexpected certificate chain for an internal-only .internal domain',
      ],
      defenseTakeaway:
        'Enforce full TLS chain, SAN, and expiry verification; secure internal recursive resolvers against unauthorized forwarding; use SPKI pinning (with backup pins) selectively where rotation is controlled.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Correlation of three gateway telemetry captures for internal-only endpoint vault.corp.internal uncovered both a rogue self-signed certificate on the expected internal IP (Capture A) and a poisoned split-horizon DNS response redirecting traffic externally (Capture B), while Capture C validated cleanly against Acme Corp Internal Root CA v3.',
      rootCause:
        'An unauthorized recursive DNS forwarder (198.51.100.53) overwrote an internal-only split-horizon zone with an external IP (198.51.100.44, TTL 30s), while a separate rogue endpoint served an expired self-signed certificate with a mismatched SAN (*.evil-proxy.example) without strict client TLS trust enforcement.',
      supportingEvidence: [
        {
          artifactLabel: 'Gateway Telemetry — Capture A',
          finding: 'Resolves to expected RFC 1918 space (10.20.4.15) but presents an expired self-signed certificate with mismatched SAN (*.evil-proxy.example).',
          supportsConclusion: 'Confirms TLS impersonation on the internal IP despite a plausible DNS answer, requiring certificate rejection.',
        },
        {
          artifactLabel: 'Gateway Telemetry — Capture B',
          finding: 'Returns external documentation IP 198.51.100.44 from unauthorized forwarder 198.51.100.53 (TTL 30s vs policy 3600s) for internal-only zone vault.corp.internal, paired with an untrusted external CA cert.',
          supportsConclusion: 'Proves split-horizon DNS cache poisoning redirecting internal requests off-network.',
        },
        {
          artifactLabel: 'Gateway Telemetry — Capture C',
          finding: 'Resolves to internal IP 10.20.4.15 and chains cleanly to Acme Corp Internal Root CA v3 with matching SAN, valid dates, and SHA-256 fingerprint prefix 7c4a8d09.',
          supportsConclusion: 'Identifies the sole legitimate endpoint and authoritative certificate fingerprint.',
        },
      ],
      stepByStepSolution: [
        'Check each capture’s resolved IP and forwarder against the split-horizon policy for internal-only zone vault.corp.internal (10.20.4.15).',
        'Inspect each TLS certificate’s issuer trust chain, Subject Alternative Name (SAN), and validity dates to separate Capture A (rogue expired self-signed cert) from Capture B (poisoned external DNS) and Capture C (valid Acme Corp Internal Root CA v3 chain).',
        'Extract the verified SHA-256 certificate fingerprint (prefix 7c4a8d09 or full 64-hex digest) from Capture C.',
      ],
      containment: [
        'Quarantine the poisoned DNS resolver/forwarder identified in Capture B and reject/block the rogue certificate endpoint seen in Capture A.',
      ],
      remediation: [
        'Enforce strict client-side TLS trust-chain validation, exact SAN/hostname matching, and expiry/revocation checks so invalid certificates fail closed.',
        'Lock down internal recursive DNS resolvers against unauthorized forwarders and isolate split-horizon internal zones.',
        'Where tightly controlled clients need extra assurance, use SPKI pinning with backup pins rather than brittle leaf certificate pins.',
      ],
      recovery: [
        'Flush poisoned recursive resolver caches, restore authoritative internal zone forwarding for vault.corp.internal -> 10.20.4.15, and reconnect affected clients to the verified Capture C endpoint.',
      ],
      verification: [
        'Query vault.corp.internal across all internal resolvers to confirm consistent resolution to 10.20.4.15 with authoritative TTLs.',
        'Verify clients establish TLS with fingerprint 7c4a8d09 and fail closed when tested with expired, untrusted, or SAN-mismatched certificates.',
      ],
      keyTakeaways: [
        'DNS anomalies and TLS certificate validation must be correlated together—an expected IP can still serve a rogue cert, and a poisoned resolver can divert traffic off-network.',
        'Strict certificate chain, SAN, and validity verification form the core of TLS trust; pinning is an optional secondary control that requires disciplined rotation planning.',
      ],
    },
  },
  {
    id: 7,
    slug: 'jwt-session-lockdown',
    title: 'Phantom Sessions',
    subtitle: 'Detect unsigned JWT tokens and push-fatigue hijacks, enforce explicit algorithm allowlists, and distinguish MFA strengths.',
    difficulty: 'Hard',
    domain: 'Identity & JWT',
    basePoints: 1750,
    parSeconds: 200,
    image: intelPhishingLureImg,
    briefing:
      'Fictional training scenario: Active SSO sessions across a distributed microservice architecture show an unsigned "alg: none" admin token and a residential-proxy hijack following 14 denied push notifications.',
    objective:
      'Revoke only the 2 compromised sessions, enforce an explicit JWT algorithm allowlist (RS256/ES256 or HS256) with claim validation, mandate phishing-resistant FIDO2/WebAuthn MFA, and invalidate refresh tokens/rotate credentials.',
    hints: [
      'Decode the JWT tokens: sess-2 uses "alg": "none" with an empty signature and forged super_admin role; sess-3 followed 14 denied push prompts from an external proxy.',
      'Keep sess-1 active—it has a valid signature, expected iss/aud/exp claims, corporate VPN IP, and FIDO2 hardware key verification.',
      'Choose an explicit algorithm allowlist (RS256/ES256 JWKS for distributed services or strict HS256 for single-service symmetric trust), require FIDO2/WebAuthn (phishing-resistant, unlike number-matching push), and enable credential/token rotation.',
    ],
    threatIntel: {
      id: 'intel-07',
      title: 'JWT Algorithm Confusion, Claim Validation & Phishing-Resistant MFA',
      mitreId: 'T1550.001',
      mitreTactic: 'Lateral Movement',
      actorPattern: 'Fictional Identity-Plane Compromise Simulation',
      cveOrCampaign: 'Training Scenario · alg:none Forgery & Push Bombing',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'JWT security requires pinning expected verification algorithms server-side (RS256/ES256 asymmetric JWKS for multi-service architectures or HS256 when a single trust boundary owns the secret) AND validating iss, aud, exp, and jti claims. Number-matching push mitigates push fatigue but remains phishable via AiTM proxies, whereas FIDO2/WebAuthn is cryptographically origin-bound.',
      indicators: [
        'JWT header specifying "alg": "none" or unexpected algorithm switching with empty signature',
        'Burst of denied MFA push prompts followed by an out-of-hours approval from an untrusted network',
        'Missing issuer (iss), audience (aud), or expiration (exp) enforcement',
      ],
      defenseTakeaway:
        'Enforce explicit server-side algorithm allowlists plus full claim validation, deploy phishing-resistant FIDO2/WebAuthn MFA, and revoke refresh tokens alongside credential resets on compromised accounts.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Audit of active SSO sessions across distributed microservices identified two compromised sessions—an unsigned forged super_admin JWT (sess-2) and a push-fatigue takeover from a residential proxy (sess-3)—while sess-1 was verified legitimate.',
      rootCause:
        'The backend JWT verifier trusted the client-supplied "alg" header without enforcing a server-side algorithm allowlist or claim validation (permitting unsigned "alg": "none" tokens), and push-notification MFA allowed prompt-bombing fatigue compromise.',
      supportingEvidence: [
        {
          artifactLabel: 'SSO Session Telemetry — sess-2 (Decoded JWT)',
          finding: 'JWT header specifies "alg": "none" with an empty signature segment and forged super_admin role claims.',
          supportsConclusion: 'Proves signature verification bypass via untrusted JWT header algorithm acceptance.',
        },
        {
          artifactLabel: 'SSO Session Telemetry — sess-3 (MFA & Origin Log)',
          finding: 'Authenticated from an external residential proxy immediately following 14 consecutive denied MFA push notifications.',
          supportsConclusion: 'Confirms an MFA push-bombing (fatigue) account takeover.',
        },
        {
          artifactLabel: 'SSO Session Telemetry — sess-1 (Baseline Session)',
          finding: 'Carries a valid cryptographic signature, expected iss/aud/exp claims, corporate VPN IP, and FIDO2 hardware key verification.',
          supportsConclusion: 'Distinguishes legitimate administrative activity that must remain uninterrupted during containment.',
        },
      ],
      stepByStepSolution: [
        'Decode the JWT headers, payloads, and signature segments for all active SSO sessions to isolate sess-2’s unsigned "alg": "none" forgery.',
        'Correlate MFA challenge history and source network context to identify sess-3’s residential-proxy takeover after 14 denied push prompts.',
        'Verify sess-1’s cryptographic signature, iss/aud/exp claims, corporate VPN origin, and FIDO2 factor so only compromised sessions are targeted.',
      ],
      containment: [
        'Revoke compromised sessions sess-2 and sess-3 immediately and invalidate associated refresh tokens while preserving legitimate session sess-1.',
      ],
      remediation: [
        'Enforce an explicit server-side JWT algorithm allowlist (RS256/ES256 JWKS for distributed microservices or strict HS256 for single-service symmetric trust) plus mandatory iss, aud, exp, nbf, and jti claim validation.',
        'Migrate workforce and privileged identities from push-notification MFA to phishing-resistant, origin-bound FIDO2/WebAuthn MFA.',
      ],
      recovery: [
        'Rotate credentials for hijacked accounts, rotate JWT signing keys if exposure is suspected, and re-authenticate affected users via FIDO2/WebAuthn.',
      ],
      verification: [
        'Submit test JWTs with "alg": "none", wrong audience, and expired timestamps to confirm strict HTTP 401 rejection.',
        'Verify revoked refresh tokens from sess-2 and sess-3 fail renewal while legitimate FIDO2 sessions remain active.',
      ],
      keyTakeaways: [
        'Never let a JWT header dictate verification logic; explicit server-side algorithm allowlists eliminate alg:none and algorithm-confusion vulnerabilities.',
        'Number-matching push reduces accidental fatigue approvals, but only cryptographically origin-bound FIDO2/WebAuthn resists real-time AiTM phishing proxies.',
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
    image: intelFirewallGateImg,
    briefing:
      'Fictional training scenario: An enterprise EDR console shows recent process and network events across 6 hosts with no pre-colored severity verdicts. Inspect every host’s process tree and peer IPs to separate active lateral movement from noisy-but-benign infrastructure.',
    objective:
      'Isolate the 4 confirmed compromised hosts without disrupting unaffected services (Web-DMZ and Backup-NAS), identify the shadow-copy deletion binary, and confirm forensic preservation & immutable backup validation.',
    hints: [
      'Inspect each host’s process tree chronologically: Workstation-04 (08:14) -> JumpHost-02 (08:19) -> FileShare-01 (08:22) -> DC-Primary (08:24).',
      'Web-DMZ shows routine nginx/logrotate maintenance and Backup-NAS runs read-only pull snapshots—neither has connections from JumpHost-02. Keep them online.',
      'On FileShare-01, vssadmin.exe deletes Volume Shadow Copies. Remember to preserve forensic memory/logs before wiping hosts and validate clean immutable backups before recovery.',
    ],
    threatIntel: {
      id: 'intel-08',
      title: 'Lateral Movement Triage, Operational Containment & Immutable Recovery',
      mitreId: 'T1490',
      mitreTactic: 'Impact',
      actorPattern: 'Fictional Ransomware Incident Simulation',
      cveOrCampaign: 'Training Scenario · Multi-Host Lateral Encryption Chain',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'Incident responders must inspect raw process trees and peer connections rather than relying on simplistic alert labels. Isolating a Domain Controller carries severe business impact (disrupting Kerberos/LDAP authentication) and must be balanced with secondary-DC failover, forensic memory capture, and verified immutable backup restoration.',
      indicators: [
        'LOLBin script execution (e.g., mshta / encoded PowerShell) spawning from an email client on an initial user endpoint',
        'Administrative lateral movement via PsExec and remote WMI pivoting from a bastion host into file storage and directory infrastructure',
        'Volume Shadow Copy deletion commands and directory database IFM extraction attempts',
      ],
      defenseTakeaway:
        'Correlate process lineage and network peers before isolating hosts, preserve volatile memory/evidence prior to remediation, plan safe DC containment/krbtgt rotation, and validate immutable backups before restoring services.',
    },
    solutionAnalysis: {
      incidentSummary:
        'EDR process-tree correlation across six hosts reconstructed an active ransomware lateral-movement chain across Workstation-04, JumpHost-02, FileShare-01, and DC-Primary, while confirming Web-DMZ and Backup-NAS remained uncompromised.',
      rootCause:
        'An email attachment spawned mshta.exe and encoded PowerShell on Workstation-04, enabling credential theft and unrestricted administrative lateral movement via PsExec and remote WMI across JumpHost-02, FileShare-01, and DC-Primary.',
      supportingEvidence: [
        {
          artifactLabel: 'EDR Process Trees — Workstation-04 & JumpHost-02',
          finding: 'Workstation-04 launched mshta.exe and encoded PowerShell at 08:14, followed by PsExec and remote WMI pivoting from JumpHost-02 at 08:19.',
          supportsConclusion: 'Establishes initial execution and the administrative pivot point into core infrastructure.',
        },
        {
          artifactLabel: 'EDR Process Trees — FileShare-01 & DC-Primary',
          finding: 'FileShare-01 executed vssadmin.exe delete shadows /all /quiet at 08:22, and DC-Primary logged ntdsutil IFM extraction attempts at 08:24.',
          supportsConclusion: 'Confirms imminent ransomware recovery inhibition and Active Directory credential database targeting.',
        },
        {
          artifactLabel: 'EDR Process Trees — Web-DMZ & Backup-NAS',
          finding: 'Web-DMZ ran routine nginx/logrotate maintenance and Backup-NAS performed read-only pull snapshots with zero peer connections from JumpHost-02.',
          supportsConclusion: 'Rules out both hosts as benign operational noise that must stay online to preserve business services and recovery snapshots.',
        },
      ],
      stepByStepSolution: [
        'Reconstruct the attack timeline across all six hosts by tracing parent-child process lineage and peer IP connections from 08:14 to 08:24.',
        'Identify the four hosts linked by malicious execution and lateral pivoting (Workstation-04 -> JumpHost-02 -> FileShare-01 & DC-Primary).',
        'Examine Web-DMZ and Backup-NAS process trees to rule them out as benign maintenance and read-only snapshot activity.',
        'Inspect FileShare-01’s process arguments to pinpoint vssadmin.exe as the shadow-copy deletion binary.',
      ],
      containment: [
        'Isolate Workstation-04, JumpHost-02, FileShare-01, and DC-Primary (coordinating secondary-DC failover to minimize Kerberos/LDAP outage) while keeping Web-DMZ and Backup-NAS online.',
        'Capture volatile memory and preserve EDR/event logs from isolated hosts prior to any destructive cleanup.',
      ],
      remediation: [
        'Implement Active Directory tiering, block unnecessary PsExec/WMI lateral administration from user segments, and harden script execution policies against mshta.exe and encoded PowerShell.',
        'Maintain offline/immutable pull-based backups isolated from domain administrative credentials.',
      ],
      recovery: [
        'Execute a double krbtgt password rotation after evicting the adversary from Active Directory and resetting privileged accounts.',
        'Validate immutable Backup-NAS snapshots in a clean staging environment, rebuild compromised hosts from trusted images, and restore verified data.',
      ],
      verification: [
        'Confirm isolated hosts have zero active east-west sessions while Web-DMZ and secondary authentication services operate normally.',
        'Verify clean staging restore integrity from Backup-NAS and confirm zero persistence or unauthorized domain admin accounts remain post-recovery.',
      ],
      keyTakeaways: [
        'Accurate incident containment requires correlating raw process lineage and network peer timelines rather than guessing from generic host alerts.',
        'Isolating a Domain Controller carries major operational risk and must be paired with secondary-DC failover, forensic memory preservation, double krbtgt rotation, and verified immutable backup recovery.',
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
    image: intelCryptoVaultImg,
    briefing:
      'Fictional training scenario: A URL preview microservice fetched http://169.254.169.254/latest/meta-data/ and leaked active temporary IAM credentials (ASIA...LEAKED) carrying wildcard S3 privileges.',
    objective:
      'Harden SSRF egress (CIDR blocks, redirect & post-DNS-resolution checks), require IMDSv2, revoke the already-stolen temporary IAM sessions, and scope IAM to s3:GetObject on the specific artifact bucket.',
    hints: [
      'Enable SSRF egress controls blocking 169.254.0.0/16 and private CIDRs with redirect & DNS-rebinding validation, and enforce IMDSv2 (HttpTokens: required).',
      'IMDSv2 alone prevents headerless GET SSRF to EC2 metadata, NOT general SSRF to internal services—and it does NOT invalidate credentials that were already stolen!',
      'Revoke active sessions issued before containment (aws:TokenIssueTime deny policy + CloudTrail audit) and narrow IAM to s3:GetObject on corp-public-assets/*.',
    ],
    threatIntel: {
      id: 'intel-09',
      title: 'Cloud SSRF, IMDSv2 Scope Limits & Stolen Session Revocation',
      mitreId: 'T1552.005',
      mitreTactic: 'Credential Access',
      actorPattern: 'Fictional Cloud-Native Exploitation Simulation',
      cveOrCampaign: 'Training Scenario · SSRF Metadata Theft & Credential Containment',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'IMDSv2 mitigates unauthenticated GET SSRF against EC2 instance metadata, but does not prevent general SSRF against internal services or header-injection flaws, nor does it revoke temporary STS credentials already exfiltrated. Responders must combine egress allowlisting/post-DNS IP validation, IMDSv2, least-privilege IAM, and active session revocation.',
      indicators: [
        'Outbound HTTP fetches to 169.254.169.254 from web application workers',
        'Already-issued STS AccessKeyId (ASIA...) used from external IPs in CloudTrail',
        'Over-privileged IAM role policies containing Action: "*" or Resource: "*"',
      ],
      defenseTakeaway:
        'Enforce IMDSv2, implement destination allowlists + redirect/DNS-rebinding IP checks for SSRF, immediately revoke compromised STS role sessions via aws:TokenIssueTime policies, audit CloudTrail, and enforce least-privilege IAM.',
    },
    solutionAnalysis: {
      incidentSummary:
        'A URL preview microservice suffered a Server-Side Request Forgery (SSRF) exploit targeting http://169.254.169.254/latest/meta-data/, exfiltrating live temporary IAM role credentials (ASIA...LEAKED) with wildcard S3 permissions that were subsequently used externally.',
      rootCause:
        'Three layered control failures enabled the breach: the URL preview worker fetched user-supplied URLs without destination allowlisting or post-DNS IP validation, EC2 instances permitted headerless IMDSv1 requests, and the instance IAM role granted overly broad wildcard S3 privileges.',
      supportingEvidence: [
        {
          artifactLabel: 'Web Worker Egress Logs',
          finding: 'Record outbound HTTP GET requests to link-local EC2 metadata address 169.254.169.254/latest/meta-data/.',
          supportsConclusion: 'Confirms SSRF exploitation reaching the instance metadata endpoint.',
        },
        {
          artifactLabel: 'CloudTrail STS Audit Telemetry',
          finding: 'Shows already-issued temporary key ASIA...LEAKED authenticating from external IP addresses.',
          supportsConclusion: 'Proves credentials were exfiltrated and are actively abused outside the VPC, requiring immediate session revocation.',
        },
        {
          artifactLabel: 'Instance IAM Role Policy',
          finding: 'Contains wildcard Action "*" or Resource "*" grants far exceeding read access to corp-public-assets/*.',
          supportsConclusion: 'Explains the high blast radius once the temporary role token was stolen.',
        },
      ],
      stepByStepSolution: [
        'Trace the preview worker’s outbound requests to confirm SSRF reachability to 169.254.169.254/latest/meta-data/.',
        'Correlate CloudTrail events for ASIA...LEAKED to confirm stolen STS credentials are already active externally, demonstrating why IMDSv2 alone cannot contain the ongoing breach.',
        'Audit the attached IAM role policy against actual microservice requirements (s3:GetObject on corp-public-assets/* only) to identify the over-privileged wildcard grants.',
      ],
      containment: [
        'Immediately revoke active stolen STS sessions issued prior to containment by attaching an inline aws:TokenIssueTime deny policy to the role.',
        'Block egress from the preview worker to 169.254.0.0/16 and private CIDRs while auditing CloudTrail for all actions taken by ASIA...LEAKED.',
      ],
      remediation: [
        'Implement strict SSRF egress controls using destination allowlists, redirect handling, and post-DNS-resolution IP validation blocking 169.254.0.0/16 and RFC 1918 private ranges.',
        'Enforce IMDSv2 (HttpTokens: required) account-wide with hop limit 1 (or 2 only where containerized workloads explicitly require it).',
        'Scope the IAM role policy strictly to s3:GetObject on arn:aws:s3:::corp-public-assets/* and enable CloudTrail alerting on external STS token replay.',
      ],
      recovery: [
        'Audit CloudTrail logs to determine whether any S3 objects were modified or exfiltrated by ASIA...LEAKED, redeploy the hardened preview worker, and restore normal corp-public-assets/* preview traffic.',
      ],
      verification: [
        'Attempt SSRF fetches toward 169.254.169.254, private CIDRs, and 302-redirect targets to confirm immediate egress rejection.',
        'Verify previously stolen ASIA...LEAKED credentials receive AccessDenied in CloudTrail while legitimate corp-public-assets/* reads succeed.',
      ],
      keyTakeaways: [
        'IMDSv2 mitigates unauthenticated GET SSRF against EC2 metadata, but does not block general SSRF to internal services and does not revoke credentials already stolen.',
        'Cloud credential compromises require simultaneous active session revocation (aws:TokenIssueTime) and preventative hardening (post-DNS SSRF controls, IMDSv2, and least-privilege IAM).',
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
    image: escapeVaultHeroImg,
    briefing:
      'Fictional training scenario: CI/CD provenance alerts and egress DNS telemetry indicate a tampered package entered the build pipeline and deployed to production workloads. Correlate SBOM SHA-256 hashes, build-runner provenance logs, and runtime DNS beacons to execute full containment.',
    objective:
      'Identify the trojanized package and its tampered SHA-256 prefix, locate & decode the Base64 DNS C2 domain (not pre-filled), activate the DNS sinkhole, and execute full supply-chain containment (quarantine, secret rotation, and trusted rebuild).',
    hints: [
      'Compare the full 64-character SHA-256 digests in the SBOM tab and inspect the Build Runner Provenance tab: auth-helper-2.4.1.tgz was published by an unauthorized runner with tampered digest starting 9f8e7d.',
      'In the Runtime & DNS Telemetry tab, load the high-entropy Base64 TXT subdomain (ZXhmaWwtdmF1bHQuYmFkYzIubmV0) into the decoder to recover exfil-vault.badc2.net.',
      'DNS sinkholing alone does NOT contain a supply-chain compromise—also enable full containment (quarantine artifact, rotate CI/CD & runtime credentials, and rebuild affected deployments from verified source).',
    ],
    threatIntel: {
      id: 'intel-10',
      title: 'CI/CD Dependency Tampering, SLSA Provenance & Full Supply-Chain Containment',
      mitreId: 'T1195.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Fictional Supply-Chain Intrusion Simulation',
      cveOrCampaign: 'Training Scenario · Trojanized Build Artifact & Credential Exfiltration',
      observedDate: 'Fictional Lab',
      severity: 'Critical',
      summary:
        'When a malicious package runs inside CI/CD and production containers, simply sinkholing a single C2 domain leaves backdoored code running and stolen pipeline/runtime secrets exposed. True containment requires artifact quarantine, full secret rotation, affected deployment identification, and clean rebuilds from verified provenance.',
      indicators: [
        '64-hex SHA-256 mismatch between signed SBOM lockfile and published build tarball',
        'Missing SLSA attestation and unauthorized external CI runner publishing a tampered dependency with a new postinstall hook',
        'Base64-encoded TXT DNS beacons originating from production application workloads',
      ],
      defenseTakeaway:
        'Verify cryptographic lockfiles and SLSA/Sigstore provenance in CI, disable untrusted lifecycle scripts, quarantine tampered packages, rotate all exposed CI/CD and runtime credentials, rebuild affected workloads from trusted source, and sinkhole C2 egress.',
    },
    solutionAnalysis: {
      incidentSummary:
        'Correlation of SBOM checksums, CI runner provenance, and runtime DNS telemetry confirmed that tampered package auth-helper-2.4.1.tgz entered the build pipeline from an unauthorized runner, deployed to auth-api-prod and billing-worker-prod, and beaconed via Base64-encoded DNS TXT queries to exfil-vault.badc2.net.',
      rootCause:
        'The CI/CD pipeline installed a published package version without enforcing 64-hex SHA-256 lockfile verification or SLSA provenance attestations, allowing an unauthorized external runner to publish auth-helper-2.4.1.tgz containing a malicious postinstall hook that executed in build and runtime environments.',
      supportingEvidence: [
        {
          artifactLabel: 'SBOM Lockfile & Package Checksums',
          finding: 'auth-helper-2.4.1.tgz carries tampered SHA-256 digest prefix 9f8e7d that mismatches the signed SBOM lockfile.',
          supportsConclusion: 'Pinpoints the exact trojanized dependency entering the build pipeline.',
        },
        {
          artifactLabel: 'Build Runner Provenance Log',
          finding: 'Shows an unauthorized external runner published auth-helper-2.4.1.tgz without SLSA attestation and introduced a new postinstall hook.',
          supportsConclusion: 'Confirms supply-chain tampering at publish time and explains how malicious code executed during builds.',
        },
        {
          artifactLabel: 'Runtime & DNS Telemetry',
          finding: 'auth-api-prod and billing-worker-prod issue Base64 TXT subdomain queries (ZXhmaWwtdmF1bHQuYmFkYzIubmV0) decoding to exfil-vault.badc2.net.',
          supportsConclusion: 'Proves the trojanized package reached production workloads and reveals the active DNS C2 exfiltration channel.',
        },
      ],
      stepByStepSolution: [
        'Compare full 64-hex SHA-256 digests in the SBOM tab against published artifacts to isolate tampered package auth-helper-2.4.1.tgz (prefix 9f8e7d).',
        'Cross-reference Build Runner Provenance logs to verify the unauthorized publishing runner, missing SLSA attestation, and injected postinstall script.',
        'Inspect Runtime & DNS Telemetry from auth-api-prod and billing-worker-prod and decode Base64 TXT subdomain ZXhmaWwtdmF1bHQuYmFkYzIubmV0 to uncover C2 domain exfil-vault.badc2.net.',
      ],
      containment: [
        'Activate the DNS sinkhole for exfil-vault.badc2.net and quarantine auth-helper-2.4.1.tgz in the artifact registry so no further builds pull it.',
        'Immediately rotate all CI/CD pipeline secrets and production runtime credentials accessible to auth-api-prod and billing-worker-prod.',
      ],
      remediation: [
        'Enforce cryptographic lockfile SHA-256 verification and SLSA/Sigstore provenance attestations as blocking CI admission gates.',
        'Disable untrusted package lifecycle scripts (postinstall) in CI builds and restrict package publishing to authorized OIDC-authenticated runners.',
        'Restrict production container egress DNS and alert on high-entropy TXT subdomain tunneling.',
      ],
      recovery: [
        'Pin the verified clean version of auth-helper, rebuild auth-api-prod and billing-worker-prod from verified source and clean build runners, and redeploy with freshly rotated secrets.',
      ],
      verification: [
        'Confirm auth-helper-2.4.1.tgz is quarantined and newly rebuilt production images pass 64-hex SHA-256 and SLSA provenance verification.',
        'Verify internal DNS resolvers sinkhole exfil-vault.badc2.net, old CI/runtime tokens are rejected, and production pods emit zero anomalous TXT queries.',
      ],
      keyTakeaways: [
        'Sinkholing a single C2 domain never contains a supply-chain compromise because backdoored binaries remain running and stolen CI/runtime credentials remain valid.',
        'Resilient software supply-chain defense requires provenance admission gates at build time plus full artifact quarantine, credential rotation, and clean rebuilds during response.',
      ],
    },
  },
];
