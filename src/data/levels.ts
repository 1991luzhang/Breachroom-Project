import type { AchievementDefinition, RoomDefinition } from '../types/game';

export const HERO_VAULT_IMAGE = '/src/assets/images/escape_vault_hero_1796853429179.jpg';
export const PHISHING_IMAGE = '/src/assets/images/intel_phishing_lure_1796853428836.jpg';
export const FIREWALL_IMAGE = '/src/assets/images/intel_firewall_gate_1796853429828.jpg';
export const CRYPTO_IMAGE = '/src/assets/images/intel_crypto_vault_1796853430479.jpg';

export const ROOMS: RoomDefinition[] = [
  {
    id: 1,
    slug: 'operation-lookalike',
    title: 'Operation Lookalike',
    subtitle: 'Phishing & Email Authentication Inspector',
    difficulty: 'Easy',
    domain: 'Phishing & Email Auth',
    basePoints: 1000,
    parSeconds: 120,
    briefing:
      'An executive mailbox was flooded with urgent SSO and vendor messages minutes before an unauthorized token grant. Inspect the raw mail headers and destination URLs inside the quarantined inbox to isolate the phishing lures.',
    objective:
      'Flag all 3 malicious emails, then pinpoint the exact lookalike domain used in the active lure to unlock Door 01.',
    hints: [
      'Check the Authentication-Results header: legitimate corporate mail passes SPF, DKIM, and DMARC from the exact domain.',
      'Look closely at character substitution (homoglyphs/typosquatting) like "rn" standing in for "m" or "1" replacing "l" in links.',
      'Emails #1, #3, and #4 are malicious. Select email #1 ("Urgent SSO Password Expiry") and click the spoofed domain "rnicrosoft-sso.com" in its destination link.',
    ],
    image: PHISHING_IMAGE,
    threatIntel: {
      id: 'intel-01',
      title: 'AiTM Phishing & Typosquatting Infrastructure',
      mitreId: 'T1566.002',
      mitreTactic: 'Initial Access',
      actorPattern: 'Scattered Spider / UNC3944',
      cveOrCampaign: 'CISA Advisory AA23-320A · Adversary-in-the-Middle SSO Lures',
      observedDate: '2026 Threat Feed',
      severity: 'High',
      summary:
        'Modern intrusion groups register lookalike domains days before an attack to proxy corporate SSO logins and steal session cookies, bypassing basic SMS or push MFA.',
      indicators: [
        'Display name matches trusted brand while Return-Path and Reply-To diverge',
        'SPF=fail or DMARC=fail alongside newly registered lookalike domains',
        'Homoglyph substitutions (rnicrosoft, paypa1, corp-support-login.co)',
      ],
      defenseTakeaway:
        'Enforce DMARC p=reject on corporate domains, inspect actual href targets before clicking, and pair login flows with phishing-resistant FIDO2/WebAuthn security keys.',
    },
  },
  {
    id: 2,
    slug: 'the-salted-vault',
    title: 'The Salted Vault',
    subtitle: 'Password Hashing & Rainbow Table Lab',
    difficulty: 'Easy',
    domain: 'Password Hashing',
    basePoints: 1100,
    parSeconds: 130,
    briefing:
      'Attackers dumped a legacy authentication table containing unsalted MD5 digests. Two employees unknowingly share the same weak password, producing identical hashes in the breach dump.',
    objective:
      'Use the rainbow lookup table to crack the compromised legacy MD5 hash, then configure a hardened hashing policy to rotate the vault.',
    hints: [
      'Identical unsalted hashes (like 5f4dcc3b5aa765d61d8327deb882cf99) instantly reveal when two users share the exact same password.',
      'Run the Rainbow Table lookup on the MD5 hash, then select an adaptive memory-hard algorithm (Argon2id or bcrypt) with unique per-user salts and cost factor >= 12.',
      'The cracked MD5 password is "password" (or "dragon2024" for the service hash—check the lookup output!). Set Algorithm = Argon2id, Per-User Salt = Enabled, and Work Factor >= 12.',
    ],
    image: CRYPTO_IMAGE,
    threatIntel: {
      id: 'intel-02',
      title: 'Infostealer Credential Dumps & Offline Hash Cracking',
      mitreId: 'T1110.002',
      mitreTactic: 'Credential Access',
      actorPattern: 'LummaC2 / Raccoon Infostealer Ecosystem',
      cveOrCampaign: 'OWASP Password Storage Cheat Sheet · GPU Cracking Benchmarks',
      observedDate: '2026 Threat Feed',
      severity: 'High',
      summary:
        'Modern GPU clusters compute over 150 billion MD5 hashes per second, turning unsalted or fast-hashed password dumps into cleartext credentials within minutes.',
      indicators: [
        '32-character hex strings without algorithm prefixes indicate raw MD5',
        'Duplicate hashes across separate user rows prove missing per-user salts',
        'Fast SHA-256 without key stretching remains vulnerable to brute force',
      ],
      defenseTakeaway:
        'Always use adaptive, salted password hashing functions—Argon2id (preferred) or bcrypt (cost 12+)—never raw MD5, SHA-1, or unsalted SHA-256.',
    },
  },
  {
    id: 3,
    slug: 'perimeter-gatehouse',
    title: 'Perimeter Gatehouse',
    subtitle: 'Stateful Firewall ACL & Port Simulator',
    difficulty: 'Easy',
    domain: 'Firewall ACLs',
    basePoints: 1200,
    parSeconds: 150,
    briefing:
      'Internet-wide scanners are hammering exposed management ports on the edge firewall. Someone left an overly broad "Allow Any" rule near the top of the Access Control List.',
    objective:
      'Order and configure the firewall rules (top-down, first-match wins) so all 6 simulated traffic flows are accurately permitted or dropped.',
    hints: [
      'Firewalls evaluate rules from top (#1) to bottom. The first rule matching a packet decides its fate.',
      'Allow HTTPS (443/TCP) to Web DMZ from Any, Allow SSH (22/TCP) ONLY from Admin VPN (10.8.0.0/24), and Deny Telnet (23), SMB (445), and RDP (3389) from external traffic.',
      'Make sure your specific Allow SSH from 10.8.0.0/24 rule sits ABOVE any Deny 22 from Any rule, and place an explicit Deny Any catch-all at the bottom.',
    ],
    image: FIREWALL_IMAGE,
    threatIntel: {
      id: 'intel-03',
      title: 'Automated Exposure Scanning & Exposed Remote Admin Ports',
      mitreId: 'T1046',
      mitreTactic: 'Discovery',
      actorPattern: 'Ransomware Initial Access Brokers & Botnets',
      cveOrCampaign: 'CISA Known Exploited Risks · Exposed RDP (3389) & SMB (445)',
      observedDate: '2026 Threat Feed',
      severity: 'Critical',
      summary:
        'Initial access brokers continuously scan IPv4 ranges for exposed RDP (3389), SMB (445), and Telnet (23), compromising unpatched or brute-forced gateways within hours of exposure.',
      indicators: [
        'Inbound SYN packets on 3389/TCP, 445/TCP, or 23/TCP from external ASNs',
        'Misordered ACL rules where a broad Allow overrides specific Denies',
        'Missing default-deny catch-all at the bottom of the firewall chain',
      ],
      defenseTakeaway:
        'Follow Zero-Trust perimeter hygiene: deny all inbound traffic by default, restrict SSH/RDP behind VPN or bastion hosts, and audit top-down ACL rule order.',
    },
  },
  {
    id: 4,
    slug: 'wiretap-capture',
    title: 'Wiretap Capture',
    subtitle: 'PCAP Frame & OSI Protocol Forensics',
    difficulty: 'Medium',
    domain: 'Network Forensics',
    basePoints: 1350,
    parSeconds: 165,
    briefing:
      'Our packet sensor captured anomalous Layer 2 and Layer 7 traffic inside the finance VLAN. An attacker is poisoning ARP tables and sniffing unencrypted internal HTTP sessions.',
    objective:
      'Inspect the 7 PCAP frames to identify both the rogue ARP spoofing frame and the cleartext HTTP credential leak, then submit the leaked override token.',
    hints: [
      'Compare Frame #2 (Gateway ARP) with Frame #5: two different MAC addresses claim to own the same gateway IP (10.10.1.1).',
      'Plaintext HTTP (Port 80) exposes Authorization headers and POST form bodies in clear ASCII—unlike TLS 1.3.',
      'Flag Frame #5 (Gratuitous ARP MAC mismatch) and Frame #6 (HTTP POST /api/login), then enter the override token found inside Frame #6 payload.',
    ],
    threatIntel: {
      id: 'intel-04',
      title: 'LAN Adversary-in-the-Middle & Cleartext Sniffing',
      mitreId: 'T1040',
      mitreTactic: 'Credential Access',
      actorPattern: 'Internal Pivot / Responder & ARP Spoofing Actors',
      cveOrCampaign: 'MITRE T1557.002 · ARP Cache Poisoning & HTTP Downgrade',
      observedDate: '2026 Threat Feed',
      severity: 'High',
      summary:
        'Once inside a flat LAN, attackers forge gratuitous ARP replies to route victim traffic through their interface and harvest credentials from legacy unencrypted HTTP or NTLM protocols.',
      indicators: [
        'Duplicate IP-to-MAC mappings in ARP replies for the default gateway',
        'Unencrypted TCP/80 POST requests carrying credentials or API keys',
        'Missing Dynamic ARP Inspection (DAI) on access switches',
      ],
      defenseTakeaway:
        'Encrypt all internal east-west traffic with TLS, disable legacy plaintext protocols, and enable Dynamic ARP Inspection with DHCP Snooping on switches.',
    },
  },
  {
    id: 5,
    slug: 'query-sandbox',
    title: 'Query Sandbox',
    subtitle: 'SQL Injection Exploitation & Parameterized Patching',
    difficulty: 'Medium',
    domain: 'SQL Injection',
    basePoints: 1450,
    parSeconds: 170,
    briefing:
      'A partner portal login endpoint concatenates raw user input directly into a SQL statement. Reproduce the injection in the safe sandbox to witness the AST break, then ship the parameterized patch.',
    objective:
      'Bypass the vulnerable query in Stage 1 to prove the flaw, then apply a prepared statement and input validation in Stage 2.',
    hints: [
      'When input is concatenated inside single quotes, injecting a quote (\') closes the string literal and lets SQL operators like OR change the WHERE clause.',
      'In Stage 1, test a tautology payload such as: \' OR \'1\'=\'1 — watch how the query parser evaluates the condition as always true.',
      'In Stage 2, choose the prepared statement using placeholders (? or $1) with bound parameters instead of template string interpolation.',
    ],
    threatIntel: {
      id: 'intel-05',
      title: 'Edge Appliance & Web Portal SQL Injection Campaigns',
      mitreId: 'T1190',
      mitreTactic: 'Initial Access',
      actorPattern: 'Cl0p / Automated Perimeter Exploitation',
      cveOrCampaign: 'CISA KEV · CWE-89 Improper Neutralization of SQL Commands',
      observedDate: '2026 Threat Feed',
      severity: 'Critical',
      summary:
        'Mass-exploitation campaigns continue to target edge portals and enterprise file-transfer apps via classic SQL injection, extracting entire customer databases before defenders notice.',
      indicators: [
        'Log entries containing single quotes, UNION SELECT, or boolean tautologies',
        'Application code interpolating ${req.body.field} directly inside SQL strings',
        'Unexpected multi-row returns from single-user authentication queries',
      ],
      defenseTakeaway:
        'Never build SQL queries via string concatenation. Use parameterized prepared statements or an ORM with strict bound parameters and least-privilege DB roles.',
    },
  },
  {
    id: 6,
    slug: 'certificate-authority',
    title: 'Certificate Authority',
    subtitle: 'DNS Poisoning & TLS Certificate Chain Debugger',
    difficulty: 'Medium',
    domain: 'DNS & TLS Trust',
    basePoints: 1600,
    parSeconds: 185,
    briefing:
      'Users connecting to vault.corp.internal are hitting TLS warnings or silently routing to an external ASN. Three resolver and handshake captures await verification.',
    objective:
      'Quarantine the poisoned DNS cache entry, reject the rogue/expired certificates, and pin the verified TLS 1.3 leaf certificate fingerprint.',
    hints: [
      'An internal corporate domain (*.corp.internal) should resolve to an RFC1918 private IP (10.x.x.x), never an unverified external ASN IP.',
      'A valid TLS certificate must be unexpired, signed by the trusted Corp Root CA, and list the exact target hostname in its Subject Alternative Name (SAN).',
      'Quarantine Resolver B (poisoned external IP 185.220.101.4, DNSSEC unsigned), reject Cert A (expired / wrong SAN), and pin Tunnel C.',
    ],
    threatIntel: {
      id: 'intel-06',
      title: 'DNS Cache Poisoning & Rogue TLS Interception',
      mitreId: 'T1557',
      mitreTactic: 'Credential Access',
      actorPattern: 'Nation-State & Telecom BGP/DNS Hijacking Groups',
      cveOrCampaign: 'MITRE T1587.003 · Spoofed Certificates & DNSSEC Gaps',
      observedDate: '2026 Threat Feed',
      severity: 'High',
      summary:
        'Attackers poison recursive DNS resolvers or intercept traffic with self-signed certificates to silently read encrypted payloads when clients ignore certificate validation errors.',
      indicators: [
        'Unsigned DNS responses pointing internal domains to foreign external IP blocks',
        'Subject Alternative Name (SAN) mismatch or untrusted self-signed issuers',
        'Deprecated TLS 1.0/1.1 cipher suites or expired validity windows',
      ],
      defenseTakeaway:
        'Enforce DNSSEC validation, TLS 1.3 with strict certificate chain verification, and certificate pinning on sensitive internal API clients.',
    },
  },
  {
    id: 7,
    slug: 'token-forge',
    title: 'Token Forge',
    subtitle: 'JWT Manipulation & MFA Fatigue Defense',
    difficulty: 'Hard',
    domain: 'Identity & JWT',
    basePoints: 1750,
    parSeconds: 200,
    briefing:
      'An identity alert fired after an employee received 14 rapid MFA push notifications at 03:12 UTC, followed by an unexpected admin API call carrying a suspicious JSON Web Token.',
    objective:
      'Decode the intercepted JWTs, revoke the forged "alg: none" admin session, kill the MFA-bombed residential proxy session, and lock down auth policies.',
    hints: [
      'A JWT has 3 Base64URL parts: header.payload.signature. If header specifies "alg": "none", a buggy verifier accepts unsigned forged claims.',
      'Compare the 3 active sessions: one originated from a foreign residential proxy right after 14 denied MFA push prompts.',
      'Select Session #2 (alg: none forged admin token) and Session #3 (MFA fatigue overseas proxy) to revoke, then enable HS256 Strict Allowlist + FIDO2 Number Matching.',
    ],
    threatIntel: {
      id: 'intel-07',
      title: 'MFA Push Bombing & JWT Algorithm Confusion',
      mitreId: 'T1621',
      mitreTactic: 'Credential Access',
      actorPattern: 'Lapsus$ / Midnight Blizzard Identity TTPs',
      cveOrCampaign: 'CWE-347 Improper Verification of Cryptographic Signature',
      observedDate: '2026 Threat Feed',
      severity: 'Critical',
      summary:
        'Adversaries pair stolen passwords with relentless push notifications until fatigued users tap "Approve", or exploit libraries that honor unsigned "alg": "none" JWT headers.',
      indicators: [
        'Burst of >10 failed/denied MFA pushes followed by a single approval from a new IP',
        'Decoded JWT header containing "alg": "none" with missing signature segment',
        'Role elevation claims ("role": "admin") inside unsigned tokens',
      ],
      defenseTakeaway:
        'Disable simple approve/deny push prompts in favor of FIDO2 or number-matching MFA, and explicitly enforce a single cryptographic algorithm on JWT verification.',
    },
  },
  {
    id: 8,
    slug: 'containment-grid',
    title: 'Containment Grid',
    subtitle: 'Ransomware Kill Chain & Lateral Movement Isolation',
    difficulty: 'Hard',
    domain: 'Ransomware Defense',
    basePoints: 1900,
    parSeconds: 210,
    briefing:
      'EDR telemetry shows Living-off-the-Land binaries and PsExec spreading across the corporate subnet. You must trace Patient Zero and isolate compromised nodes without severing the clean public Web-DMZ.',
    objective:
      'Inspect all 6 network nodes, select ONLY the compromised nodes in the active kill chain, and execute containment.',
    hints: [
      'Click each node in the topology to check its running processes. Look for encoded PowerShell, PsExec lateral hops, and vssadmin shadow-copy deletion.',
      'Trace the timeline: phishing macro started on Workstation-04, pivoted via JumpHost-02, encrypted FileShare-01, and is probing DC-Primary.',
      'Isolate Workstation-04, JumpHost-02, FileShare-01, and DC-Primary—leave clean Web-DMZ and immutable offline Backup-NAS untouched.',
    ],
    threatIntel: {
      id: 'intel-08',
      title: 'Akira / LockBit 3.0 Living-off-the-Land Lateral Movement',
      mitreId: 'T1021.002',
      mitreTactic: 'Lateral Movement',
      actorPattern: 'Akira / LockBit / RansomHub Affiliates',
      cveOrCampaign: 'CISA #StopRansomware · SMB/PsExec & Volume Shadow Deletion',
      observedDate: '2026 Threat Feed',
      severity: 'Critical',
      summary:
        'Modern ransomware affiliates dwell silently using legitimate admin tools (PsExec, WMI, PowerShell) to reach Domain Controllers and destroy Volume Shadow Copies before detonating encryption.',
      indicators: [
        'powershell.exe -enc launching Cobalt Strike / Sliver beacons',
        'psexec.exe or wmic moving laterally across workstations and file servers',
        'vssadmin.exe delete shadows /all /quiet preceding encryption',
      ],
      defenseTakeaway:
        'Segment workstations from Domain Controllers, disable SMB lateral admin shares where unneeded, and maintain immutable offline backups.',
    },
  },
  {
    id: 9,
    slug: 'metadata-leak',
    title: 'Metadata Leak',
    subtitle: 'Cloud SSRF & IAM Least-Privilege Hardening',
    difficulty: 'Hard',
    domain: 'Cloud & SSRF',
    basePoints: 2050,
    parSeconds: 220,
    briefing:
      'An attacker exploited a URL-fetching preview microservice to query the cloud Instance Metadata Service (169.254.169.254) and steal temporary IAM role credentials.',
    objective:
      'Trace the SSRF metadata path, block link-local SSRF addresses, enforce IMDSv2 session tokens, and rewrite the wildcard IAM policy to least privilege.',
    hints: [
      'Cloud instances expose metadata at 169.254.169.254. Under IMDSv1, a simple unauthenticated HTTP GET returns IAM role keys.',
      'Review the attached IAM JSON policy: "Action": "*" and "Resource": "*" gives the web server admin control over every S3 bucket.',
      'Apply all 3 fixes: Block CIDR 169.254.0.0/16 in the URL fetcher, switch Instance Metadata to IMDSv2 (Required), and scope IAM to s3:GetObject on arn:aws:s3:::corp-public-assets/*.',
    ],
    threatIntel: {
      id: 'intel-09',
      title: 'SSRF-to-IMDS Credential Exfiltration & Wildcard IAM',
      mitreId: 'T1552.005',
      mitreTactic: 'Credential Access',
      actorPattern: 'Cloud Intrusion & Automated Credential Harvesters',
      cveOrCampaign: 'OWASP A10 Server-Side Request Forgery · IMDSv1 Exploitation',
      observedDate: '2026 Threat Feed',
      severity: 'Critical',
      summary:
        'Server-Side Request Forgery against cloud metadata endpoints remains one of the fastest paths from a minor web bug to full cloud account compromise when IAM roles carry wildcard permissions.',
      indicators: [
        'Outbound proxy requests targeting 169.254.169.254/latest/meta-data/',
        'IAM STS temporary tokens replayed from external IP addresses',
        'Over-scoped IAM policies with Action: "*" or s3:* on Resource: "*"',
      ],
      defenseTakeaway:
        'Mandate IMDSv2 (PUT token-authenticated metadata), validate/allowlist outbound fetch targets against RFC1918 & link-local CIDRs, and enforce strict IAM least privilege.',
    },
  },
  {
    id: 10,
    slug: 'zero-day-finale',
    title: 'Zero-Day Finale',
    subtitle: 'Multi-Stage APT Supply Chain Containment',
    difficulty: 'Expert',
    domain: 'Supply Chain APT',
    basePoints: 2500,
    parSeconds: 260,
    briefing:
      'The final vault bulkhead is locked behind a multi-stage supply chain intrusion. A compromised CI/CD dependency is exfiltrating keys via Base64-encoded DNS beacons to an external C2 server.',
    objective:
      'Complete all 3 containment stages: verify the SBOM checksums, decode the DNS C2 beacon domain, and input the master lockdown sequence.',
    hints: [
      'Stage 1: Compare each build artifact SHA-256 prefix against the signed SBOM manifest—one tarball checksum does not match.',
      'Stage 2: Decode the Base64 chunk inside the suspicious TXT/A DNS subdomain query to reveal the true C2 exfil domain.',
      'Stage 1 artifact is "auth-helper-2.4.1.tgz" (hash prefix 9f8e7d). Stage 2 decoded domain is "exfil-vault.badc2.net". Combine them in Stage 3 to seal the core.',
    ],
    threatIntel: {
      id: 'intel-10',
      title: 'CI/CD Supply Chain Compromise & DNS C2 Tunneling',
      mitreId: 'T1195.002',
      mitreTactic: 'Initial Access & Exfiltration',
      actorPattern: 'Advanced Persistent Threat (APT) Supply Chain Operators',
      cveOrCampaign: 'SLSA / SBOM Integrity · XZ Utils & Codecov TTP Pattern',
      observedDate: '2026 Threat Feed',
      severity: 'Critical',
      summary:
        'Elite adversaries target upstream build pipelines, package registries, and CI runners to inject silent backdoors that beacon out over innocuous-looking DNS queries.',
      indicators: [
        'Artifact SHA-256 digest mismatch against signed release SBOM',
        'High-entropy Base64/Hex labels in DNS queries to newly registered domains',
        'Unauthorized outbound DNS/HTTPS traffic from build runners',
      ],
      defenseTakeaway:
        'Verify cryptographic provenance (SLSA/SBOM) on all dependencies, pin immutable artifact hashes, and inspect outbound DNS entropy for tunneling.',
    },
  },
];

export const ACHIEVEMENTS: AchievementDefinition[] = [
  {
    id: 'first_breach',
    title: 'First Breach Contained',
    description: 'Clear Room 01 and stop the lookalike phishing campaign.',
    category: 'Mastery',
    iconName: 'shield',
  },
  {
    id: 'hash_whisperer',
    title: 'Hash Whisperer',
    description: 'Solve Room 02 (The Salted Vault) without using any hints.',
    category: 'Stealth',
    iconName: 'key',
  },
  {
    id: 'packet_surgeon',
    title: 'Packet Surgeon',
    description: 'Uncover the ARP spoof and HTTP leak in Room 04.',
    category: 'Mastery',
    iconName: 'activity',
  },
  {
    id: 'perimeter_architect',
    title: 'Zero-Trust Architect',
    description: 'Complete all foundational & intermediate rooms (Rooms 01–05).',
    category: 'Mastery',
    iconName: 'layers',
  },
  {
    id: 'shadowban_slayer',
    title: 'Token Guardian',
    description: 'Defeat the forged JWT & MFA bombing attack in Room 07.',
    category: 'Mastery',
    iconName: 'lock',
  },
  {
    id: 'containment_commander',
    title: 'Containment Commander',
    description: 'Contain the ransomware kill chain in Room 08 with zero errors.',
    category: 'Stealth',
    iconName: 'cpu',
  },
  {
    id: 'least_privilege',
    title: 'Least Privilege Purist',
    description: 'Enforce IMDSv2 and least-privilege IAM in Room 09.',
    category: 'Mastery',
    iconName: 'cloud',
  },
  {
    id: 'apt_hunter',
    title: 'APT Hunter',
    description: 'Defeat the 3-stage supply chain breach in Room 10.',
    category: 'Mastery',
    iconName: 'terminal',
  },
  {
    id: 'ghost_protocol',
    title: 'Ghost Protocol',
    description: 'Complete at least 5 different rooms with 0 hints used.',
    category: 'Stealth',
    iconName: 'eye',
  },
  {
    id: 'speedrunner',
    title: 'Rapid Responder',
    description: 'Escape any room in under 45 seconds.',
    category: 'Speed',
    iconName: 'zap',
  },
  {
    id: 'threat_analyst',
    title: 'Threat Intel Analyst',
    description: 'Inspect at least 5 Threat Intelligence advisories.',
    category: 'Intel',
    iconName: 'radar',
  },
  {
    id: 'grand_escape',
    title: 'Grand Vault Escape',
    description: 'Clear all 10 cybersecurity escape rooms.',
    category: 'Mastery',
    iconName: 'award',
  },
];
