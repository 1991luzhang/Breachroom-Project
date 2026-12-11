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
    description: 'Isolate malicious C2 beacons and recover the leaked override key in Room 04.',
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
    description: 'Revoke hijacked OAuth sessions and enforce FIDO2 + strict JWT validation in Room 07.',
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
    description: 'Harden cloud metadata (IMDSv2) and scope IAM policies cleanly in Room 09.',
    category: 'Mastery',
    iconName: 'cloud',
  },
  {
    id: 'apt_hunter',
    title: 'APT Hunter',
    description: 'Contain the final supply-chain backdoor and unlock the core vault in Room 10.',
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
    title: 'Rapid Responder',
    description: 'Contain any campaign escape room in under 45 seconds.',
    category: 'Speed',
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
      'SOC alerts indicate four executive inbox messages landed just before an anomalous OAuth consent spike. Inspect SPF/DKIM/DMARC telemetry and sender domains to separate benign payroll mail from active credential harvesters.',
    objective:
      'Classify all 4 messages accurately and extract the exact lookalike SSO domain from Message 01.',
    hints: [
      'Compare the Reply-To and embedded hyperlink domain carefully against genuine microsoft-sso.com.',
      'Only Message 02 (payroll direct deposit) passes SPF, DKIM, and DMARC alignment cleanly.',
      'Look closely at the characters in Message 01: "r" + "n" mimics "m" in rnicrosoft-sso.com.',
    ],
    threatIntel: {
      id: 'intel-01',
      title: 'Homograph Typosquatting & DMARC Alignment Bypass',
      mitreId: 'T1566.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Scattered Spider / Credential Harvesters',
      cveOrCampaign: 'AiTM SSO Lookalike Phishing Campaign',
      observedDate: '2026-09',
      severity: 'High',
      summary:
        'Adversaries register visually deceptive lookalike domains ("rn" replacing "m") paired with Adversary-in-the-Middle reverse proxies to capture session cookies and MFA tokens.',
      indicators: [
        'SPF/DKIM fail or misaligned Return-Path headers',
        'Visual homograph domain rnicrosoft-sso.com in login redirect URI',
        'Urgent wire transfer or account lockouts targeting finance & IT',
      ],
      defenseTakeaway:
        'Enforce phishing-resistant FIDO2/WebAuthn credentials bound to origin domains and reject unaligned DMARC mail.',
    },
  },
  {
    id: 2,
    slug: 'credential-vault-hashing',
    title: 'Salted Vault Breach',
    subtitle: 'Identify unsalted duplicate password hashes and migrate the auth store to memory-hard KDFs.',
    difficulty: 'Easy',
    domain: 'Password Hashing',
    basePoints: 1100,
    parSeconds: 130,
    image: intelCryptoVaultImg,
    briefing:
      'An attacker dumped a legacy user table containing raw unsalted MD5 digests. Two staff accounts share an identical digest, exposing weak shared credentials across internal services.',
    objective:
      'Crack the shared password from the duplicate hash and configure a modern salted hashing policy (work factor >= 12).',
    hints: [
      'Inspect the leaked table for two different users sharing the exact same MD5 digest 5f4dcc3b5aa765d61d8327deb882cf99.',
      'MD5 5f4dcc3b5aa765d61d8327deb882cf99 corresponds to the classic weak string "password".',
      'Select Argon2id or bcrypt, enable per-user cryptographic salts, and raise the work factor to at least 12.',
    ],
    threatIntel: {
      id: 'intel-02',
      title: 'Unsalted Fast-Hash Cracking & Rainbow Table Reuse',
      mitreId: 'T1110.002',
      mitreTactic: 'Credential Access',
      actorPattern: 'Opportunistic Database Exfiltration',
      cveOrCampaign: 'Legacy MD5/SHA-1 Credential Dump Pattern',
      observedDate: '2026-08',
      severity: 'High',
      summary:
        'Without unique per-user salts and memory-hard key derivation functions, identical passwords yield identical hashes that can be cracked in seconds on commodity GPUs.',
      indicators: [
        'Duplicate digest values across distinct user rows',
        'High-speed non-key-stretched hash algorithms (MD5/SHA-1)',
        'Absent cryptographic salt column in authentication schema',
      ],
      defenseTakeaway:
        'Adopt Argon2id (or bcrypt with cost >= 12) with unique CSPRNG per-user salts and rotate breached credentials immediately.',
    },
  },
  {
    id: 3,
    slug: 'firewall-acl-lockdown',
    title: 'Perimeter Gatekeeper',
    subtitle: 'Reorder shadowed firewall rules and block exposed management ports without breaking HTTPS.',
    difficulty: 'Easy',
    domain: 'Firewall ACLs',
    basePoints: 1200,
    parSeconds: 150,
    image: intelFirewallGateImg,
    briefing:
      'A misordered top-of-table legacy rule is shadowing the perimeter firewall ACL, exposing SSH, Telnet, RDP, and SMB across 0.0.0.0/0 while legitimate Admin VPN traffic must still reach the Bastion.',
    objective:
      'Reorder rules by specificity so Public Web HTTPS (443) and Admin VPN SSH (10.8.0.0/24 -> Bastion:22) succeed while legacy, SMB, and catch-all exposures are denied.',
    hints: [
      'Firewalls evaluate rules top-to-bottom on first match—specific ALLOW rules must sit above broad DENY rules.',
      'Move Admin VPN SSH above the Legacy Troubleshoot rule, then switch Legacy Troubleshoot and SMB rules to DENY.',
      'Keep Public Web HTTPS (443) and Admin VPN SSH (10.8.0.0/24) set to ALLOW.',
    ],
    threatIntel: {
      id: 'intel-03',
      title: 'Rule Shadowing & Exposed Remote Management Services',
      mitreId: 'T1190',
      mitreTactic: 'Initial Access',
      actorPattern: 'Automated Internet Scanners / Ransomware Affiliates',
      cveOrCampaign: 'Perimeter SSH/RDP/SMB Exposure',
      observedDate: '2026-09',
      severity: 'High',
      summary:
        'Over-permissive wildcard rules placed at the top of an ACL short-circuit safer downstream rules and expose administrative protocols to brute-force and worm propagation.',
      indicators: [
        'Broad 0.0.0.0/0 ALLOW rules on ports 22, 23, 445, or 3389',
        'Top-down rule evaluation shadowing narrow subnet exceptions',
        'Inbound SMB traffic permitted from untrusted WAN segments',
      ],
      defenseTakeaway:
        'Apply default-deny at the bottom of the ACL, place least-privilege subnet rules first, and never expose SMB/Telnet/RDP to 0.0.0.0/0.',
    },
  },
  {
    id: 4,
    slug: 'packet-wiretap-forensics',
    title: 'Wiretap in Segment 4',
    subtitle: 'Inspect captured network frames to pinpoint plaintext credential leaks and C2 exfiltration.',
    difficulty: 'Medium',
    domain: 'Network Forensics',
    basePoints: 1350,
    parSeconds: 165,
    image: intelFirewallGateImg,
    briefing:
      'Span-port captures from Segment 4 show routine TLS handshakes mixed with cleartext internal beacons and anomalous outbound transfers to an untrusted external endpoint.',
    objective:
      'Flag the two compromised packet frames and submit the leaked emergency override key recovered from the payload.',
    hints: [
      'Scan payloads for cleartext secrets or unrecognized external destination IPs on non-standard ports.',
      'Frames #5 and #6 reveal an unencrypted override token and suspicious beacon exfiltration.',
      'Look inside Frame #5 payload for the exact key formatted as GATE-XXXX.',
    ],
    threatIntel: {
      id: 'intel-04',
      title: 'Cleartext Secret Leakage & Unencrypted C2 Beaconing',
      mitreId: 'T1041',
      mitreTactic: 'Exfiltration',
      actorPattern: 'Internal Reconnaissance & Data Staging',
      cveOrCampaign: 'Cleartext Token Exfiltration Over Raw TCP',
      observedDate: '2026-08',
      severity: 'High',
      summary:
        'Attackers exploit unencrypted internal protocols or custom TCP channels to siphon static override keys and beacon telemetry off segmented networks.',
      indicators: [
        'Plaintext secret tokens inside internal HTTP or raw TCP frames',
        'Outbound periodic beacons toward unverified external IPs',
        'Cleartext admin credentials bypassing mTLS enforcement',
      ],
      defenseTakeaway:
        'Eliminate static cleartext override tokens, enforce mTLS on internal traffic, and inspect egress flows for anomalous beacons.',
    },
  },
  {
    id: 5,
    slug: 'sql-injection-sandbox',
    title: 'Query Parser Sandbox',
    subtitle: 'Reproduce a SQL tautology bypass in the staging parser and deploy a parameterized fix.',
    difficulty: 'Medium',
    domain: 'SQL Injection',
    basePoints: 1450,
    parSeconds: 170,
    image: intelFirewallGateImg,
    briefing:
      'An internal login microservice builds SQL queries via raw string interpolation, allowing specially crafted username input to alter query logic and return privileged rows.',
    objective:
      'Reproduce the authentication bypass tautology in Stage 1, then select parameterized queries with strict allowlist input validation in Stage 2.',
    hints: [
      "Break out of the single-quoted SQL literal using an OR tautology such as ' OR '1'='1 or ' OR 1=1 --.",
      'In Stage 2, naive string replacement is bypassable; choose Parameterized Prepared Statements.',
      'Enable the Strict Username Allowlist Regex toggle for defense-in-depth before deploying.',
    ],
    threatIntel: {
      id: 'intel-05',
      title: 'SQL String Concatenation & Authentication Tautology Bypass',
      mitreId: 'T1190',
      mitreTactic: 'Initial Access',
      actorPattern: 'Web Application Exploitation',
      cveOrCampaign: 'CWE-89 Improper Neutralization of SQL Elements',
      observedDate: '2026-09',
      severity: 'Critical',
      summary:
        'Interpolating user input directly into SQL command text permits attackers to inject boolean tautologies, union selects, or stacked queries against backend databases.',
      indicators: [
        "Quotes paired with boolean tautologies (' OR 1=1, ' OR '1'='1)",
        'Database syntax errors echoed to HTTP clients',
        'Lack of prepared statement parameter binding in DAL queries',
      ],
      defenseTakeaway:
        'Always bind user values via parameterized prepared statements and layer strict input format allowlists at API boundaries.',
    },
  },
  {
    id: 6,
    slug: 'dns-tls-trust-repair',
    title: 'Rogue Authority',
    subtitle: 'Detect split-horizon DNS poisoning and forged TLS certificates before pinning the valid tunnel.',
    difficulty: 'Medium',
    domain: 'DNS & TLS Trust',
    basePoints: 1600,
    parSeconds: 185,
    image: intelCryptoVaultImg,
    briefing:
      'Three edge gateway captures report conflicting DNS answers and TLS leaf certificates. One endpoint is served by an untrusted rogue CA, another resolves to a hijacked ASN, and only one is genuine.',
    objective:
      'Assign the correct containment action to Captures A, B, and C, and pin the SHA-256 leaf fingerprint prefix of the verified tunnel.',
    hints: [
      'Capture A presents a self-signed / untrusted issuer certificate -> Reject Rogue Certificate.',
      'Capture B resolves an internal host to a spoofed external IP -> Quarantine Poisoned DNS.',
      'Capture C matches the legitimate corporate CA; copy the first 8 hex characters (7c4a8d09) from its SHA-256 fingerprint.',
    ],
    threatIntel: {
      id: 'intel-06',
      title: 'DNS Cache Poisoning & Adversary-in-the-Middle TLS Interception',
      mitreId: 'T1557',
      mitreTactic: 'Credential Access',
      actorPattern: 'Network Path Manipulation',
      cveOrCampaign: 'Rogue Root CA & Split-DNS Hijack',
      observedDate: '2026-09',
      severity: 'High',
      summary:
        'By poisoning recursive DNS records and presenting rogue leaf certificates, attackers silently intercept TLS API sessions unless clients verify chains and pin trusted fingerprints.',
      indicators: [
        'Unexpected issuer CN on internal gateway certificates',
        'Internal FQDNs resolving to unapproved public Autonomous Systems',
        'Mismatched SHA-256 SPKI / leaf certificate fingerprints',
      ],
      defenseTakeaway:
        'Require DNSSEC validation, strict TLS hostname/CA verification, and cryptographic certificate pinning on high-value tunnels.',
    },
  },
  {
    id: 7,
    slug: 'jwt-session-lockdown',
    title: 'Phantom Sessions',
    subtitle: 'Spot forged "alg: none" JWT tokens and MFA-fatigue hijacks, then lock down identity policy.',
    difficulty: 'Hard',
    domain: 'Identity & JWT',
    basePoints: 1750,
    parSeconds: 200,
    image: intelPhishingLureImg,
    briefing:
      'Multiple active SSO sessions show impossible geographic travel, unsigned JWT headers, and repeated push-notification approvals from unverified devices.',
    objective:
      'Revoke only the compromised sessions and enforce a strict HS256 JWT allowlist alongside FIDO2/number-matching MFA.',
    hints: [
      'Inspect session telemetry carefully: look for alg:"none" or impossible travel anomalies on sess-2 and sess-3.',
      'Do NOT revoke legitimate baseline sessions (sess-1 / sess-4) that match corporate IP and FIDO2 checks.',
      'Select Strict HS256 Allowlist and FIDO2 / Number Match to harden identity verification.',
    ],
    threatIntel: {
      id: 'intel-07',
      title: 'JWT Algorithm Confusion & Push MFA Fatigue Hijacking',
      mitreId: 'T1550.001',
      mitreTactic: 'Lateral Movement',
      actorPattern: 'Identity Plane Adversaries',
      cveOrCampaign: 'alg:none Forgery & Push Bombing',
      observedDate: '2026-10',
      severity: 'Critical',
      summary:
        'Accepting unsigned tokens or trusting attacker-supplied JWT "alg" headers lets adversaries forge admin claims, while push-only MFA invites approval fatigue.',
      indicators: [
        'JWT headers specifying "alg": "none" with empty signatures',
        'Burst of denied MFA prompts followed by an anomalous approval',
        'Simultaneous active sessions across distant countries for one UID',
      ],
      defenseTakeaway:
        'Pin a single expected JWT verification algorithm server-side and migrate users from push prompts to FIDO2 or number-matched MFA.',
    },
  },
  {
    id: 8,
    slug: 'ransomware-kill-chain',
    title: 'Zero-Hour Containment',
    subtitle: 'Isolate laterally infected hosts and identify the shadow-copy destruction command.',
    difficulty: 'Hard',
    domain: 'Ransomware Defense',
    basePoints: 1900,
    parSeconds: 210,
    image: intelFirewallGateImg,
    briefing:
      'EDR telemetry caught ransomware staging tools spreading from a compromised workstation across a jump host, file server, and domain controller while attempting to wipe volume shadow backups.',
    objective:
      'Isolate all 4 compromised hosts cleanly without taking healthy nodes offline, and identify the shadow-copy deletion binary.',
    hints: [
      'Trace the lateral movement chain chronologically from ws04 -> jump02 -> fs01 -> dc01.',
      'Healthy monitoring/backup nodes without suspicious process trees should remain online.',
      'Windows attackers routinely execute vssadmin.exe delete shadows /all /quiet before file encryption.',
    ],
    threatIntel: {
      id: 'intel-08',
      title: 'Automated Lateral Movement & Shadow Copy Inhibit-Recovery',
      mitreId: 'T1490',
      mitreTactic: 'Impact',
      actorPattern: 'Human-Operated Ransomware Operators',
      cveOrCampaign: 'Enterprise SMB Lateral Encryption Chain',
      observedDate: '2026-10',
      severity: 'Critical',
      summary:
        'Before deploying encryption payloads, ransomware operators disable Windows Volume Shadow Copies (vssadmin) to prevent rapid endpoint recovery.',
      indicators: [
        'vssadmin.exe or wmic shadowcopy delete execution spikes',
        'Rapid PsExec/WMI lateral hops from workstation to jump host and DC',
        'High-entropy file renames staging across shared SMB volumes',
      ],
      defenseTakeaway:
        'Contain affected hosts immediately at the EDR/network layer, maintain immutable offline backups, and alert on shadow-copy deletion commands.',
    },
  },
  {
    id: 9,
    slug: 'cloud-ssrf-imds',
    title: 'Metadata Mirage',
    subtitle: 'Block link-local SSRF against cloud metadata and replace wildcard IAM permissions.',
    difficulty: 'Hard',
    domain: 'Cloud & SSRF',
    basePoints: 2050,
    parSeconds: 220,
    image: intelCryptoVaultImg,
    briefing:
      'A URL preview microservice fetched http://169.254.169.254/latest/meta-data/ and leaked temporary IAM credentials carrying over-scoped S3 wildcard privileges.',
    objective:
      'Block 169.254.169.254 link-local SSRF egress, require IMDSv2 session tokens, and scope IAM to s3:GetObject on the specific artifact bucket only.',
    hints: [
      'Toggle Link-Local / Metadata egress from Permitted to Blocked to cut off 169.254.169.254 SSRF.',
      'Require IMDSv2 (HttpTokens: required) so simple GET requests cannot read instance credentials.',
      'Narrow IAM actions to s3:GetObject and resources to the specific target bucket rather than "*".',
    ],
    threatIntel: {
      id: 'intel-09',
      title: 'Cloud SSRF to IMDSv1 Credential Theft & Wildcard IAM Escalation',
      mitreId: 'T1552.005',
      mitreTactic: 'Credential Access',
      actorPattern: 'Cloud-Native Exploitation',
      cveOrCampaign: 'IMDSv1 SSRF & Over-Privileged Instance Roles',
      observedDate: '2026-10',
      severity: 'Critical',
      summary:
        'Unvalidated server-side URL fetchers paired with unauthenticated IMDSv1 endpoints allow attackers to steal ephemeral cloud IAM credentials and pivot across buckets.',
      indicators: [
        'Outbound HTTP requests targeting 169.254.169.254 from web workers',
        'IAM policies containing Action: "*" or Resource: "*"',
        'Unusual S3 GetObject/ListBucket calls from external IPs using role creds',
      ],
      defenseTakeaway:
        'Enforce IMDSv2 (HttpTokens: required), block link-local SSRF destinations in egress filters, and scope IAM policies to exact actions and buckets.',
    },
  },
  {
    id: 10,
    slug: 'supply-chain-apt',
    title: 'Core Vault Lockdown',
    subtitle: 'Quarantine the trojanized build package, decode the C2 domain, and sinkhole exfiltration.',
    difficulty: 'Expert',
    domain: 'Supply Chain APT',
    basePoints: 2500,
    parSeconds: 260,
    image: escapeVaultHeroImg,
    briefing:
      'A stealthy APT compromised the CI artifact registry, injecting a postinstall hook into an authentication helper tarball that beacons to an encoded C2 vault domain.',
    objective:
      'Select the trojanized package, supply its SHA-256 hash prefix, decode the C2 exfiltration domain, and activate the DNS sinkhole to seal the vault.',
    hints: [
      'Inspect the SBOM diff for a newly bumped auth-helper tarball containing unexpected postinstall scripts: auth-helper-2.4.1.tgz.',
      'Check the tampered artifact manifest for the 6-char hex digest prefix 9f8e7d.',
      'Decode the Base64 beacon string to recover exfil-vault.badc2.net and enable the DNS sinkhole.',
    ],
    threatIntel: {
      id: 'intel-10',
      title: 'Trojanized CI/CD Package Postinstall & Encoded DNS/HTTP C2',
      mitreId: 'T1195.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Nation-State / Supply Chain APT',
      cveOrCampaign: 'Compromised Dependency Build Pipeline',
      observedDate: '2026-11',
      severity: 'Critical',
      summary:
        'By tampering with an upstream package tarball in the CI pipeline, threat actors obtain code execution inside production containers and exfiltrate secrets via encoded beacons.',
      indicators: [
        'Unexpected postinstall hooks in auth-helper-2.4.1.tgz',
        'SHA-256 artifact checksum mismatch against signed SBOM provenance',
        'Base64-encoded C2 endpoint pointing to exfil-vault.badc2.net',
      ],
      defenseTakeaway:
        'Verify cryptographic lockfiles and SLSA provenance in CI, disable unapproved lifecycle scripts, and sinkhole unauthorized egress.',
    },
  },
];
