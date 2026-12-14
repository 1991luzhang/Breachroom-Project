import type { AcademyServerChallengeDefinition } from '../types';

export const DNS_TLS_PKI_CHALLENGES: readonly AcademyServerChallengeDefinition[] = [
  {
    challengeId: 'pki-01',
    incidentId: 'INC-ACA-PKI-01',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 1,
    title: 'Unrestricted DNS AXFR Zone Transfer Exposing Internal Hosts',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'BIND9 Authoritative DNS Server (DMZ)',
    estimatedMinutes: 10,
    tags: ['dns', 'axfr', 'zone-transfer', 'bind9'],
    learningObjectives: [
      'Recognize unauthorized TCP/53 AXFR zone transfer telemetry in DNS logs',
      'Spot insecure zone-transfer access controls in BIND9 configuration directives',
      'Restrict zone transfers via secondary server IP ACLs and TSIG keys',
    ],
    briefing:
      'External reconnaissance alerts flagged an unknown external client downloading the complete DNS zone file for corp.internal over TCP/53 from DMZ server ns1-ext (198.51.100.53), leaking internal HR and database host records.',
    objective:
      'Inspect the BIND9 named.conf snippet and DNS query logs to identify the misconfigured directive, source IP, and remediation controls.',
    evidence: [
      { id: 'ev-1', label: 'ns1-ext BIND9 named.conf Zone Block',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'ns1-ext',
        content: [
          'zone "corp.internal" {',
          '    type master;',
          '    file "/etc/bind/zones/db.corp.internal";',
          '    allow-query { any; };',
          '    allow-transfer { any; };',
          '    also-notify { 198.51.100.54; };',
          '};',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'ns1-ext BIND9 Query & Xfer Logs',
        category: 'System Logs',
        formatHint: 'text',
        sourceDevice: 'ns1-ext',
        content: [
          '2026-12-10T09:12:04Z xfer-out: info: client 203.0.113.44#49812 (corp.internal): transfer of \'corp.internal/IN\': AXFR started',
          '2026-12-10T09:12:04Z xfer-out: info: client 203.0.113.44#49812 (corp.internal): transfer of \'corp.internal/IN\': AXFR ended (1482 records)',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Inspect the BIND zone transfer directive in ev-1 to see why any remote host—not just the authorized secondary DNS server (`198.51.100.54`)—can perform AXFR.',
      'Check `ev-2` for the external client IP (`203.0.113.44`) that pulled 1,482 records via AXFR.',
      'Restrict `allow-transfer` to `{ key tsig-sec-dns; 198.51.100.54; };` or `{ none; };` if no secondary replicates it.',
    ],
    investigationFields: [
      {
        id: 'recon_client_ip',
        label: 'External IP That Pulled the AXFR Zone Dump',
        prompt: 'Enter the client IPv4 address logged in `xfer-out`.',
        type: 'ip_cidr',
        weight: 30,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'flawed_directive',
        label: 'Insecure BIND9 Directive Permitting Public AXFR',
        prompt: 'Provide the exact BIND9 configuration statement enabling unrestricted zone transfers.',
        type: 'config_command',
        weight: 35,
        required: true,
        placeholder: 'Enter exact vendor CLI or policy configuration command',
      },
      {
        id: 'axfr_remediation',
        label: 'Required DNS Zone Transfer Hardening Controls',
        prompt: 'Select all controls needed to block unauthorized zone transfers.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'restrict_ip_tsig', label: 'Set `allow-transfer` to the authorized secondary IP (`198.51.100.54`) authenticated with a TSIG key' },
          { id: 'fw_tcp53_acl', label: 'Block inbound TCP/53 zone transfers at the perimeter firewall except from authorized secondaries' },
          { id: 'disable_udp53', label: 'Disable UDP/53 on ns1-ext so only TCP/53 works' },
          { id: 'enable_recursion', label: 'Enable `recursion yes;` globally on ns1-ext' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'recon_client_ip',
        canonicalAnswer: '203.0.113.44',
        acceptedAlternatives: ['203.0.113.44/32'],
        missedGuidance: 'Review ev-2 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'flawed_directive',
        canonicalAnswer: 'allow-transfer { any; };',
        acceptedPatterns: ['allow-transfer\\s*\\{\\s*any'],
        missedGuidance: 'Inspect ev-1 for the `allow-transfer` statement.',
      },
      {
        fieldId: 'axfr_remediation',
        canonicalAnswer: ['restrict_ip_tsig', 'fw_tcp53_acl'],
        missedGuidance: 'Restrict `allow-transfer` with explicit secondary IP + TSIG authentication and enforce TCP/53 perimeter controls.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        recon_client_ip: '203.0.113.44',
        flawed_directive: 'allow-transfer { any; };',
        axfr_remediation: ['restrict_ip_tsig', 'fw_tcp53_acl'],
      },
      incidentSummary:
        'Unrestricted `allow-transfer { any; };` on `ns1-ext` allowed external host `203.0.113.44` to execute an AXFR zone transfer and download 1,482 `corp.internal` DNS records.',
      rootCause:
        '`allow-transfer { any; };` in `/etc/bind/named.conf` permits any IP on TCP/53 to dump the full zone file.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'allow-transfer { any; };', supportsConclusion: 'Permits unauthenticated zone transfers to any client.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'client 203.0.113.44#49812 ... AXFR ended (1482 records)', supportsConclusion: 'Confirms complete zone exfiltration.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `xfer-out` logs in ev-2 to confirm `203.0.113.44` completed an AXFR.',
        'Check `named.conf` in ev-1 to find `allow-transfer { any; };` instead of `{ key ...; 198.51.100.54; };`.',
      ],
      containmentSteps: [
        'Immediately change `allow-transfer` to `{ key tsig-ns2; 198.51.100.54; };` (or `{ none; };`) and reload BIND.',
      ],
      remediationSteps: [
        'Configure TSIG cryptographic authentication for primary-secondary AXFR/IXFR and restrict TCP/53 AXFR paths on perimeter firewalls.',
      ],
      verificationSteps: [
        'Run `dig @198.51.100.53 corp.internal AXFR` from an untrusted host and verify `Transfer failed.` (`REFUSED`).',
      ],
      keyTakeaways: [
        'Default BIND zone transfers must never be `{ any; }`.',
        'Pair IP ACLs with TSIG keys for authoritative DNS replication.',
      ],
      mitreTechniques: ['T1590.002 - Gather Victim Network Information: DNS'],
      references: [
        { title: 'RFC 8945 - Secret Key Transaction Authentication for DNS (TSIG)', identifier: 'RFC 8945' },
        { title: 'CIS BIND DNS Benchmark', identifier: 'CIS BIND' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        recon_client_ip: '203.0.113.44',
        flawed_directive: 'allow-transfer { any; }',
        axfr_remediation: ['restrict_ip_tsig', 'fw_tcp53_acl'],
      },
    ],
  },
  {
    challengeId: 'pki-02',
    incidentId: 'INC-ACA-PKI-02',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 2,
    title: 'Deprecated TLS 1.0 and RC4/3DES Ciphers Active on Payment Ingress',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'Nginx TLS Reverse Proxy (PCI-DSS Zone)',
    estimatedMinutes: 10,
    tags: ['tls', 'ciphers', 'pci-dss', 'nginx', 'downgrade'],
    learningObjectives: [
      'Identify deprecated TLS 1.0/1.1 protocols and broken RC4/CBC/3DES suites in scan reports',
      'Pinpoint weak `ssl_protocols` and `ssl_ciphers` Nginx directives',
      'Enforce TLS 1.2/1.3 with AEAD (ECDHE + AES-GCM / ChaCha20-Poly1305) suites',
    ],
    briefing:
      'A pre-audit PCI-DSS vulnerability scan flagged public payment gateway gw-pay-01 (198.51.100.44:443) as non-compliant due to accepting TLS 1.0 handshakes and weak RC4/3DES cipher suites.',
    objective:
      'Analyze the Nginx virtual host block and TLS scanner output to identify the deprecated protocol/cipher settings and select the compliant TLS configuration.',
    evidence: [
      {
        id: 'ev-1',
        label: 'gw-pay-01 Nginx TLS Server Block',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'gw-pay-01',
        content: [
          'server {',
          '    listen 443 ssl;',
          '    server_name pay.corp.example;',
          '    ssl_certificate /etc/ssl/certs/pay_fullchain.pem;',
          '    ssl_certificate_key /etc/ssl/private/pay.key;',
          '    ssl_protocols TLSv1 TLSv1.1 TLSv1.2;',
          '    ssl_ciphers HIGH:RC4-SHA:DES-CBC3-SHA:!aNULL:!MD5;',
          '    ssl_prefer_server_ciphers on;',
          '}',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'TLS Scanner Output (198.51.100.44:443)',
        category: 'Vulnerability Scan',
        formatHint: 'text',
        sourceDevice: 'scanner-01',
        content: [
          'Target: 198.51.100.44:443 (pay.corp.example)',
          'Protocols Supported: TLSv1.0 (DEPRECATED), TLSv1.1 (DEPRECATED), TLSv1.2',
          'Protocols Missing: TLSv1.3',
          'Weak Ciphers Accepted:',
          '  - TLS_RSA_WITH_RC4_128_SHA (RC4-SHA) [BROKEN]',
          '  - TLS_RSA_WITH_3DES_EDE_CBC_SHA (SWEET32 / No Forward Secrecy)',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Inspect `ssl_protocols` and `ssl_ciphers` in ev-1 to spot which legacy TLS versions and broken stream/3DES ciphers are explicitly enabled.',
      'PCI-DSS v4.0 / RFC 8996 deprecates TLS 1.0/1.1, RC4, 3DES, and static RSA key exchange without Perfect Forward Secrecy.',
      'Enforce `ssl_protocols TLSv1.2 TLSv1.3;` and restrict `ssl_ciphers` to `ECDHE` + AEAD (`AES-GCM` / `CHACHA20-POLY1305`).',
    ],
    investigationFields: [
      {
        id: 'weak_cipher_line',
        label: 'Broken Stream Cipher Explicitly Permitted in Nginx Config',
        prompt: 'Which deprecated cipher token in `ssl_ciphers` enables TLS_RSA_WITH_RC4_128_SHA?',
        type: 'short_text',
        weight: 30,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'secure_protocols_cmd',
        label: 'Compliant Nginx `ssl_protocols` Directive',
        prompt: 'Provide the Nginx `ssl_protocols` directive permitting only modern TLS versions.',
        type: 'config_command',
        weight: 35,
        required: true,
        placeholder: 'Enter exact vendor CLI or policy configuration command',
      },
      {
        id: 'cipher_hardening',
        label: 'Cipher Suite Hardening Requirements',
        prompt: 'Select all required TLS cipher hardening steps for PCI-DSS compliance.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'aead_pfs', label: 'Restrict TLS 1.2 ciphers to ECDHE with AEAD (`AES-GCM` / `CHACHA20-POLY1305`) for Forward Secrecy' },
          { id: 'drop_rc4_3des', label: 'Remove broken RC4 and 3DES ciphers (plus non-PFS RSA key exchange)' },
          { id: 'enable_sslv3', label: 'Enable `SSLv3` fallback for legacy kiosks' },
          { id: 'disable_hsts', label: 'Remove `Strict-Transport-Security` header' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'weak_cipher_line',
        canonicalAnswer: 'RC4-SHA',
        acceptedAlternatives: ['TLS_RSA_WITH_RC4_128_SHA', 'DES-CBC3-SHA'],
        missedGuidance: 'Review ev-1 and ev-2 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'secure_protocols_cmd',
        canonicalAnswer: 'ssl_protocols TLSv1.2 TLSv1.3;',
        acceptedPatterns: ['ssl_protocols\\s+TLSv1\\.2\\s+TLSv1\\.3', 'ssl_protocols\\s+TLSv1\\.3'],
        forbiddenPatterns: ['TLSv1(?:\\s|;|$)', 'TLSv1\\.1', 'SSLv3'],
        missedGuidance: 'Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition.',
      },
      {
        fieldId: 'cipher_hardening',
        canonicalAnswer: ['aead_pfs', 'drop_rc4_3des'],
        missedGuidance: 'Both removing legacy RC4/3DES/static-RSA suites and enforcing ECDHE+AEAD Forward Secrecy are mandatory.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        weak_cipher_line: 'RC4-SHA',
        secure_protocols_cmd: 'ssl_protocols TLSv1.2 TLSv1.3;',
        cipher_hardening: ['aead_pfs', 'drop_rc4_3des'],
      },
      incidentSummary:
        '`gw-pay-01` configured `ssl_protocols TLSv1 TLSv1.1 TLSv1.2` and appended `RC4-SHA:DES-CBC3-SHA` to `ssl_ciphers`, exposing the payment gateway to POODLE/BEAST/SWEET32/RC4 attacks and failing PCI-DSS.',
      rootCause:
        'Legacy TLS 1.0/1.1 protocols and broken RC4/3DES cipher suites remained active in `/etc/nginx/conf.d/`.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'ssl_protocols TLSv1 TLSv1.1 TLSv1.2; / ssl_ciphers HIGH:RC4-SHA:DES-CBC3-SHA', supportsConclusion: 'Explicitly permits deprecated protocols and broken ciphers.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'TLS_RSA_WITH_RC4_128_SHA [BROKEN] / TLS_RSA_WITH_3DES_EDE_CBC_SHA', supportsConclusion: 'Confirms live exposure on TCP/443.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `ssl_protocols` in ev-1 and note deprecated `TLSv1` and `TLSv1.1`, plus missing `TLSv1.3`.',
        'Inspect `ssl_ciphers` and ev-2 to confirm `RC4-SHA` and `DES-CBC3-SHA` are negotiated.',
      ],
      containmentSteps: [
        'Update `ssl_protocols TLSv1.2 TLSv1.3;` and replace `ssl_ciphers` with Mozilla Intermediate/Modern AEAD ECDHE suites, then `nginx -t && systemctl reload nginx`.',
      ],
      remediationSteps: [
        'Standardize Nginx/Ingress TLS templates using Mozilla SSL Configuration Generator and enable HSTS.',
      ],
      verificationSteps: [
        'Re-scan `198.51.100.44:443` with `testssl.sh` / OpenSSL and verify TLS 1.0/1.1, RC4, and 3DES all fail handshake.',
      ],
      keyTakeaways: [
        'RFC 8996 formally deprecates TLS 1.0 and TLS 1.1 across all internet protocols.',
        'Always pair TLS 1.2/1.3 with ECDHE Forward Secrecy and AEAD ciphers.',
      ],
      mitreTechniques: ['T1040 - Network Sniffing', 'T1557 - Adversary-in-the-Middle'],
      references: [
        { title: 'RFC 8996 - Deprecating TLS 1.0 and TLS 1.1', identifier: 'RFC 8996' },
        { title: 'NIST SP 800-52 Rev. 2 - TLS Guidelines', identifier: 'NIST SP 800-52r2' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        weak_cipher_line: 'RC4-SHA',
        secure_protocols_cmd: 'ssl_protocols TLSv1.2 TLSv1.3',
        cipher_hardening: ['aead_pfs', 'drop_rc4_3des'],
      },
    ],
  },
  {
    challengeId: 'pki-03',
    incidentId: 'INC-ACA-PKI-03',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 3,
    title: 'Expired Intermediate CA Chain Breaking Microservice TLS Handshakes',
    difficulty: 'Easy',
    severity: 'High',
    environment: 'Envoy API Gateway (Edge TLS Termination)',
    estimatedMinutes: 10,
    tags: ['pki', 'x509', 'intermediate-ca', 'certificate-chain'],
    learningObjectives: [
      'Diagnose TLS `CERT_HAS_EXPIRED` failures even when the leaf certificate is valid',
      'Inspect multi-certificate PEM bundles (`fullchain.pem`) using OpenSSL chain dates',
      'Replace expired intermediate CAs in server certificate chains',
    ],
    briefing:
      'Mobile and API clients began failing TLS handshakes against `api.corp.example` (`198.51.100.60:443`) with `unable to verify leaf / certificate has expired`, even though ops verified the leaf certificate does not expire until June 2027.',
    objective:
      'Examine the OpenSSL `s_client` chain inspection and Envoy TLS config to determine which certificate in the chain expired and how to fix it.',
    evidence: [
      {
        id: 'ev-1',
        label: 'openssl s_client -showcerts -connect 198.51.100.60:443',
        category: 'TLS Diagnostics',
        formatHint: 'text',
        sourceDevice: 'diag-host',
        content: [
          'Certificate chain (Current UTC Time: 2026-12-10T10:00:00Z):',
          ' 0 s:CN = api.corp.example',
          '   i:CN = Corp Public Issuing CA G1',
          '   Validity: NotBefore=2026-06-01T00:00:00Z, NotAfter=2027-06-01T23:59:59Z',
          ' 1 s:CN = Corp Public Issuing CA G1',
          '   i:CN = Global Trust Root CA',
          '   Validity: NotBefore=2016-11-30T00:00:00Z, NotAfter=2026-11-30T23:59:59Z',
          'Verify return code: 10 (certificate has expired) at depth=1',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'api-gw-01 Envoy TLS Context & Cert Store Listing',
        category: 'Device Configuration',
        formatHint: 'text',
        sourceDevice: 'api-gw-01',
        content: [
          'certificate_chain: /etc/envoy/certs/api_bundle.pem',
          '# /etc/envoy/certs/ directory contents:',
          '  api_bundle.pem   (leaf api.corp.example + Corp Public Issuing CA G1 [expired 2026-11-30])',
          '  ca_g2_chain.pem  (Corp Public Issuing CA G2 valid until 2034-12-31, cross-signed by Global Trust Root CA)',
        ].join('\n'),
      },
    ],
    topology: null,
    hints: [
      'Notice `Verify return code: 10 (certificate has expired) at depth=1` in ev-1: depth 0 is the valid leaf certificate, whereas depth 1 identifies the expired CA in the chain.',
      'Inspect ev-2: `/etc/envoy/certs/api_bundle.pem` still embeds the expired G1 intermediate instead of the renewed chain or newly issued leaf signed by G2.',
      'Re-issue/serve the leaf alongside the valid intermediate chain (`Corp Public Issuing CA G2`) and verify full chain depth.',
    ],
    investigationFields: [
      {
        id: 'expired_cert_cn',
        label: 'Common Name (CN) of the Expired Certificate in Chain',
        prompt: 'Enter the `CN` of the depth=1 certificate causing Verify return code 10.',
        type: 'short_text',
        weight: 35,
        required: true,
        placeholder: 'Provide a concise technical finding grounded in the evidence',
      },
      {
        id: 'chain_depth',
        label: 'Chain Depth Where Expiration Occurred',
        prompt: 'At which certificate chain depth did OpenSSL report expiration?',
        type: 'single_select',
        weight: 30,
        required: true,
        options: [
          { id: 'depth_0', label: 'Depth 0 (Leaf server certificate)' },
          { id: 'depth_1', label: 'Depth 1 (Intermediate Issuing CA certificate)' },
          { id: 'depth_2', label: 'Depth 2 (Client mTLS certificate)' },
        ],
      },
      {
        id: 'fix_steps',
        label: 'Remediation Actions for api-gw-01',
        prompt: 'Select all required fixes to restore valid TLS chain verification.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'replace_bundle', label: 'Rebuild `api_bundle.pem` with the valid non-expired intermediate CA chain (or re-issue leaf under G2) and reload Envoy' },
          { id: 'monitor_full_chain', label: 'Monitor expiration dates across the entire certificate chain (depth 0 and depth 1+), not only the leaf' },
          { id: 'disable_cert_verify', label: 'Instruct mobile clients to ignore TLS certificate validation errors' },
          { id: 'remove_intermediate', label: 'Serve only the leaf certificate with no intermediate CA' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'expired_cert_cn',
        canonicalAnswer: 'Corp Public Issuing CA G1',
        acceptedAlternatives: ['corp public issuing ca g1', 'CN = Corp Public Issuing CA G1'],
        missedGuidance: 'Check depth `1 s:CN = ...` in ev-1 where `NotAfter=2026-11-30`.',
      },
      {
        fieldId: 'chain_depth',
        canonicalAnswer: 'depth_1',
        missedGuidance: 'OpenSSL explicitly reports `Verify return code: 10 (certificate has expired) at depth=1`.',
      },
      {
        fieldId: 'fix_steps',
        canonicalAnswer: ['replace_bundle', 'monitor_full_chain'],
        missedGuidance: 'Update the served intermediate bundle (or re-issue under valid G2) and monitor full-chain expiry.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        expired_cert_cn: 'Corp Public Issuing CA G1',
        chain_depth: 'depth_1',
        fix_steps: ['replace_bundle', 'monitor_full_chain'],
      },
      incidentSummary:
        'While the leaf cert for `api.corp.example` was valid until 2027-06-01, Envoy served an expired Intermediate CA (`Corp Public Issuing CA G1`, expired 2026-11-30) inside `api_bundle.pem`, failing client chain verification at `depth=1`.',
      rootCause:
        'Certificate expiration monitoring checked only the leaf (depth 0) and failed to update the intermediate bundle or migrate to `Corp Public Issuing CA G2` prior to 2026-11-30.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '1 s:CN = Corp Public Issuing CA G1 ... NotAfter=2026-11-30 ... at depth=1', supportsConclusion: 'Pinpoints expired intermediate CA at depth=1.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'api_bundle.pem (leaf + Corp Public Issuing CA G1 [expired])', supportsConclusion: 'Shows Envoy serving the stale bundle.' },
      ],
      stepByStepWalkthrough: [
        'Inspect `openssl s_client` depth 0 (valid until 2027) vs depth 1 (`NotAfter=2026-11-30`).',
        'Verify Envoy `certificate_chain` points to `api_bundle.pem` holding the expired G1 intermediate.',
      ],
      containmentSteps: [
        'Replace `api_bundle.pem` with the valid renewed intermediate (or re-issue leaf under `Corp Public Issuing CA G2`) and hot-reload Envoy.',
      ],
      remediationSteps: [
        'Configure automated ACME/PKI alerts tracking minimum `NotAfter` across every certificate in the served chain.',
      ],
      verificationSteps: [
        'Run `openssl s_client -connect 198.51.100.60:443` and confirm `Verify return code: 0 (ok)`.',
      ],
      keyTakeaways: [
        'A valid leaf certificate fails verification immediately if any intermediate CA in the chain is expired.',
        'Always monitor full-chain expiration (`depth 0..N`), not just leaf expiry.',
      ],
      mitreTechniques: ['T1499 - Endpoint Denial of Service'],
      references: [
        { title: 'RFC 5280 - X.509 PKI Certificate Path Validation', identifier: 'RFC 5280' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        expired_cert_cn: 'corp public issuing ca g1',
        chain_depth: 'depth_1',
        fix_steps: ['replace_bundle', 'monitor_full_chain'],
      },
    ],
  },
  {
    challengeId: 'pki-04',
    incidentId: 'INC-ACA-PKI-04',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 4,
    title: 'Covert DNS TXT Tunneling Exfiltrating Data Past Egress Firewall',
    difficulty: 'Medium',
    severity: 'High',
    environment: 'Internal Recursive DNS & Egress Perimeter',
    estimatedMinutes: 15,
    tags: ['dns-tunneling', 'exfiltration', 'txt-record', 'rpz'],
    learningObjectives: [
      'Spot high-entropy subdomain labels and repetitive TXT queries indicative of DNS tunneling',
      'Trace client-to-resolver-to-authoritative tunneling flow when direct outbound HTTP/S is blocked',
      'Implement DNS RPZ/sinkhole blocks and anomaly rate/label-length limits',
    ],
    briefing:
      'Air-gapped build subnet 10.20.14.0/24 blocks all direct internet TCP/UDP traffic at the egress firewall, yet SOC telemetry spotted gigabytes of outbound DNS lookups flowing through internal resolver dns-rec-01 (10.20.5.53) to an unknown domain.',
    objective:
      'Correlate recursive DNS logs, firewall logs, and PCAP packet sizes to identify the internal source host, the external authoritative C2 domain/IP, and containment actions.',
    evidence: [
      {
        id: 'ev-1',
        label: 'dns-rec-01 Recursive Query Log Excerpt',
        category: 'DNS Logs',
        formatHint: 'text',
        sourceDevice: 'dns-rec-01',
        content: [
          '12:04:11.021 client 10.20.14.88#51902: query: 4a9f8c2b7e110d9a34ff8e1a9c0b2d41.t1.data-sync.example IN TXT +',
          '12:04:11.088 client 10.20.14.88#51903: query: 9c12e4f088aa31d07c5522a8119b3c7e.t1.data-sync.example IN TXT +',
          '12:04:11.154 client 10.20.14.88#51904: query: 00ff1928ab34cd56ef7890123456abcd.t1.data-sync.example IN TXT +',
          '12:04:12.002 resolver-stats: client=10.20.14.88 domain=data-sync.example qps=412 avg_label_len=32 unique_subdomains_5m=48210',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Perimeter Firewall Egress Policy & DNS Session Log',
        category: 'Firewall Logs',
        formatHint: 'text',
        sourceDevice: 'fw-edge-01',
        content: [
          'Policy 10: allow src 10.20.5.53 dst any udp/53,tcp/53 (Internal Resolver Egress)',
          'Policy 99: deny src 10.20.14.0/24 dst any any (Air-gapped Build Subnet)',
          'Session: src=10.20.5.53 dst=198.51.100.99 udp/53 bytes_out=4192044 bytes_in=19402210 domain=ns1.data-sync.example',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Resolver Cache & RPZ Configuration',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'dns-rec-01',
        content: [
          'options {',
          '    allow-recursion { 10.20.0.0/16; };',
          '    forwarders { }; # Resolves directly via root hints',
          '};',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Restricted internal workstation sends DNS queries to internal recursive resolver dns-rec-01, which resolves external zones.',
      nodes: [
        { id: 'ws', label: 'Build Host', type: 'endpoint', role: 'workstation', zone: 'restricted', ipOrCidr: '10.20.14.88' },
        { id: 'rec', label: 'dns-rec-01', type: 'server', role: 'dns', zone: 'internal', ipOrCidr: '10.20.5.53' },
        { id: 'fw', label: 'fw-edge-01', type: 'firewall', role: 'firewall', zone: 'edge', ipOrCidr: '10.20.0.1' },
        { id: 'auth', label: 'ns1.data-sync.example', type: 'server', role: 'dns', zone: 'external', ipOrCidr: '198.51.100.99' },
      ],
      links: [
        { from: 'ws', to: 'rec', label: 'UDP/53 TXT Tunnel Queries' },
        { from: 'rec', to: 'fw', label: 'Permitted Resolver Egress' },
        { from: 'fw', to: 'auth', label: 'UDP/53 -> 198.51.100.99' },
      ],
    },
    hints: [
      'Even though `10.20.14.0/24` is blocked from direct internet access (Policy 99), inspect the recursive resolver logs in ev-1 and ev-2 to trace which internal host is sending hex-encoded `TXT` queries forwarded to an external authoritative nameserver.',
      'Notice `unique_subdomains_5m=48210` and `avg_label_len=32` under `data-sync.example`.',
      'Quarantine host `10.20.14.88`, sinkhole `data-sync.example` via DNS RPZ, and isolate air-gapped subnets from external recursive resolution.',
    ],
    investigationFields: [
      {
        id: 'source_host_ip',
        label: 'Internal Host Originating the DNS Tunnel',
        prompt: 'Enter the internal workstation IP generating 48,210 unique TXT queries.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'tunnel_domain',
        label: 'External Domain Receiving Tunnel Payloads',
        prompt: 'Enter the parent domain receiving the hex-encoded TXT queries.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., resource.example.invalid',
      },
      {
        id: 'external_ns_ip',
        label: 'External Authoritative Server IP Contacted by Resolver',
        prompt: 'Enter the external IPv4 address seen in fw-edge-01 egress logs.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'tunnel_mitigations',
        label: 'Effective DNS Tunnel Containment & Architectural Fixes',
        prompt: 'Select all required actions.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'rpz_sinkhole', label: 'Add the exfiltration tunnel domain to a DNS RPZ (Response Policy Zone) NXDOMAIN/sinkhole and block the external nameserver' },
          { id: 'isolate_airgap_dns', label: 'Restrict air-gapped build subnet 10.20.14.0/24 to an internal-only DNS view that does NOT recurse to external domains' },
          { id: 'block_all_udp53_corp', label: 'Disable `dns-rec-01` across the entire company' },
          { id: 'allow_direct_https', label: 'Permit direct HTTPS outbound from 10.20.14.0/24 so DNS isn’t needed' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'source_host_ip',
        canonicalAnswer: '10.20.14.88',
        acceptedAlternatives: ['10.20.14.88/32'],
        missedGuidance: 'Check `client` IP in `dns-rec-01` query logs (ev-1).',
      },
      {
        fieldId: 'tunnel_domain',
        canonicalAnswer: 'data-sync.example',
        acceptedAlternatives: ['t1.data-sync.example', 'ns1.data-sync.example'],
        missedGuidance: 'Check the parent domain queried in ev-1 and ev-2.',
      },
      {
        fieldId: 'external_ns_ip',
        canonicalAnswer: '198.51.100.99',
        acceptedAlternatives: ['198.51.100.99/32'],
        missedGuidance: 'Check `dst=` in the firewall session log (ev-2).',
      },
      {
        fieldId: 'tunnel_mitigations',
        canonicalAnswer: ['rpz_sinkhole', 'isolate_airgap_dns'],
        missedGuidance: 'Sinkhole `data-sync.example` via RPZ and remove external internet DNS recursion from the air-gapped build subnet.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        source_host_ip: '10.20.14.88',
        tunnel_domain: 'data-sync.example',
        external_ns_ip: '198.51.100.99',
        tunnel_mitigations: ['rpz_sinkhole', 'isolate_airgap_dns'],
      },
      incidentSummary:
        'Host `10.20.14.88` bypassed the egress block on `10.20.14.0/24` by encoding stolen data inside 32-byte hex subdomain TXT queries to `data-sync.example`, which `dns-rec-01` recursively forwarded to `198.51.100.99`.',
      rootCause:
        'Air-gapped subnet `10.20.14.0/24` was allowed to query an internet-recursing resolver (`dns-rec-01`) lacking DNS RPZ filtering and TXT/entropy anomaly detection.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '10.20.14.88 ... 4a9f8c...t1.data-sync.example IN TXT (qps=412, unique=48210)', supportsConclusion: 'Demonstrates classic high-entropy DNS tunneling.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'src=10.20.5.53 dst=198.51.100.99 udp/53 bytes_out=4192044', supportsConclusion: 'Proves internal resolver bridged exfiltration past Policy 99.' },
      ],
      stepByStepWalkthrough: [
        'Inspect ev-1 to spot 32-char hex subdomains and 48,210 unique TXT queries from `10.20.14.88`.',
        'Verify ev-2 shows `dns-rec-01` (`10.20.5.53`) relaying those packets to `198.51.100.99`.',
      ],
      containmentSteps: [
        'Isolate `10.20.14.88` for forensic triage and sinkhole `data-sync.example` in DNS RPZ.',
      ],
      remediationSteps: [
        'Enforce internal-only DNS resolution for isolated build/OT subnets and deploy DNS anomaly detection (high-entropy labels, high NXDOMAIN/TXT rate).',
      ],
      verificationSteps: [
        'Verify queries to `*.data-sync.example` return NXDOMAIN/sinkhole and `10.20.14.0/24` cannot resolve external domains.',
      ],
      keyTakeaways: [
        'Allowing internal resolvers to recurse for restricted subnets creates a covert C2/exfiltration bridge.',
        'Monitor TXT volume, label length, and unique subdomain cardinality per domain.',
      ],
      mitreTechniques: ['T1071.004 - Application Layer Protocol: DNS', 'T1048.003 - Exfiltration Over Unencrypted Non-C2 Protocol'],
      references: [
        { title: 'NIST SP 800-81-2 - Secure Domain Name System Deployment Guide', identifier: 'NIST SP 800-81-2' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        source_host_ip: '10.20.14.88',
        tunnel_domain: 'data-sync.example',
        external_ns_ip: '198.51.100.99',
        tunnel_mitigations: ['rpz_sinkhole', 'isolate_airgap_dns'],
      },
    ],
  },
  {
    challengeId: 'pki-05',
    incidentId: 'INC-ACA-PKI-05',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 5,
    title: 'Disabled DNSSEC Validation Allowing Forged Upstream DNS Cache Poisoning',
    difficulty: 'Medium',
    severity: 'Critical',
    environment: 'Unbound Enterprise Recursive Resolver',
    estimatedMinutes: 15,
    tags: ['dnssec', 'cache-poisoning', 'unbound', 'validation'],
    learningObjectives: [
      'Identify Unbound DNSSEC misconfigurations (`val-permissive-mode` / missing `validator` module)',
      'Detect spoofed unsigned/forged DNS responses via `AD` flag absence and BOGUS telemetry',
      'Enforce strict DNSSEC validation with valid root trust anchors',
    ],
    briefing:
      'Finance employees using internal resolver dns-rec-02 (`10.30.5.53`) were redirected to a remote host when visiting `portal.partner-bank.example` (whose authoritative zone is DNSSEC-signed and legitimate IP is `192.0.2.80`). Investigate why the resolver cached the forged record.',
    objective:
      'Correlate Unbound config, DNS dig outputs, and resolver logs to find why DNSSEC failed to reject the forged response and select the remediation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'dns-rec-02 /etc/unbound/unbound.conf',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'dns-rec-02',
        content: [
          'server:',
          '    interface: 10.30.5.53',
          '    auto-trust-anchor-file: "/var/lib/unbound/root.key"',
          '    module-config: "validator iterator"',
          '    val-permissive-mode: yes',
          '    harden-dnssec-stripped: no',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Unbound Validation Log Stream',
        category: 'DNS Logs',
        formatHint: 'text',
        sourceDevice: 'dns-rec-02',
        content: [
          '2026-12-10T11:15:02Z unbound[4112]: info: validation failure <portal.partner-bank.example. A IN>: no signatures from 198.51.100.77',
          '2026-12-10T11:15:02Z unbound[4112]: notice: permissive mode: returning BOGUS answer 203.0.113.200 anyway!',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Client dig Query Output Against 10.30.5.53 vs Authoritative',
        category: 'DNS Telemetry',
        formatHint: 'text',
        sourceDevice: 'ws-fin-04',
        content: [
          ';; Query via dns-rec-02 (10.30.5.53):',
          ';; flags: qr rd ra; QUERY: 1, ANSWER: 1 (NO ad flag)',
          'portal.partner-bank.example. 300 IN A 203.0.113.200',
          '',
          ';; Direct Authoritative Query (DNSSEC Validated):',
          'portal.partner-bank.example. 300 IN A 192.0.2.80 (RRSIG valid)',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Network Perimeter Alert',
        category: 'SIEM Logs',
        formatHint: 'json',
        sourceDevice: 'siem-core',
        content: JSON.stringify(
          {
            event: 'SPOOFED_DNS_RESPONSE_INJECTED',
            upstream_responder_ip: '198.51.100.77',
            spoofed_domain: 'portal.partner-bank.example',
            forged_a_record: '203.0.113.200',
            legitimate_a_record: '192.0.2.80',
          },
          null,
          2
        ),
      },
    ],
    topology: {
      summary: 'Internal clients query recursive resolver dns-rec-02, which communicates with upstream authoritative DNS servers.',
      nodes: [
        { id: 'clients', label: 'Finance Clients', type: 'endpoint', role: 'workstation', zone: 'internal', ipOrCidr: '10.30.10.0/24' },
        { id: 'rec', label: 'dns-rec-02 (Unbound)', type: 'server', role: 'dns', zone: 'internal', ipOrCidr: '10.30.5.53' },
        { id: 'up-bad', label: 'Upstream Responder', type: 'server', role: 'external', zone: 'external', ipOrCidr: '198.51.100.77' },
        { id: 'auth-legit', label: 'Legit Authoritative NS', type: 'server', role: 'dns', zone: 'external', ipOrCidr: '192.0.2.80' },
      ],
      links: [
        { from: 'clients', to: 'rec', label: 'UDP/53' },
        { from: 'rec', to: 'up-bad', label: 'UDP/53 Upstream DNS' },
        { from: 'rec', to: 'auth-legit', label: 'Signed Zone' },
      ],
    },
    hints: [
      'Look at ev-2: Unbound logged `validation failure ... no signatures` on the forged response, yet still returned the spoofed A record to the client anyway.',
      'Why? In `unbound.conf` (ev-1), `val-permissive-mode: yes` and `harden-dnssec-stripped: no` instruct Unbound to ignore BOGUS validation failures and serve forged unsigned answers.',
      'Set `val-permissive-mode: no` and `harden-dnssec-stripped: yes`, then flush the poisoned cache.',
    ],
    investigationFields: [
      {
        id: 'forged_ip',
        label: 'Forged IP Address Returned for portal.partner-bank.example',
        prompt: 'Enter the poisoned A-record IPv4 cached by dns-rec-02.',
        type: 'ip_cidr',
        weight: 25,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'permissive_setting',
        label: 'Unbound Directive Causing BOGUS Answers to Be Served',
        prompt: 'Provide the exact configuration line in ev-1 that allowed failed DNSSEC validation to pass.',
        type: 'config_command',
        weight: 35,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'dnssec_remediation',
        label: 'Required Unbound Remediation & Recovery Actions',
        prompt: 'Select all required steps to enforce DNSSEC protection and recover.',
        type: 'multi_select',
        weight: 40,
        required: true,
        options: [
          { id: 'disable_permissive', label: 'Set `val-permissive-mode: no` and `harden-dnssec-stripped: yes` so BOGUS responses return SERVFAIL' },
          { id: 'flush_cache', label: 'Flush `portal.partner-bank.example` from Unbound cache (`unbound-control flush`) after hardening' },
          { id: 'remove_root_key', label: 'Delete `auto-trust-anchor-file` so validation stops checking signatures' },
          { id: 'disable_port_randomization', label: 'Pin source UDP port 53 (`outgoing-port-avoid: none`) for upstream queries' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'forged_ip',
        canonicalAnswer: '203.0.113.200',
        acceptedAlternatives: ['203.0.113.200/32'],
        missedGuidance: 'Check ev-2, ev-3, and ev-4 for the forged A record.',
      },
      {
        fieldId: 'permissive_setting',
        canonicalAnswer: 'val-permissive-mode: yes',
        acceptedPatterns: ['val-permissive-mode\\s*:\\s*yes'],
        missedGuidance: 'Review ev-1 to determine the exact vendor configuration directive required to safely remediate this condition.',
      },
      {
        fieldId: 'dnssec_remediation',
        canonicalAnswer: ['disable_permissive', 'flush_cache'],
        missedGuidance: 'Both disabling permissive mode (enforcing SERVFAIL on BOGUS) and flushing the poisoned cache are required.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        forged_ip: '203.0.113.200',
        permissive_setting: 'val-permissive-mode: yes',
        dnssec_remediation: ['disable_permissive', 'flush_cache'],
      },
      incidentSummary:
        'An attacker injected an unsigned forged A record (`203.0.113.200`) for `portal.partner-bank.example`. Although Unbound flagged the missing RRSIG as a validation failure, `val-permissive-mode: yes` and `harden-dnssec-stripped: no` forced it to serve the poisoned record.',
      rootCause:
        'Leaving `val-permissive-mode: yes` (monitoring-only mode) and `harden-dnssec-stripped: no` in production neutralizes DNSSEC protection against stripped-signature spoofing.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'val-permissive-mode: yes / harden-dnssec-stripped: no', supportsConclusion: 'Explicitly instructs Unbound to serve BOGUS responses.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'permissive mode: returning BOGUS answer 203.0.113.200 anyway!', supportsConclusion: 'Logs the exact bypass in action.' },
      ],
      stepByStepWalkthrough: [
        'Observe `validation failure ... no signatures` in ev-2 paired with `returning BOGUS answer`.',
        'Trace the setting to `val-permissive-mode: yes` in `unbound.conf`.',
      ],
      containmentSteps: [
        'Set `val-permissive-mode: no` and `harden-dnssec-stripped: yes`, reload Unbound, and flush `portal.partner-bank.example`.',
      ],
      remediationSteps: [
        'Enable `harden-below-nxdomain`, `use-caps-for-id`, and strict DNSSEC validation across all corporate resolvers.',
      ],
      verificationSteps: [
        'Query `dig @10.30.5.53 portal.partner-bank.example` and confirm `ad` flag is set and A record resolves to `192.0.2.80`.',
      ],
      keyTakeaways: [
        'Permissive DNSSEC validation logs failures without blocking poisoned answers.',
        'Always set `harden-dnssec-stripped: yes` and flush caches after remediating validation config.',
      ],
      mitreTechniques: ['T1557.004 - Adversary-in-the-Middle: DNS Spoofing'],
      references: [
        { title: 'RFC 4035 - Protocol Modifications for DNS Security Extensions', identifier: 'RFC 4035' },
        { title: 'NLnet Labs Unbound Hardening Guide', identifier: 'Unbound Docs' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        forged_ip: '203.0.113.200',
        permissive_setting: 'val-permissive-mode: yes',
        dnssec_remediation: ['disable_permissive', 'flush_cache'],
      },
    ],
  },
  {
    challengeId: 'pki-06',
    incidentId: 'INC-ACA-PKI-06',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 6,
    title: 'mTLS Admin Gateway Trusting Any Public CA Bundle Instead of Internal Device CA',
    difficulty: 'Medium',
    severity: 'Critical',
    environment: 'Nginx mTLS Admin Ingress (admin.corp.example)',
    estimatedMinutes: 15,
    tags: ['mtls', 'client-cert', 'nginx', 'trust-store'],
    learningObjectives: [
      'Spot catastrophic mTLS trust-store and `ssl_verify_client` misconfigurations',
      'Explain why trusting public CA bundles lets anyone with a free public cert pass mTLS',
      'Pin `ssl_client_certificate` to a dedicated internal client CA and enforce strict client certificate verification',
    ],
    briefing:
      'Audit logs for internal admin portal `admin.corp.example` (`198.51.100.70`) show unauthorized sessions from external IP `203.0.113.66` presenting a freshly minted Let’s Encrypt certificate (`CN=attacker-laptop.example`). Somehow Nginx mTLS validation passed.',
    objective:
      'Inspect the Nginx configuration, access logs, and certificate dumps to locate every mTLS validation flaw and fix it.',
    evidence: [
      {
        id: 'ev-1',
        label: 'gw-admin-01 Nginx mTLS Configuration',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'gw-admin-01',
        content: [
          'server {',
          '    listen 443 ssl;',
          '    server_name admin.corp.example;',
          '    ssl_certificate /etc/nginx/ssl/admin.crt;',
          '    ssl_certificate_key /etc/nginx/ssl/admin.key;',
          '    ssl_client_certificate /etc/ssl/certs/ca-certificates.crt;',
          '    ssl_verify_client optional;',
          '    ssl_verify_depth 3;',
          '    location / {',
          '        proxy_pass http://10.50.0.10:8080;',
          '        proxy_set_header X-Client-Verify $ssl_client_verify;',
          '        proxy_set_header X-Client-DN $ssl_client_s_dn;',
          '    }',
          '}',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'gw-admin-01 Access & TLS Client Cert Log',
        category: 'Web Logs',
        formatHint: 'json',
        sourceDevice: 'gw-admin-01',
        content: JSON.stringify(
          {
            timestamp: '2026-12-10T13:18:44Z',
            remote_addr: '203.0.113.66',
            request: 'POST /api/admin/users HTTP/1.1',
            status: 200,
            ssl_client_verify: 'SUCCESS',
            ssl_client_s_dn: 'CN=ext-dev-box.example',
            ssl_client_i_dn: 'C=US, O=Let\'s Encrypt, CN=R11',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-3',
        label: 'Internal PKI Directory (/etc/nginx/pki/)',
        category: 'System State',
        formatHint: 'text',
        sourceDevice: 'gw-admin-01',
        content: [
          '/etc/nginx/pki/corp-device-client-ca.pem   (Issued solely to managed Corp Admin hardware tokens)',
          '/etc/ssl/certs/ca-certificates.crt        (OS Mozilla root bundle: 140+ public Internet CAs)',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Backend App Auth Header Check (10.50.0.10:8080)',
        category: 'Application Config',
        formatHint: 'text',
        sourceDevice: 'app-admin-01',
        content: [
          '# Backend trusts any request forwarded by gw-admin-01 unless X-Client-Verify == FAILED',
          '# Does NOT verify CN or OU against an allow-list',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Reverse proxy edge-mtls-01 terminates client TLS and forwards requests to the internal admin backend.',
      nodes: [
        { id: 'ext', label: 'External Client', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '203.0.113.66' },
        { id: 'gw', label: 'gw-admin-01 (Nginx mTLS)', type: 'router', role: 'proxy', zone: 'dmz', ipOrCidr: '198.51.100.70' },
        { id: 'backend', label: 'Admin Backend App', type: 'server', role: 'server', zone: 'internal', ipOrCidr: '10.50.0.10' },
      ],
      links: [
        { from: 'ext', to: 'gw', label: 'HTTPS mTLS (Public CA Cert)' },
        { from: 'gw', to: 'backend', label: 'HTTP :8080' },
      ],
    },
    hints: [
      'Inspect the `ssl_client_certificate` bundle path in ev-1: Nginx is trusting the entire OS public CA trust store (140+ Internet CAs including Let’s Encrypt `R11` seen in ev-2) as valid mTLS client issuers.',
      'Notice also `ssl_verify_client optional;` lets clients connect even without presenting ANY certificate (`$ssl_client_verify == NONE`).',
      'Pin `ssl_client_certificate /etc/nginx/pki/corp-device-client-ca.pem;`, enforce `ssl_verify_client on;`, and check authorized SAN/CN/EKU (`TLS Web Client Authentication`) at backend/gateway.',
    ],
    investigationFields: [
      {
        id: 'flawed_ca_path',
        label: 'Over-Broad Trust Bundle Configured in `ssl_client_certificate`',
        prompt: 'Enter the file path currently trusted for mTLS client certificates in ev-1.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., /path/to/affected/resource',
      },
      {
        id: 'required_ca_path',
        label: 'Correct Dedicated Internal Client CA Path',
        prompt: 'Which certificate file in ev-3 should `ssl_client_certificate` point to instead?',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., /path/to/affected/resource',
      },
      {
        id: 'verify_mode_fix',
        label: 'Mandatory Nginx Client Verification Directive',
        prompt: 'Provide the corrected `ssl_verify_client` directive that rejects unauthenticated handshakes.',
        type: 'config_command',
        weight: 25,
        required: true,
        placeholder: 'Enter exact vendor CLI or policy configuration command',
      },
      {
        id: 'mtls_hardening',
        label: 'Additional Required mTLS Access Controls',
        prompt: 'Select all required controls to prevent unauthorized client certificates.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'validate_dn_crl', label: 'Enforce CRL/OCSP revocation checking and map authorized client SAN/DN/EKU roles on the backend' },
          { id: 'restrict_verify_depth', label: 'Lower `ssl_verify_depth` to match the private client CA hierarchy (e.g., 1 or 2)' },
          { id: 'set_verify_optional_no_ca', label: 'Change `ssl_verify_client` to `optional_no_ca`' },
          { id: 'trust_all_mozilla', label: 'Keep the system public CA bundle so external developers can self-sign' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'flawed_ca_path',
        canonicalAnswer: '/etc/ssl/certs/ca-certificates.crt',
        acceptedAlternatives: ['ca-certificates.crt'],
        acceptedPatterns: ['(?:/etc/ssl/certs/)?ca-certificates\\.crt'],
        missedGuidance: 'Check the `ssl_client_certificate` directive in ev-1.',
      },
      {
        fieldId: 'required_ca_path',
        canonicalAnswer: '/etc/nginx/pki/corp-device-client-ca.pem',
        acceptedAlternatives: ['corp-device-client-ca.pem'],
        acceptedPatterns: ['(?:/etc/nginx/pki/)?corp-device-client-ca\\.pem'],
        missedGuidance: 'Check ev-3 for the internal hardware-token client CA bundle.',
      },
      {
        fieldId: 'verify_mode_fix',
        canonicalAnswer: 'ssl_verify_client on;',
        acceptedPatterns: ['ssl_verify_client\\s+on'],
        forbiddenPatterns: ['optional', 'off'],
        missedGuidance: 'Re-examine the evidence artifacts to determine the exact vendor configuration directive required to safely remediate this condition.',
      },
      {
        fieldId: 'mtls_hardening',
        canonicalAnswer: ['validate_dn_crl', 'restrict_verify_depth'],
        missedGuidance: 'Verify client identities (DN/SAN/EKU) + revocation status, and restrict `ssl_verify_depth` to the private CA depth.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        flawed_ca_path: '/etc/ssl/certs/ca-certificates.crt',
        required_ca_path: '/etc/nginx/pki/corp-device-client-ca.pem',
        verify_mode_fix: 'ssl_verify_client on;',
        mtls_hardening: ['validate_dn_crl', 'restrict_verify_depth'],
      },
      incidentSummary:
        'Nginx pointed `ssl_client_certificate` to the OS public root CA bundle (`/etc/ssl/certs/ca-certificates.crt`) and used `ssl_verify_client optional;`, allowing any external user with a public Let’s Encrypt certificate (or no certificate at all) to pass into `admin.corp.example`.',
      rootCause:
        'Using the public Mozilla root trust store for mTLS client authentication validates certificates issued by 140+ external CAs.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'ssl_client_certificate /etc/ssl/certs/ca-certificates.crt; / ssl_verify_client optional;', supportsConclusion: 'Trusts public internet CAs and makes client certs optional.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'ssl_client_verify: SUCCESS / ssl_client_i_dn: O=Let\'s Encrypt', supportsConclusion: 'Proves a public Let’s Encrypt cert passed admin mTLS.' },
      ],
      stepByStepWalkthrough: [
        'Inspect ev-2: an external host authenticated with `O=Let\'s Encrypt, CN=R11` and got HTTP 200.',
        'Trace `ssl_client_certificate` in ev-1 to `/etc/ssl/certs/ca-certificates.crt` instead of `/etc/nginx/pki/corp-device-client-ca.pem`.',
      ],
      containmentSteps: [
        'Switch `ssl_client_certificate` to `/etc/nginx/pki/corp-device-client-ca.pem` and set `ssl_verify_client on;`.',
      ],
      remediationSteps: [
        'Enforce `ssl_crl` checking, require `Extended Key Usage: id-kp-clientAuth`, and authorize explicit client identities (`$ssl_client_s_dn`) at the application tier.',
      ],
      verificationSteps: [
        'Test `curl` with a public Let’s Encrypt cert and without any cert; both must receive HTTP 400/TLS alert failure.',
      ],
      keyTakeaways: [
        'Never trust the public OS CA bundle for mTLS client authentication.',
        'Authentication (`ssl_verify_client on` against private CA) must be paired with authorization checks on subject/SAN and CRL status.',
      ],
      mitreTechniques: ['T1078 - Valid Accounts', 'T1552.004 - Private Keys'],
      references: [
        { title: 'RFC 8446 / TLS 1.3 Client Authentication Best Practices', identifier: 'RFC 8446' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        flawed_ca_path: '/etc/ssl/certs/ca-certificates.crt',
        required_ca_path: '/etc/nginx/pki/corp-device-client-ca.pem',
        verify_mode_fix: 'ssl_verify_client on',
        mtls_hardening: ['validate_dn_crl', 'restrict_verify_depth'],
      },
    ],
  },
  {
    challengeId: 'pki-07',
    incidentId: 'INC-ACA-PKI-07',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 7,
    title: 'Revoked Leaked Client Certificate Still Accepted Due to Missing CRL Check',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'Internal Service Mesh Ingress & Private PKI',
    estimatedMinutes: 20,
    tags: ['pki', 'crl', 'ocsp', 'revocation', 'mtls'],
    learningObjectives: [
      'Trace why revoking a compromised private key in the CA does not block access unless the verifier enforces CRL/OCSP',
      'Correlate certificate serial numbers across CA revocation databases and mTLS auth logs',
      'Configure automated CRL refresh / fail-closed revocation validation',
    ],
    briefing:
      'A developer accidentally committed the `*.svc.corp.local` / `ci-runner-04` mTLS private key to a public repository. Security revoked serial `04:A9:1C:88:22` in the internal Vault PKI (`keyCompromise`), yet API gateway `gw-internal-01` continues admitting connections using that revoked certificate.',
    objective:
      'Analyze the PKI CRL status, OpenSSL certificate dump, HAProxy gateway configuration, and access logs to identify why revocation is bypassed.',
    evidence: [
      {
        id: 'ev-1',
        label: 'gw-internal-01 HAProxy Frontend mTLS Config',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'gw-internal-01',
        content: [
          'frontend internal_api_mtls',
          '    bind 10.70.1.10:8443 ssl crt /etc/haproxy/certs/api.pem ca-file /etc/haproxy/pki/internal-ca.pem verify required',
          '    # crl-file directive omitted; ca-verify-file has no OCSP stapling/checking',
          '    default_backend prod_secrets_svc',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Internal Vault PKI CRL Dump (http://10.70.0.50:8200/v1/pki/crl)',
        category: 'PKI Telemetry',
        formatHint: 'text',
        sourceDevice: 'pki-vault-01',
        content: [
          'Certificate Revocation List (CRL):',
          '    Issuer: CN = Corp Internal Issuing CA',
          '    Last Update: Dec 10 08:00:00 2026 GMT',
          '    Next Update: Dec 17 08:00:00 2026 GMT',
          'Revoked Certificates:',
          '    Serial Number: 04A91C8822',
          '        Revocation Date: Dec 10 07:45:12 2026 GMT',
          '        CRL entry extensions: X509v3 CRL Reason Code: Key Compromise',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Leaked Certificate X.509 Details',
        category: 'PKI Artifact',
        formatHint: 'text',
        sourceDevice: 'sec-triage',
        content: [
          'Subject: CN = ci-runner-04.svc.corp.local',
          'Serial Number: 04:a9:1c:88:22',
          'X509v3 CRL Distribution Points: URI:http://10.70.0.50:8200/v1/pki/crl',
          'Authority Information Access: OCSP - URI:http://10.70.0.50:8200/v1/pki/ocsp',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'HAProxy Live Connection Log (10.70.1.10:8443)',
        category: 'Web Logs',
        formatHint: 'json',
        sourceDevice: 'gw-internal-01',
        content: JSON.stringify(
          {
            ts: '2026-12-10T15:05:19Z',
            client_ip: '10.70.99.41',
            cert_verify: 0,
            cert_serial: '04A91C8822',
            cert_cn: 'ci-runner-04.svc.corp.local',
            backend_status: 200,
          },
          null,
          2
        ),
      },
      {
        id: 'ev-5',
        label: 'Firewall Policy Between DMZ Gateway and Vault PKI',
        category: 'Firewall Policy',
        formatHint: 'text',
        sourceDevice: 'fw-core-01',
        content: [
          'ACL MGMT-ISOLATION: deny tcp 10.70.1.10 10.70.0.50 eq 8200 (Gateway cannot pull CRL/OCSP over HTTP/8200)',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'HAProxy mTLS gateway authenticates client certificates issued by internal Vault PKI before forwarding to core APIs.',
      nodes: [
        { id: 'client', label: 'Client (ci-runner-04 cert)', type: 'endpoint', role: 'client', zone: 'internal', ipOrCidr: '10.70.99.41' },
        { id: 'gw', label: 'gw-internal-01 (HAProxy)', type: 'router', role: 'proxy', zone: 'dmz', ipOrCidr: '10.70.1.10' },
        { id: 'pki', label: 'pki-vault-01', type: 'server', role: 'service', zone: 'management', ipOrCidr: '10.70.0.50' },
        { id: 'svc', label: 'prod_secrets_svc', type: 'server', role: 'server', zone: 'internal', ipOrCidr: '10.70.2.20' },
      ],
      links: [
        { from: 'client', to: 'gw', label: 'mTLS :8443' },
        { from: 'gw', to: 'svc', label: 'Backend HTTP' },
        { from: 'gw', to: 'pki', label: 'Blocked TCP/8200' },
      ],
    },
    hints: [
      'Inspect ev-4 and compare it against the CA revocation log in ev-2: the compromised CI runner certificate still received `cert_verify: 0` hours after it was revoked at 07:45Z.',
      'Why? Two issues: HAProxy has no `crl-file` configured (ev-1), AND `fw-core-01` blocks `10.70.1.10 -> 10.70.0.50:8200` (ev-5), preventing automated CRL/OCSP fetches.',
      'Permit authenticated CRL/OCSP sync from `10.70.1.10` to `10.70.0.50:8200`, configure `crl-file` (plus short cert TTLs / OCSP), and rotate/deny the leaked identity.',
    ],
    investigationFields: [
      {
        id: 'revoked_serial',
        label: 'Compromised Certificate Serial Number Still Admitted',
        prompt: 'Enter the hex serial number revoked for `Key Compromise` in ev-2.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'blocking_acl_port',
        label: 'PKI Endpoint Port Blocked by fw-core-01',
        prompt: 'Which protocol/port is blocked between gw-internal-01 and pki-vault-01?',
        type: 'port_protocol',
        weight: 25,
        required: true,
        placeholder: 'e.g., udp/5514',
      },
      {
        id: 'missing_haproxy_opt',
        label: 'Missing HAProxy Bind Parameter Required for Local Revocation Enforcement',
        prompt: 'Which HAProxy `bind` option enforces Certificate Revocation List checking?',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'remediation_controls',
        label: 'Required Remediation & Architecture Controls',
        prompt: 'Select all steps needed to block the compromised cert and prevent stale revocation.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'permit_crl_sync', label: 'Allow `10.70.1.10 -> 10.70.0.50:8200` for automated CRL/OCSP refresh and configure strict CRL verification in HAProxy' },
          { id: 'short_lived_certs', label: 'Adopt short-lived workload certs (e.g., 24h TTL) and block `ci-runner-04` explicitly while CRL propagates' },
          { id: 'remove_verify_required', label: 'Change `verify required` to `verify optional` in HAProxy' },
          { id: 'reissue_same_key', label: 'Re-sign the same leaked public/private keypair with a new serial' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'revoked_serial',
        canonicalAnswer: '04A91C8822',
        acceptedAlternatives: ['04:a9:1c:88:22', '04:A9:1C:88:22'],
        missedGuidance: 'Check `Serial Number` in ev-2 and ev-4.',
      },
      {
        fieldId: 'blocking_acl_port',
        canonicalAnswer: 'tcp/8200',
        acceptedAlternatives: ['8200/tcp'],
        missedGuidance: 'Check ev-5 (`deny tcp 10.70.1.10 10.70.0.50 eq 8200`).',
      },
      {
        fieldId: 'missing_haproxy_opt',
        canonicalAnswer: 'crl-file',
        acceptedPatterns: ['crl-file'],
        missedGuidance: 'Review ev-1 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'remediation_controls',
        canonicalAnswer: ['permit_crl_sync', 'short_lived_certs'],
        missedGuidance: 'Enable `crl-file` + CRL/OCSP sync across the firewall, explicitly block the compromised runner, and move to short-lived certs.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        revoked_serial: '04A91C8822',
        blocking_acl_port: 'tcp/8200',
        missing_haproxy_opt: 'crl-file',
        remediation_controls: ['permit_crl_sync', 'short_lived_certs'],
      },
      incidentSummary:
        'Compromised client certificate `04A91C8822` (`ci-runner-04.svc.corp.local`) remained accepted by `gw-internal-01` after revocation because HAProxy omitted `crl-file` checking and `fw-core-01` blocked CRL/OCSP pulls on `tcp/8200`.',
      rootCause:
        'Revocation checking (`crl-file` / OCSP) was never enabled on the terminating proxy, and firewall ACL `MGMT-ISOLATION` blocked access to the Vault PKI CRL endpoint.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'crl-file directive omitted', supportsConclusion: 'HAProxy accepts any unexpired cert signed by internal-ca.pem.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'Serial Number: 04A91C8822 / Key Compromise', supportsConclusion: 'Proves the cert was already revoked at 07:45Z.' },
        { artifactId: 'ev-5', artifactLabel: 'EV-5', finding: 'deny tcp 10.70.1.10 10.70.0.50 eq 8200', supportsConclusion: 'Explains why automated CRL/OCSP refresh fails.' },
      ],
      stepByStepWalkthrough: [
        'Compare revocation timestamp (07:45Z in ev-2) with successful login (15:05Z in ev-4) for serial `04A91C8822`.',
        'Inspect HAProxy `bind` line (ev-1) and firewall ACL (ev-5) to pinpoint why revocation isn’t enforced.',
      ],
      containmentSteps: [
        'Fetch the latest CRL onto `gw-internal-01`, add `crl-file /etc/haproxy/pki/crl.pem` to `bind`, and reload HAProxy.',
      ],
      remediationSteps: [
        'Allow `10.70.1.10 -> 10.70.0.50 tcp/8200` for scheduled CRL/OCSP syncing and transition CI workloads to short-lived SPIFFE/Vault certs.',
      ],
      verificationSteps: [
        'Replay connection using `ci-runner-04` cert and confirm TLS alert `certificate_revoked`.',
      ],
      keyTakeaways: [
        'Revoking a cert in a CA only takes effect when verifiers actually fetch and enforce CRLs or OCSP.',
        'Short-lived certificates limit the blast radius when CRL propagation lags.',
      ],
      mitreTechniques: ['T1552.004 - Unsecured Credentials: Private Keys', 'T1078 - Valid Accounts'],
      references: [
        { title: 'RFC 5280 Section 6.3 - CRL Processing', identifier: 'RFC 5280' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        revoked_serial: '04:a9:1c:88:22',
        blocking_acl_port: 'tcp/8200',
        missing_haproxy_opt: 'crl-file',
        remediation_controls: ['permit_crl_sync', 'short_lived_certs'],
      },
    ],
  },
  {
    challengeId: 'pki-08',
    incidentId: 'INC-ACA-PKI-08',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 8,
    title: 'Split-Horizon BIND View Ordering Leaking Internal Topology Externally',
    difficulty: 'Hard',
    severity: 'High',
    environment: 'Dual-View Authoritative BIND9 Server',
    estimatedMinutes: 20,
    tags: ['dns', 'split-horizon', 'bind-views', 'information-disclosure'],
    learningObjectives: [
      'Understand first-match view evaluation order in BIND9 split-horizon DNS',
      'Detect external clients hitting the `internal` view and querying internal SRV/A records',
      'Order specific internal ACL views before catch-all external views and separate zone files',
    ],
    briefing:
      'External OSINT monitoring alerted that public queries from an external/untrusted host to authoritative DNS `ns-auth-01` (`198.51.100.53`) are resolving internal Active Directory `_ldap._tcp.dc._msdcs.corp.example` SRV records and private `10.80.x.x` management IPs.',
    objective:
      'Analyze `named.conf`, view ACLs, and DNS query logs to find why external resolvers matched the internal view and correct the configuration.',
    evidence: [
      {
        id: 'ev-1',
        label: 'ns-auth-01 BIND9 ACL & View Configuration',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'ns-auth-01',
        content: [
          'acl "corp-nets" { 10.80.0.0/16; 127.0.0.1; };',
          '',
          'view "external" {',
          '    match-clients { any; };',
          '    recursion no;',
          '    zone "corp.example" { type master; file "/etc/bind/db.corp.example.ext"; };',
          '};',
          '',
          'view "internal" {',
          '    match-clients { "corp-nets"; };',
          '    recursion no;',
          '    zone "corp.example" { type master; file "/etc/bind/db.corp.example.int"; };',
          '};',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'Recent Ops Diff Check on /etc/bind/db.corp.example.ext',
        category: 'File Audit',
        formatHint: 'text',
        sourceDevice: 'ns-auth-01',
        content: [
          '# File /etc/bind/db.corp.example.ext (modified 2 hours ago by deploy script):',
          '$ORIGIN corp.example.',
          'www         IN A 198.51.100.10',
          '$INCLUDE "/etc/bind/zones/ad-srv-records.inc"',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: '/etc/bind/zones/ad-srv-records.inc',
        category: 'DNS Zone Fragment',
        formatHint: 'text',
        sourceDevice: 'ns-auth-01',
        content: [
          'dc01.corp.example.                 IN A   10.80.10.11',
          'vault-mgmt.corp.example.           IN A   10.80.99.25',
          '_ldap._tcp.dc._msdcs.corp.example. IN SRV 0 100 389 dc01.corp.example.',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'BIND9 Query Logs (View Matching)',
        category: 'DNS Logs',
        formatHint: 'text',
        sourceDevice: 'ns-auth-01',
        content: [
          '16:22:01Z client 192.0.2.88#55401: view external: query: _ldap._tcp.dc._msdcs.corp.example IN SRV -E (NOERROR)',
          '16:22:02Z client 192.0.2.88#55402: view external: query: vault-mgmt.corp.example IN A -E (10.80.99.25)',
          '16:22:10Z client 10.80.15.20#41200: view external: query: www.corp.example IN A +E (matched view external instead of internal!)',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'Internal Client Symptom Ticket',
        category: 'Ticket Summary',
        formatHint: 'text',
        sourceDevice: 'servicedesk',
        content: [
          'Internal users in 10.80.15.0/24 report internal-only hostnames missing because BIND is placing them into `view external`.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Split-horizon authoritative BIND server serving internal 10.80.0.0/16 and external resolvers.',
      nodes: [
        { id: 'ext-recon', label: 'External Querier', type: 'endpoint', role: 'client', zone: 'external', ipOrCidr: '192.0.2.88' },
        { id: 'int-ws', label: 'Internal Host', type: 'endpoint', role: 'workstation', zone: 'internal', ipOrCidr: '10.80.15.20' },
        { id: 'ns', label: 'ns-auth-01 (BIND9)', type: 'server', role: 'dns', zone: 'dmz', ipOrCidr: '198.51.100.53' },
      ],
      links: [
        { from: 'ext-recon', to: 'ns', label: 'Queries view external' },
        { from: 'int-ws', to: 'ns', label: 'Also hitting view external' },
      ],
    },
    hints: [
      'Two separate bugs happened together! First, inspect the query log in ev-4: BOTH external and internal clients matched `view "external"` because `view "external" { match-clients { any; }; }` was placed ABOVE `view "internal"` (BIND evaluates views top-down).',
      'Second, in ev-2, a deploy script accidentally `$INCLUDE`d `ad-srv-records.inc` directly inside `db.corp.example.ext`, leaking `dc01` (`10.80.10.11`) and `vault-mgmt` (`10.80.99.25`) to external queries.',
      'Move `view "internal"` BEFORE `view "external"`, and remove the `$INCLUDE` of internal records from `db.corp.example.ext`.',
    ],
    investigationFields: [
      {
        id: 'external_querier',
        label: 'External IP Pulling Internal AD & Vault DNS Records',
        prompt: 'Enter the external IPv4 address querying `_ldap._tcp` and `vault-mgmt`.',
        type: 'ip_cidr',
        weight: 20,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'view_order_bug',
        label: 'Reason Internal Clients (10.80.15.20) Matched `view external`',
        prompt: 'Why did BIND place internal hosts into `view "external"`?',
        type: 'single_select',
        weight: 30,
        required: true,
        options: [
          { id: 'external_any_first', label: '`view "external"` (`match-clients { any; }`) appears before `view "internal"`, shadowing it via first-match evaluation' },
          { id: 'recursion_no_blocks_internal', label: '`recursion no;` forces internal hosts into the external view' },
          { id: 'acl_corp_nets_invalid', label: 'CIDR `10.80.0.0/16` is invalid in BIND ACL syntax' },
        ],
      },
      {
        id: 'leaked_include_file',
        label: 'Included Zone Fragment Leaking Internal Records Into External File',
        prompt: 'Enter the filename accidentally `$INCLUDE`d inside `/etc/bind/db.corp.example.ext`.',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'e.g., resource.example.invalid',
      },
      {
        id: 'split_horizon_fixes',
        label: 'Required Split-Horizon DNS Remediation Actions',
        prompt: 'Select all fixes needed to isolate internal vs external DNS.',
        type: 'multi_select',
        weight: 30,
        required: true,
        options: [
          { id: 'reorder_views', label: 'Place `view "internal" { match-clients { "corp-nets"; }; }` BEFORE `view "external"`' },
          { id: 'remove_ext_include', label: 'Remove the internal zone `$INCLUDE` from `db.corp.example.ext` and audit all public zone records' },
          { id: 'separate_internal_server', label: 'Ideally separate internal-only `.internal` / AD zones onto dedicated internal resolvers unreachable from DMZ' },
          { id: 'set_match_any_internal', label: 'Change `view "internal"` to `match-clients { any; };` as well' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'external_querier',
        canonicalAnswer: '192.0.2.88',
        acceptedAlternatives: ['192.0.2.88/32'],
        missedGuidance: 'Check the query log client IP in ev-4.',
      },
      {
        fieldId: 'view_order_bug',
        canonicalAnswer: 'external_any_first',
        missedGuidance: 'BIND matches `view` blocks sequentially top-to-bottom; `match-clients { any; }` first swallows every client.',
      },
      {
        fieldId: 'leaked_include_file',
        canonicalAnswer: 'ad-srv-records.inc',
        acceptedAlternatives: ['/etc/bind/zones/ad-srv-records.inc'],
        missedGuidance: 'Check the `$INCLUDE` directive inside `db.corp.example.ext` (ev-2).',
      },
      {
        fieldId: 'split_horizon_fixes',
        canonicalAnswer: ['reorder_views', 'remove_ext_include', 'separate_internal_server'],
        missedGuidance: 'Reorder the views (`internal` before `external`), remove the internal `$INCLUDE` from the `.ext` zone, and isolate internal AD zones on internal servers.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        external_querier: '192.0.2.88',
        view_order_bug: 'external_any_first',
        leaked_include_file: 'ad-srv-records.inc',
        split_horizon_fixes: ['reorder_views', 'remove_ext_include', 'separate_internal_server'],
      },
      incidentSummary:
        'A two-part misconfiguration broke split-horizon isolation: (1) `view "external"` (`match-clients { any; }`) preceded `view "internal"`, matching every client including `10.80.15.20`; and (2) `db.corp.example.ext` accidentally `$INCLUDE`d `ad-srv-records.inc`, exposing `10.80.x.x` AD/Vault hosts to `192.0.2.88`.',
      rootCause:
        'Top-down view shadowing by `match-clients { any; }` paired with sharing an internal `$INCLUDE` zone fragment inside the external zone file.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'view "external" { match-clients { any; }; } before view "internal"', supportsConclusion: 'First-match shadows `internal` view completely.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: '$INCLUDE "/etc/bind/zones/ad-srv-records.inc" inside db.corp.example.ext', supportsConclusion: 'Exposes private 10.80.x.x records in the external view.' },
        { artifactId: 'ev-4', artifactLabel: 'EV-4', finding: 'client 192.0.2.88 ... vault-mgmt.corp.example ... 10.80.99.25', supportsConclusion: 'Confirms live RFC1918 disclosure externally.' },
      ],
      stepByStepWalkthrough: [
        'Inspect ev-4 showing both internal and external clients matching `view external`.',
        'Verify `named.conf` puts `any;` before `corp-nets`, and inspect `.ext` zone file finding `$INCLUDE ad-srv-records.inc`.',
      ],
      containmentSteps: [
        'Remove `$INCLUDE ad-srv-records.inc` from `db.corp.example.ext`, bump the SOA serial, and reorder `view "internal"` above `view "external"`.',
      ],
      remediationSteps: [
        'Separate internal-only corporate/AD zones onto non-internet-facing internal DNS servers and enforce CI checks banning RFC 1918 IPs in external zone files.',
      ],
      verificationSteps: [
        'Verify `dig @198.51.100.53 vault-mgmt.corp.example` from external returns `NXDOMAIN` while internal clients hit `view internal`.',
      ],
      keyTakeaways: [
        'BIND `view` blocks are evaluated top-to-bottom; catch-all `any;` views must always come last.',
        'Never co-mingle internal AD/management zone fragments inside public-facing zone files.',
      ],
      mitreTechniques: ['T1590.002 - Gather Victim Network Information: DNS'],
      references: [
        { title: 'ISC BIND 9 Administrator Reference Manual - Views', identifier: 'BIND9 ARM' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        external_querier: '192.0.2.88',
        view_order_bug: 'external_any_first',
        leaked_include_file: '/etc/bind/zones/ad-srv-records.inc',
        split_horizon_fixes: ['reorder_views', 'remove_ext_include', 'separate_internal_server'],
      },
    ],
  },
  {
    challengeId: 'pki-09',
    incidentId: 'INC-ACA-PKI-09',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 9,
    title: 'Dangling DNS CNAME & Missing CAA Permitting Rogue ACME Certificate Issuance',
    difficulty: 'Hard',
    severity: 'Critical',
    environment: 'Public DNS & Certificate Transparency Monitoring',
    estimatedMinutes: 20,
    tags: ['subdomain-takeover', 'cname', 'acme', 'caa', 'certificate-transparency'],
    learningObjectives: [
      'Correlate Certificate Transparency (CT) logs with dangling CNAME records to detect subdomain takeovers',
      'Explain how ACME HTTP-01 domain validation allows an attacker controlling a reclaimed cloud endpoint to mint trusted certs',
      'Enforce DNS `CAA` (`issue` / `accounturi`) records and decommission stale DNS CNAMEs',
    ],
    briefing:
      'Certificate Transparency monitoring alerted on an unauthorized publicly trusted TLS certificate issued for `promo.corp.example` (`203.0.113.155`). Our marketing team retired that campaign host months ago, yet an external party now serves valid HTTPS on `promo.corp.example`.',
    objective:
      'Analyze the CT log alert, DNS zone records, and ACME validation trace to uncover how the certificate was obtained and remediate both DNS and PKI controls.',
    evidence: [
      {
        id: 'ev-1',
        label: 'Certificate Transparency (CT) Log Alert',
        category: 'PKI Telemetry',
        formatHint: 'json',
        sourceDevice: 'ct-monitor',
        content: JSON.stringify(
          {
            ct_log: 'oak.ct.letsencrypt.org',
            issued_at: '2026-12-10T04:12:09Z',
            issuer: 'CN = R10, O = Let\'s Encrypt',
            san_dns: ['promo.corp.example'],
            validation_method: 'http-01',
            validation_url: 'http://promo.corp.example/.well-known/acme-challenge/8f92x...',
            resolved_ip: '203.0.113.155',
          },
          null,
          2
        ),
      },
      {
        id: 'ev-2',
        label: 'Public DNS Zone Extract (corp.example)',
        category: 'DNS Configuration',
        formatHint: 'text',
        sourceDevice: 'dns-pub-01',
        content: [
          'corp.example.          IN TXT "v=spf1 -all"',
          ';; query: dig +noall +answer CAA corp.example -> (0 records returned)',
          'www.corp.example.      IN A   198.51.100.10',
          'promo.corp.example.    IN CNAME campaign-2025.cloud-app-host.example.',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'External DNS & HTTP Probe of campaign-2025.cloud-app-host.example',
        category: 'Threat Intel',
        formatHint: 'text',
        sourceDevice: 'sec-probe',
        content: [
          'dig campaign-2025.cloud-app-host.example -> 203.0.113.155',
          'Cloud Provisioning Audit: Corp deleted tenant `campaign-2025` on 2026-08-01, freeing the namespace for public registration.',
          'External account registered `campaign-2025.cloud-app-host.example` on 2026-12-10T04:05:00Z.',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Approved Corporate CA Policy Document',
        category: 'Policy',
        formatHint: 'text',
        sourceDevice: 'sec-policy',
        content: [
          'Only `digicert.com` (via internal Enterprise RA) is authorized to issue TLS certs for `corp.example` domains.',
          'Let\'s Encrypt is prohibited across all `corp.example` subdomains.',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'HTTP Probe of promo.corp.example',
        category: 'Network Telemetry',
        formatHint: 'text',
        sourceDevice: 'sec-probe',
        content: [
          'GET https://promo.corp.example/ -> HTTP 200 OK (TLS Subject CN=promo.corp.example, Issuer=Let\'s Encrypt R10)',
          'Content serving credential phishing form mimicking Corp SSO.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Corporate DNS zone, third-party cloud hosting platform, and ACME CA certificate issuance path.',
      nodes: [
        { id: 'dns', label: 'Public DNS (corp.example)', type: 'server', role: 'dns', zone: 'external', ipOrCidr: '198.51.100.53' },
        { id: 'cloud', label: 'Reclaimed Cloud Endpoint', type: 'cloud', role: 'external', zone: 'external', ipOrCidr: '203.0.113.155' },
        { id: 'acme', label: 'Let\'s Encrypt CA', type: 'server', role: 'service', zone: 'external', ipOrCidr: '192.0.2.50' },
      ],
      links: [
        { from: 'dns', to: 'cloud', label: 'CNAME campaign-2025.cloud-app-host.example' },
        { from: 'acme', to: 'cloud', label: 'HTTP-01 /.well-known/acme-challenge' },
      ],
    },
    hints: [
      'When the retired marketing app was deleted in August 2026 without deleting the `promo.corp.example` CNAME record, anyone could re-register that dangling cloud endpoint.',
      'Controlling that HTTP endpoint satisfies ACME `http-01` validation, letting Let’s Encrypt issue a real trusted cert because `corp.example` had NO `CAA` record restricting issuance to `digicert.com`.',
      'Delete the dangling CNAME, request revocation of the rogue Let’s Encrypt cert, and publish `corp.example. IN CAA 0 issue "digicert.com"`.',
    ],
    investigationFields: [
      {
        id: 'dangling_cname_target',
        label: 'Dangling CNAME Target Claimed Externally',
        prompt: 'Enter the external hostname that `promo.corp.example` pointed to.',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'e.g., resource.example.invalid',
      },
      {
        id: 'acme_method',
        label: 'ACME Challenge Type Used to Obtain the Rogue Certificate',
        prompt: 'Which ACME validation challenge allowed issuance once HTTP control was gained?',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'caa_fix_record',
        label: 'DNS CAA Record Restricting Issuance to DigiCert Only',
        prompt: 'Provide the DNS `CAA` record syntax for `corp.example` permitting only `digicert.com`.',
        type: 'config_command',
        weight: 30,
        required: true,
        placeholder: 'Enter exact directive, key: value pair, or configuration line',
      },
      {
        id: 'full_remediation',
        label: 'Required Takeover Cleanup & Prevention Steps',
        prompt: 'Select all required actions.',
        type: 'multi_select',
        weight: 25,
        required: true,
        options: [
          { id: 'delete_cname', label: 'Delete the stale `promo.corp.example` CNAME record immediately before decommissioning cloud endpoints in the future' },
          { id: 'publish_caa', label: 'Publish DNS `CAA 0 issue "digicert.com"` (and `iodef`) on `corp.example`' },
          { id: 'revoke_ct_cert', label: 'Request revocation of the unauthorized `promo.corp.example` certificate from Let’s Encrypt' },
          { id: 'add_cname_caa', label: 'Add a `CAA` record pointing to `letsencrypt.org` to monitor it' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'dangling_cname_target',
        canonicalAnswer: 'campaign-2025.cloud-app-host.example',
        acceptedAlternatives: ['campaign-2025.cloud-app-host.example.'],
        missedGuidance: 'Check the `CNAME` record for `promo.corp.example` in ev-2.',
      },
      {
        fieldId: 'acme_method',
        canonicalAnswer: 'http-01',
        acceptedAlternatives: ['acme http-01', 'HTTP-01'],
        missedGuidance: 'Check `validation_method` in the CT log alert (ev-1).',
      },
      {
        fieldId: 'caa_fix_record',
        canonicalAnswer: 'corp.example. IN CAA 0 issue "digicert.com"',
        acceptedPatterns: ['CAA\\s+0\\s+issue\\s+"?digicert\\.com"?'],
        missedGuidance: 'Publish `CAA 0 issue "digicert.com"` on `corp.example`.',
      },
      {
        fieldId: 'full_remediation',
        canonicalAnswer: ['delete_cname', 'publish_caa', 'revoke_ct_cert'],
        missedGuidance: 'All three actions are required: delete the dangling CNAME, publish CAA restricting to DigiCert, and revoke the unauthorized cert.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        dangling_cname_target: 'campaign-2025.cloud-app-host.example',
        acme_method: 'http-01',
        caa_fix_record: 'corp.example. IN CAA 0 issue "digicert.com"',
        full_remediation: ['delete_cname', 'publish_caa', 'revoke_ct_cert'],
      },
      incidentSummary:
        'A stale DNS CNAME (`promo.corp.example -> campaign-2025.cloud-app-host.example`) remained active after cloud teardown, letting an external party claim the namespace, pass ACME `http-01`, and obtain a trusted Let’s Encrypt certificate because no `CAA` record restricted CAs.',
      rootCause:
        'Decommissioning cloud infrastructure before removing DNS CNAME records, combined with missing DNS `CAA` (`Certification Authority Authorization`) policy.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: 'validation_method: http-01 / issuer: Let\'s Encrypt', supportsConclusion: 'Shows how web control enabled automated CA issuance.' },
        { artifactId: 'ev-2', artifactLabel: 'EV-2', finding: 'promo.corp.example. IN CNAME campaign-2025... / Zero CAA records', supportsConclusion: 'Identifies both dangling DNS pointer and absent CAA guard.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'Corp deleted tenant campaign-2025 on 2026-08-01', supportsConclusion: 'Confirms dangling subdomain takeover lifecycle.' },
      ],
      stepByStepWalkthrough: [
        'Inspect CT alert (ev-1) for `promo.corp.example` issued via `http-01` from `203.0.113.155`.',
        'Trace `promo.corp.example` CNAME in ev-2 and confirm in ev-3 that the cloud target was deleted earlier and re-claimed.',
      ],
      containmentSteps: [
        'Delete `promo.corp.example` CNAME from `corp.example` zone and submit a revocation request to Let’s Encrypt.',
      ],
      remediationSteps: [
        'Publish `corp.example. IN CAA 0 issue "digicert.com"` (and `issuewild`), and enforce DNS teardown before deleting cloud targets.',
      ],
      verificationSteps: [
        'Confirm `dig corp.example CAA` returns `0 issue "digicert.com"` and `promo.corp.example` returns `NXDOMAIN`.',
      ],
      keyTakeaways: [
        'Always remove DNS records BEFORE deleting the backing cloud resource.',
        'DNS `CAA` records (RFC 8659) prevent unauthorized public CAs from issuing certificates for your domain.',
      ],
      mitreTechniques: ['T1584.001 - Compromise Infrastructure: Domains', 'T1588.004 - Obtain Capabilities: Digital Certificates'],
      references: [
        { title: 'RFC 8659 - DNS Certification Authority Authorization (CAA)', identifier: 'RFC 8659' },
        { title: 'RFC 8555 - ACME Protocol', identifier: 'RFC 8555' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        dangling_cname_target: 'campaign-2025.cloud-app-host.example.',
        acme_method: 'HTTP-01',
        caa_fix_record: 'CAA 0 issue "digicert.com"',
        full_remediation: ['delete_cname', 'publish_caa', 'revoke_ct_cert'],
      },
    ],
  },
  {
    challengeId: 'pki-10',
    incidentId: 'INC-ACA-PKI-10',
    topicSlug: 'dns-tls-pki',
    orderInTopic: 10,
    title: 'Multi-Stage DNS Rebinding, Unconstrained Partner Sub-CA, and TLS Hostname Bypass',
    difficulty: 'Expert',
    severity: 'Critical',
    environment: 'Enterprise Hybrid PKI, Internal Resolver & Service Mesh',
    estimatedMinutes: 30,
    tags: ['dns-rebinding', 'name-constraints', 'sub-ca', 'tls-verification', 'pki'],
    learningObjectives: [
      'Correlate DNS rebinding attacks against private RFC 1918 control planes with resolver rebind-protection gaps',
      'Identify X.509 subordinate CA risks when `nameConstraints` is omitted from partner/dev sub-CA certs',
      'Spot TLS client/mesh validation bugs that verify signature chain but skip SAN hostname matching',
    ],
    briefing:
      'A multi-stage intrusion hit our internal Identity Broker (`auth-api.corp.internal`, port `8443`). First, developer browser/CI workloads hit an external script whose domain flipped from `198.51.100.120` to a remote host within seconds (`TTL 0`). Simultaneously, a partner-issued sub-CA certificate minted a spoofed `auth-api.corp.internal` cert accepted by a backend Envoy client. Reconstruct all three control failures across the six artifacts.',
    objective:
      'Identify the DNS rebinding protection missing on the resolver, the missing X.509 constraint on the partner subordinate CA, the Envoy TLS verification omission, and the full remediation.',
    evidence: [
      {
        id: 'ev-1',
        label: 'dns-corp-01 Unbound Resolver Config',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'dns-corp-01',
        content: [
          'server:',
          '    interface: 10.100.0.53',
          '    # private-address: 10.0.0.0/8 is commented out!',
          '    # private-address: 172.16.0.0/12 is commented out!',
          '    # private-address: 192.168.0.0/16 is commented out!',
          '    cache-min-ttl: 0',
        ].join('\n'),
      },
      {
        id: 'ev-2',
        label: 'DNS Query Sequence for ext-widget.example',
        category: 'DNS Logs',
        formatHint: 'text',
        sourceDevice: 'dns-corp-01',
        content: [
          '19:10:01Z reply ext-widget.example. 0 IN A 198.51.100.120',
          '19:10:04Z reply ext-widget.example. 0 IN A 10.100.1.5  (External domain returned RFC1918 IP!)',
        ].join('\n'),
      },
      {
        id: 'ev-3',
        label: 'Partner Subordinate CA Certificate Profile (Vendor-Dev-SubCA)',
        category: 'PKI Artifact',
        formatHint: 'text',
        sourceDevice: 'pki-root-01',
        content: [
          'Subject: CN = Vendor-Dev-SubCA, O = ThirdParty Vendor',
          'Issuer: CN = Corp Private Root CA',
          'X509v3 Basic Constraints: critical, CA:TRUE, pathlen:0',
          'X509v3 Key Usage: critical, Certificate Sign, CRL Sign',
          '# X509v3 Name Constraints: NONE (Permits signing for ANY DNS namespace including *.corp.internal!)',
        ].join('\n'),
      },
      {
        id: 'ev-4',
        label: 'Rogue Leaf Certificate Presented Against Client Mesh',
        category: 'PKI Artifact',
        formatHint: 'text',
        sourceDevice: 'envoy-mesh-01',
        content: [
          'Subject: CN = portal.vendor-dev.example',
          'Issuer: CN = Vendor-Dev-SubCA',
          'X509v3 Subject Alternative Name: DNS:portal.vendor-dev.example',
        ].join('\n'),
      },
      {
        id: 'ev-5',
        label: 'envoy-mesh-01 Upstream TLS Validation Context',
        category: 'Device Configuration',
        formatHint: 'config',
        sourceDevice: 'envoy-mesh-01',
        content: [
          'validation_context:',
          '  trusted_ca:',
          '    filename: /etc/envoy/corp-private-root.pem',
          '  # match_typed_subject_alt_names omitted — verifies CA trust chain ONLY, skips SAN hostname check!',
        ].join('\n'),
      },
      {
        id: 'ev-6',
        label: 'SIEM Incident Correlation Summary',
        category: 'SIEM Logs',
        formatHint: 'json',
        sourceDevice: 'siem-core',
        content: JSON.stringify(
          {
            incident: 'INC-ACA-PKI-10',
            target_service: 'auth-api.corp.internal (10.100.1.5:8443)',
            dns_rebinding_domain: 'ext-widget.example',
            subca_issuer: 'Vendor-Dev-SubCA',
            findings: [
              'External domain resolved to 10.100.1.5 due to disabled private-address filtering',
              'Vendor-Dev-SubCA lacked Name Constraints limiting it to .vendor-dev.example',
              'Envoy accepted portal.vendor-dev.example cert when connecting to auth-api.corp.internal',
            ],
          },
          null,
          2
        ),
      },
    ],
    topology: {
      summary: 'Internal resolver, private root PKI, partner sub-CA, and service mesh proxy authenticating to 10.100.1.5.',
      nodes: [
        { id: 'dns', label: 'dns-corp-01', type: 'server', role: 'dns', zone: 'internal', ipOrCidr: '10.100.0.53' },
        { id: 'mesh', label: 'envoy-mesh-01', type: 'server', role: 'proxy', zone: 'internal', ipOrCidr: '10.100.2.10' },
        { id: 'auth', label: 'auth-api.corp.internal', type: 'cloud', role: 'server', zone: 'restricted', ipOrCidr: '10.100.1.5' },
        { id: 'subca', label: 'Vendor-Dev-SubCA', type: 'firewall', role: 'service', zone: 'external', ipOrCidr: '198.51.100.120' },
      ],
      links: [
        { from: 'mesh', to: 'dns', label: 'Lookup ext-widget.example -> 10.100.1.5' },
        { from: 'mesh', to: 'auth', label: 'TLS :8443 (No SAN Check)' },
        { from: 'subca', to: 'auth', label: 'Signed under Corp Private Root' },
      ],
    },
    hints: [
      'Failure 1 (DNS Rebinding): In `dns-corp-01` (ev-1), RFC 1918 rebinding protection directives are commented out, letting external `ext-widget.example` resolve to an internal RFC 1918 address.',
      'Failure 2 (PKI Sub-CA): `Vendor-Dev-SubCA` (ev-3) lacks `X509v3 Name Constraints` (`permitted;DNS:.vendor-dev.example`) under `Corp Private Root CA`.',
      'Failure 3 (TLS Hostname Verification): `envoy-mesh-01` (ev-5) checks `trusted_ca` without `match_typed_subject_alt_names`, accepting `portal.vendor-dev.example` for `auth-api.corp.internal`.',
    ],
    investigationFields: [
      {
        id: 'rebinding_target_ip',
        label: 'Internal RFC 1918 Target Returned via DNS Rebinding',
        prompt: 'Enter the internal IPv4 address returned by `ext-widget.example` at 19:10:04Z.',
        type: 'ip_cidr',
        weight: 20,
        required: true,
        placeholder: 'e.g., 198.18.240.10',
      },
      {
        id: 'unbound_rebind_directive',
        label: 'Unbound Directive Needed to Block External Domains Resolving RFC 1918 IPs',
        prompt: 'Which Unbound directive in ev-1 was commented out, enabling DNS rebinding?',
        type: 'short_text',
        weight: 20,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'missing_x509_ext',
        label: 'Missing X.509 Extension on Vendor-Dev-SubCA',
        prompt: 'Which X.509 v3 certificate extension restricts a subordinate CA to specific DNS namespaces?',
        type: 'short_text',
        weight: 25,
        required: true,
        placeholder: 'Enter exact identifier or technical value from the artifacts',
      },
      {
        id: 'layered_controls',
        label: 'Complete DNS, PKI, and TLS Mesh Remediation',
        prompt: 'Select all four required controls across resolver, PKI, and Envoy.',
        type: 'multi_select',
        weight: 35,
        required: true,
        options: [
          { id: 'enable_private_addr', label: 'Uncomment RFC 1918/link-local rebinding protection blocks (`10.0.0.0/8`, etc.) in Unbound to block DNS rebinding' },
          { id: 'revoke_and_constrain_subca', label: 'Revoke unconstrained `Vendor-Dev-SubCA` and re-issue with critical X.509 Name Constraints (`permitted;DNS:.vendor-dev.example`)' },
          { id: 'enforce_san_matching', label: 'Enforce strict `match_typed_subject_alt_names` (`auth-api.corp.internal`) on Envoy upstream TLS validation' },
          { id: 'verify_host_headers', label: 'Require explicit `Host` / SNI verification on internal endpoints against browser/SSRF DNS rebinding' },
          { id: 'allow_ttl_zero_rebind', label: 'Force `cache-min-ttl: 0` on all external zones' },
        ],
      },
    ],
    gradingRules: [
      {
        fieldId: 'rebinding_target_ip',
        canonicalAnswer: '10.100.1.5',
        acceptedAlternatives: ['10.100.1.5/32'],
        missedGuidance: 'Review ev-2 and ev-6 carefully to extract the exact IP address or CIDR prefix involved.',
      },
      {
        fieldId: 'unbound_rebind_directive',
        canonicalAnswer: 'private-address',
        acceptedAlternatives: ['private-address: 10.0.0.0/8'],
        acceptedPatterns: ['private-address'],
        missedGuidance: 'Check the commented lines in `unbound.conf` (ev-1).',
      },
      {
        fieldId: 'missing_x509_ext',
        canonicalAnswer: 'Name Constraints',
        acceptedAlternatives: ['X509v3 Name Constraints', 'nameConstraints', 'name constraints'],
        missedGuidance: 'Review ev-3 to identify the exact technical indicator, setting, or value documented in the telemetry.',
      },
      {
        fieldId: 'layered_controls',
        canonicalAnswer: [
          'enable_private_addr',
          'revoke_and_constrain_subca',
          'enforce_san_matching',
          'verify_host_headers',
        ],
        missedGuidance: 'All four layers apply: resolver `private-address` rebind blocking, critical Sub-CA `Name Constraints`, Envoy SAN verification, and Host/SNI checks.',
      },
    ],
    solution: {
      canonicalAnswersByField: {
        rebinding_target_ip: '10.100.1.5',
        unbound_rebind_directive: 'private-address',
        missing_x509_ext: 'Name Constraints',
        layered_controls: [
          'enable_private_addr',
          'revoke_and_constrain_subca',
          'enforce_san_matching',
          'verify_host_headers',
        ],
      },
      incidentSummary:
        'Three chained weaknesses exposed `auth-api.corp.internal`: (1) `dns-corp-01` disabled `private-address` DNS rebinding filters, (2) `Vendor-Dev-SubCA` lacked X.509 `Name Constraints` under the private root, and (3) `envoy-mesh-01` verified CA trust without `match_typed_subject_alt_names`.',
      rootCause:
        'Disabled resolver rebind protection, unconstrained subordinate CA signing privileges, and TLS certificate validation omitting SAN hostname verification.',
      supportingEvidence: [
        { artifactId: 'ev-1', artifactLabel: 'EV-1', finding: '# private-address: 10.0.0.0/8 is commented out', supportsConclusion: 'Permits external domains to resolve internal RFC 1918 IPs.' },
        { artifactId: 'ev-3', artifactLabel: 'EV-3', finding: 'X509v3 Name Constraints: NONE', supportsConclusion: 'Allows partner Sub-CA to sign certs outside its domain.' },
        { artifactId: 'ev-5', artifactLabel: 'EV-5', finding: 'match_typed_subject_alt_names omitted', supportsConclusion: 'Skips TLS hostname verification.' },
      ],
      stepByStepWalkthrough: [
        'Inspect ev-2 and ev-1 to confirm DNS rebinding returned `10.100.1.5` past commented `private-address` rules.',
        'Inspect ev-3 to find unconstrained `Vendor-Dev-SubCA`, and ev-4/ev-5 to confirm Envoy accepted a mismatched SAN (`portal.vendor-dev.example`).',
      ],
      containmentSteps: [
        'Uncomment `private-address` blocks in Unbound, revoke `Vendor-Dev-SubCA`, and add `match_typed_subject_alt_names` in Envoy.',
      ],
      remediationSteps: [
        'Require critical X.509 `Name Constraints` (or isolated root CAs) for any third-party/dev subordinate CA and enforce full RFC 6125 SAN hostname checking across all service-mesh clients.',
      ],
      verificationSteps: [
        'Verify `ext-widget.example` private-IP replies are stripped/NXDOMAINed, and Envoy rejects any cert whose SAN does not match `auth-api.corp.internal`.',
      ],
      keyTakeaways: [
        'Validating a TLS trust chain without verifying the SAN hostname (RFC 6125) lets any certificate under any trusted CA impersonate your service.',
        'Subordinate CAs issued to partners or dev teams must be restricted with `Name Constraints` or isolated roots.',
      ],
      mitreTechniques: ['T1557 - Adversary-in-the-Middle', 'T1588.004 - Obtain Capabilities: Digital Certificates'],
      references: [
        { title: 'RFC 5280 Section 4.2.1.10 - Name Constraints', identifier: 'RFC 5280' },
        { title: 'RFC 6125 - Verification of Server Identity in TLS', identifier: 'RFC 6125' },
      ],
    },
    contentVersion: '2.0',
    verifiedAlternativeSubmissions: [
      {
        rebinding_target_ip: '10.100.1.5/32',
        unbound_rebind_directive: 'private-address: 10.0.0.0/8',
        missing_x509_ext: 'nameConstraints',
        layered_controls: [
          'enable_private_addr',
          'revoke_and_constrain_subca',
          'enforce_san_matching',
          'verify_host_headers',
        ],
      },
    ],
  },
];
