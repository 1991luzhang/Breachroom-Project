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
        'Visual lookalike domain rnicrosoft-sso.com in login redirect URI',
        'Misaligned Return-Path and Reply-To headers across unrelated external domains',
      ],
      defenseTakeaway:
        'Enforce phishing-resistant FIDO2/WebAuthn credentials bound to genuine origin domains, publish DMARC p=reject on corporate domains, and flag lookalike domain registrations.',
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
        'Observed evidence: Frame #2 maps gateway 10.10.1.1 to 00:1a:2b:3c:4d:01, Frame #5 sends a gratuitous ARP reply mapping 10.10.1.1 to 02:42:ac:11:99:02, and Frame #6 transmits a cleartext HTTP POST containing override_key to destination MAC 02:42:ac:11:99:02. Inferred behavior: an on-path host poisoned the workstation ARP cache to intercept unencrypted internal traffic.',
      indicators: [
        'Conflicting MAC address claiming the default gateway IP (10.10.1.1)',
        'Workstation Ethernet destination MAC switching to the new MAC on subsequent frames',
        'Cleartext HTTP POST over TCP/80 carrying authentication secrets',
      ],
      defenseTakeaway:
        'Enable Dynamic ARP Inspection (DAI) with DHCP Snooping on access switches, enforce TLS/HTTPS (with HSTS/mTLS) for internal APIs, and eliminate static cleartext override keys.',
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
      'Capture A resolves to the expected internal RFC 1918 IP, but presents an expired self-signed certificate with a mismatched SAN (*.evil-proxy.net) -> Reject Rogue Certificate.',
      'Capture B shows corroborating DNS poisoning: vault.corp.internal is an internal-only split-horizon zone (10.20.4.15), yet an unauthorized forwarder injected external documentation IP 198.51.100.44 with an invalid public-CA cert -> Quarantine Poisoned DNS.',
      'Capture C validates end-to-end against the Corporate Internal Root CA, matching SAN, and validity window; copy at least the first 8 hex chars (7c4a8d09) from its 64-character SHA-256 fingerprint.',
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
        'mshta.exe / encoded PowerShell spawning from email attachment on Workstation-04',
        'PsExec and remote WMI execution pivoting from JumpHost-02 to FileShare-01 and DC-Primary',
        'vssadmin.exe delete shadows /all /quiet and ntdsutil IFM extraction attempts',
      ],
      defenseTakeaway:
        'Correlate process lineage and network peers before isolating hosts, preserve volatile memory/evidence prior to remediation, plan safe DC containment/krbtgt rotation, and validate immutable backups before restoring services.',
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
        '64-hex SHA-256 mismatch between signed SBOM lockfile and published tarball',
        'Missing SLSA attestation and unauthorized external CI runner publishing auth-helper-2.4.1.tgz with a new postinstall hook',
        'Base64-encoded TXT DNS beacons originating from auth-api-prod and billing-worker-prod',
      ],
      defenseTakeaway:
        'Verify cryptographic lockfiles and SLSA/Sigstore provenance in CI, disable untrusted lifecycle scripts, quarantine tampered packages, rotate all exposed CI/CD and runtime credentials, rebuild affected workloads from trusted source, and sinkhole C2 egress.',
    },
  },
];
