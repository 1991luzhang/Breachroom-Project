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
    briefing:
      'Fictional training scenario: A SPAN-port capture from VLAN-Finance (10.10.1.0/24) shows DNS, ARP, TCP, TLSv1.3, HTTP, and ICMP frames with no IDS alert labels. Correlate Layer 2 MAC bindings, timestamps, and payloads against the switch inventory baseline to determine what happened on the wire.',
    objective:
      'Inspect and correlate the capture stream to flag the primary anomalous incident frames (and optionally corroborating redirected frames), then submit the exposed override key.',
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
  },
];
