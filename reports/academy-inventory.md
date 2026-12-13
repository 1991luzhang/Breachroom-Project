# Breachroom Training Academy — Challenge Inventory & QA Validation Report

- Generated: 2026-12-13T17:57:38.710Z
- Validation Status: PASSED
- Total Challenges: 100
- Difficulty Breakdown: Easy=30, Medium=30, Hard=30, Expert=10
- Errors: 0 | Warnings: 0

## Topic Coverage

| # | Topic | Challenges | Easy | Medium | Hard | Expert |
|---:|---|---:|---:|---:|---:|---:|
| 1 | AAA, TACACS+ and RADIUS | 10 | 3 | 3 | 3 | 1 |
| 2 | Network Device Hardening | 10 | 3 | 3 | 3 | 1 |
| 3 | Firewall and ACL Security | 10 | 3 | 3 | 3 | 1 |
| 4 | VLAN, VRF and Layer 2 Security | 10 | 3 | 3 | 3 | 1 |
| 5 | Routing and BGP Security | 10 | 3 | 3 | 3 | 1 |
| 6 | DNS, TLS and PKI | 10 | 3 | 3 | 3 | 1 |
| 7 | Vulnerability and Patch Management | 10 | 3 | 3 | 3 | 1 |
| 8 | Syslog, SIEM and Incident Response | 10 | 3 | 3 | 3 | 1 |
| 9 | Cloud, IAM and Zero Trust | 10 | 3 | 3 | 3 | 1 |
| 10 | Kubernetes and Container Security | 10 | 3 | 3 | 3 | 1 |

## Challenge Catalog

| ID | Topic | # | Difficulty | Artifacts | Title |
|---|---|---|---|---:|---|
| `aaa-01` | AAA, TACACS+ and RADIUS | 1 | Easy | 2 | AAA Method-List Fallback to "none" During TACACS+ Outage |
| `aaa-02` | AAA, TACACS+ and RADIUS | 2 | Easy | 2 | Cleartext RADIUS PAP & Weak Shared Secret Exposure |
| `aaa-03` | AAA, TACACS+ and RADIUS | 3 | Easy | 3 | Shared Enable Secret Bypassed Missing Exec Authorization |
| `aaa-04` | AAA, TACACS+ and RADIUS | 4 | Medium | 4 | TACACS+ Source-Interface Drift Triggering Break-Glass Local Login |
| `aaa-05` | AAA, TACACS+ and RADIUS | 5 | Medium | 4 | Unauthorized RADIUS CoA Dynamic-Author Endpoint Spoofing |
| `aaa-06` | AAA, TACACS+ and RADIUS | 6 | Medium | 5 | TACACS+ Command Set Ordering Leak & Unmatched Global Wildcard |
| `aaa-07` | AAA, TACACS+ and RADIUS | 7 | Hard | 5 | RADIUS vs TACACS+ Device Admin Gap & Overbroad AD Group Mapping |
| `aaa-08` | AAA, TACACS+ and RADIUS | 8 | Hard | 6 | BlastRADIUS MITM: Missing Message-Authenticator on Legacy UDP RADIUS |
| `aaa-09` | AAA, TACACS+ and RADIUS | 9 | Hard | 5 | TACACS+ "if-authenticated" Fail-Open Abuse Under Control-Plane Flood |
| `aaa-10` | AAA, TACACS+ and RADIUS | 10 | Expert | 8 | Multi-Stage Enterprise AAA Compromise: RadSec Downgrade, CoA Hijack & Local Secret Leak |
| `ndh-01` | Network Device Hardening | 1 | Easy | 2 | Cleartext Telnet Enabled on Unfiltered VTY Management Lines |
| `ndh-02` | Network Device Hardening | 2 | Easy | 2 | Exposed Cisco IOS-XE HTTP Management Web UI on WAN Interface |
| `ndh-03` | Network Device Hardening | 3 | Easy | 3 | SNMPv2c Read-Write Community Permitting Remote Config Exfiltration |
| `ndh-04` | Network Device Hardening | 4 | Medium | 4 | Deprecated SSHv1 / Weak Cipher Suite & Missing VTY Crypto Policy |
| `ndh-05` | Network Device Hardening | 5 | Medium | 4 | Startup Config Backup Exposure: Type-7 Secrets, Unguarded AUX & Password Recovery |
| `ndh-06` | Network Device Hardening | 6 | Medium | 4 | CDP & LLDP Discovery Protocol Leakage on Untrusted Access Ports |
| `ndh-07` | Network Device Hardening | 7 | Hard | 5 | Missing Control-Plane Policing (CoPP) Enabling BGP & SSH CPU Starvation |
| `ndh-08` | Network Device Hardening | 8 | Hard | 5 | Unauthorized Boot Variable & EEM Persistence After Device Compromise |
| `ndh-09` | Network Device Hardening | 9 | Hard | 5 | IP Directed Broadcast & Missing uRPF Enabling Campus Smurf Reflection |
| `ndh-10` | Network Device Hardening | 10 | Expert | 8 | Multi-Plane Switch Compromise: Guestshell Tunnel, SNMPv3 Downgrade & EEM Backdoor |
| `fw-01` | Firewall and ACL Security | 1 | Easy | 2 | Shadowed ACL Entry Exposing Internal RDP |
| `fw-02` | Firewall and ACL Security | 2 | Easy | 2 | Direct External DNS Egress Bypassing Internal Resolvers |
| `fw-03` | Firewall and ACL Security | 3 | Easy | 3 | Cloud Security Group Exposing PostgreSQL to the Internet |
| `fw-04` | Firewall and ACL Security | 4 | Medium | 4 | NAT vs Input ACL Order-of-Operations SSH Bypass |
| `fw-05` | Firewall and ACL Security | 5 | Medium | 4 | Stateless "established" ACL Rule Permitting ACK Scans |
| `fw-06` | Firewall and ACL Security | 6 | Medium | 5 | DMZ-to-Internal Zone Policy Leakage Over SMB |
| `fw-07` | Firewall and ACL Security | 7 | Hard | 5 | Asymmetric Routing & State-Check Bypass Exposing Payment API |
| `fw-08` | Firewall and ACL Security | 8 | Hard | 5 | IP Fragmentation ACL Rule Bypassing SNMP Management Block |
| `fw-09` | Firewall and ACL Security | 9 | Hard | 5 | PAN-OS Application-Override Policy Bypassing Threat Inspection |
| `fw-10` | Firewall and ACL Security | 10 | Expert | 8 | Multi-Tier Perimeter Breach via Object-Group Drift & Inter-Zone Hairpin |
| `l2-01` | VLAN, VRF and Layer 2 Security | 1 | Easy | 2 | DTP Trunk Negotiation Enabling Unauthorized VLAN Hopping |
| `l2-02` | VLAN, VRF and Layer 2 Security | 2 | Easy | 2 | Native VLAN Double-Tagging Frame Injection into Finance Segment |
| `l2-03` | VLAN, VRF and Layer 2 Security | 3 | Easy | 3 | Rogue DHCP Server Hijacking Default Gateway Without DHCP Snooping |
| `l2-04` | VLAN, VRF and Layer 2 Security | 4 | Medium | 4 | ARP Poisoning Bypassing Unconfigured Dynamic ARP Inspection (DAI) |
| `l2-05` | VLAN, VRF and Layer 2 Security | 5 | Medium | 4 | Spanning-Tree Root Bridge Hijack via PortFast Access Port |
| `l2-06` | VLAN, VRF and Layer 2 Security | 6 | Medium | 5 | CAM Table Exhaustion Forcing Switch Fail-Open Unicast Flooding |
| `l2-07` | VLAN, VRF and Layer 2 Security | 7 | Hard | 5 | VRF Route-Target Cross-Import Leaking Guest Segment into Payments VRF |
| `l2-08` | VLAN, VRF and Layer 2 Security | 8 | Hard | 6 | Private VLAN Community-Mode Misassignment Allowing Lateral DMZ Pivot |
| `l2-09` | VLAN, VRF and Layer 2 Security | 9 | Hard | 6 | SVI Missing `vrf forwarding` & Global Table Route-Leak Between Tenant VRFs |
| `l2-10` | VLAN, VRF and Layer 2 Security | 10 | Expert | 8 | Multi-Layer Campus Intrusion: DTP Trunk, STP Detour, DAI Gap & VRF Route-Target Leak |
| `bgp-01` | Routing and BGP Security | 1 | Easy | 2 | Unauthenticated eBGP Peer Injecting More-Specific Internal Prefix |
| `bgp-02` | Routing and BGP Security | 2 | Easy | 2 | OSPF Plaintext Area Authentication Allowing Rogue Default Route |
| `bgp-03` | Routing and BGP Security | 3 | Easy | 2 | Unbounded BGP Prefix Flood Exhausting Route Reflector Memory |
| `bgp-04` | Routing and BGP Security | 4 | Medium | 3 | Dual-Homed Edge Turning Into Unintended Transit Autonomous System |
| `bgp-05` | Routing and BGP Security | 5 | Medium | 4 | RPKI Invalid Sub-Prefix Hijack Still Installed in BGP RIB |
| `bgp-06` | Routing and BGP Security | 6 | Medium | 4 | eBGP Session Flapping From Off-Path TCP Reset Lacking GTSM Protection |
| `bgp-07` | Routing and BGP Security | 7 | Hard | 5 | Untrusted BGP Community Tag Poisoning Elevating Local-Preference to 250 |
| `bgp-08` | Routing and BGP Security | 8 | Hard | 5 | Mutual OSPF-BGP Redistribution Loop Creating Sub-Optimal Route Feedback |
| `bgp-09` | Routing and BGP Security | 9 | Hard | 5 | Missing Strict uRPF & Asymmetric BGP Filter Enabling Spoofed Amplification |
| `bgp-10` | Routing and BGP Security | 10 | Expert | 6 | Multi-Stage BGP RTBH Community Poisoning, RPKI Bypass, and OSPF Leak |
| `pki-01` | DNS, TLS and PKI | 1 | Easy | 2 | Unrestricted DNS AXFR Zone Transfer Exposing Internal Hosts |
| `pki-02` | DNS, TLS and PKI | 2 | Easy | 2 | Deprecated TLS 1.0 and RC4/3DES Ciphers Active on Payment Ingress |
| `pki-03` | DNS, TLS and PKI | 3 | Easy | 2 | Expired Intermediate CA Chain Breaking Microservice TLS Handshakes |
| `pki-04` | DNS, TLS and PKI | 4 | Medium | 3 | Covert DNS TXT Tunneling Exfiltrating Data Past Egress Firewall |
| `pki-05` | DNS, TLS and PKI | 5 | Medium | 4 | Disabled DNSSEC Validation Allowing Forged Upstream DNS Cache Poisoning |
| `pki-06` | DNS, TLS and PKI | 6 | Medium | 4 | mTLS Admin Gateway Trusting Any Public CA Bundle Instead of Internal Device CA |
| `pki-07` | DNS, TLS and PKI | 7 | Hard | 5 | Revoked Leaked Client Certificate Still Accepted Due to Missing CRL Check |
| `pki-08` | DNS, TLS and PKI | 8 | Hard | 5 | Split-Horizon BIND View Ordering Leaking Internal Topology Externally |
| `pki-09` | DNS, TLS and PKI | 9 | Hard | 5 | Dangling DNS CNAME & Missing CAA Permitting Rogue ACME Certificate Issuance |
| `pki-10` | DNS, TLS and PKI | 10 | Expert | 6 | Multi-Stage DNS Rebinding, Unconstrained Partner Sub-CA, and TLS Hostname Bypass |
| `vpm-01` | Vulnerability and Patch Management | 1 | Easy | 2 | Risk-Based Vulnerability Triage: CVSS Score vs CISA KEV & Internet Exposure |
| `vpm-02` | Vulnerability and Patch Management | 2 | Easy | 2 | Shadow Source-Compiled Daemon Evading OS Package Patch Audits |
| `vpm-03` | Vulnerability and Patch Management | 3 | Easy | 2 | Stale Running Kernel Remaining Vulnerable Despite Installed Kernel Upgrade |
| `vpm-04` | Vulnerability and Patch Management | 4 | Medium | 3 | False-Clean Authenticated Vulnerability Scan Masking Critical Application Jar |
| `vpm-05` | Vulnerability and Patch Management | 5 | Medium | 4 | WAF Virtual Patch Bypassed via URI Path Normalization & Case Sensitivity |
| `vpm-06` | Vulnerability and Patch Management | 6 | Medium | 4 | Supply-Chain Dependency Confusion Pulls Malicious External PyPI Package |
| `vpm-07` | Vulnerability and Patch Management | 7 | Hard | 5 | Silent Patch Pipeline Drift Caused by Forgotten APT Pin-Priority Hold |
| `vpm-08` | Vulnerability and Patch Management | 8 | Hard | 5 | EOL Edge SSL-VPN Appliance Exploited After Vendor Firmware Discontinuation |
| `vpm-09` | Vulnerability and Patch Management | 9 | Hard | 5 | Mutable `:latest` Container Tag Drift Bypassing CI Image Vulnerability Gate |
| `vpm-10` | Vulnerability and Patch Management | 10 | Expert | 6 | Multi-Stage Vulnerability Governance Failure Across DMZ Server dmz-app-04 |
| `ir-01` | Syslog, SIEM and Incident Response | 1 | Easy | 2 | Unauthenticated UDP/514 Syslog Injection Spoofing Firewall Telemetry |
| `ir-02` | Syslog, SIEM and Incident Response | 2 | Easy | 2 | Multi-Timezone Log Skew Masking True Sequence of Initial Compromise |
| `ir-03` | Syslog, SIEM and Incident Response | 3 | Easy | 2 | Broken SIEM Parser Schema Causing Silent Detection Blindness After Firmware Upgrade |
| `ir-04` | Syslog, SIEM and Incident Response | 4 | Medium | 3 | Detecting Evasive Linux Shell Activity Despite HISTFILE Suppression & Tampered Rsyslog |
| `ir-05` | Syslog, SIEM and Incident Response | 5 | Medium | 4 | High-Volume Exfiltration Masked by UDP Syslog Kernel Receive Buffer Drops |
| `ir-06` | Syslog, SIEM and Incident Response | 6 | Medium | 4 | Low-and-Slow Password Spraying Evading Per-Username SIEM Thresholds |
| `ir-07` | Syslog, SIEM and Incident Response | 7 | Hard | 5 | Lateral Movement Reconstruction: Phished Workstation to Kerberoasting & SMB Pivot |
| `ir-08` | Syslog, SIEM and Incident Response | 8 | Hard | 5 | Uncovering Linux Timestomping & Systemd Persistence After Incomplete Cleanup |
| `ir-09` | Syslog, SIEM and Incident Response | 9 | Hard | 5 | Attributing Internal Source IP Behind Shared PAT NAT & Expired DHCP Leases |
| `ir-10` | Syslog, SIEM and Incident Response | 10 | Expert | 6 | Full Kill-Chain IR: Timezone Skew, Spray Evasion, Silenced Syslog & Staged Exfiltration |
| `cld-01` | Cloud, IAM and Zero Trust | 1 | Easy | 2 | Public Cloud Storage Bucket Exposure via Wildcard Principal & Disabled BPA |
| `cld-02` | Cloud, IAM and Zero Trust | 2 | Easy | 2 | SSRF Against EC2 IMDSv1 Exposing Instance Profile STS Credentials |
| `cld-03` | Cloud, IAM and Zero Trust | 3 | Easy | 2 | Cross-Account IAM Confused Deputy Exposure Lacking `sts:ExternalId` |
| `cld-04` | Cloud, IAM and Zero Trust | 4 | Medium | 3 | IAM Privilege Escalation via Wildcard `iam:PassRole` + `lambda:CreateFunction` |
| `cld-05` | Cloud, IAM and Zero Trust | 5 | Medium | 4 | Zero Trust Header Spoofing Bypassing Identity-Aware Proxy Directly Over VPC |
| `cld-06` | Cloud, IAM and Zero Trust | 6 | Medium | 4 | Excessive KMS Key Policy Root Delegation Enabling Unintended PII Decryption |
| `cld-07` | Cloud, IAM and Zero Trust | 7 | Hard | 5 | GitHub Actions OIDC Federation Trusting Wildcard `sub: repo:*` Claim |
| `cld-08` | Cloud, IAM and Zero Trust | 8 | Hard | 5 | AWS Organization SCP Scope & Principal Exclusion Gap Allowing CloudTrail Tampering |
| `cld-09` | Cloud, IAM and Zero Trust | 9 | Hard | 5 | Zero Trust Device Attestation Bypassed via Stolen Refresh Token on Unmanaged Host |
| `cld-10` | Cloud, IAM and Zero Trust | 10 | Expert | 6 | Multi-Stage Cloud Kill Chain: IMDSv1 SSRF, PassRole Escalation, KMS Leak & Trail Stop |
| `k8s-01` | Kubernetes and Container Security | 1 | Easy | 2 | Privileged Pod With Root `hostPath: /` Mount Enabling Worker Node Escape |
| `k8s-02` | Kubernetes and Container Security | 2 | Easy | 2 | Over-Privileged RBAC `ClusterRoleBinding` Granting `cluster-admin` to Web Pod |
| `k8s-03` | Kubernetes and Container Security | 3 | Easy | 2 | Exposed Kubelet API Port 10250 With Anonymous Auth & AlwaysAllow Mode |
| `k8s-04` | Kubernetes and Container Security | 4 | Medium | 3 | Missing Kubernetes `NetworkPolicy` Allowing Web Pod Lateral Pivot to Redis & IMDS |
| `k8s-05` | Kubernetes and Container Security | 5 | Medium | 4 | Automounted ServiceAccount Token & Broad Secret-List RBAC Allowing Credential Dump |
| `k8s-06` | Kubernetes and Container Security | 6 | Medium | 4 | Dangerous Linux Capabilities (`CAP_SYS_ADMIN`, `NET_RAW`) & `hostNetwork` Sniffing |
| `k8s-07` | Kubernetes and Container Security | 7 | Hard | 5 | RBAC Privilege Escalation via `pods/create` Mounting Privileged ServiceAccount & Secrets |
| `k8s-08` | Kubernetes and Container Security | 8 | Hard | 5 | Ingress-NGINX Snippet Annotation Injection Exposing Controller ServiceAccount & TLS Keys |
| `k8s-09` | Kubernetes and Container Security | 9 | Hard | 5 | Fail-Open Admission Webhook Allowing Unsigned Crypto-Miner Image Deployment |
| `k8s-10` | Kubernetes and Container Security | 10 | Expert | 6 | End-to-End Kubernetes Cluster Breakout: Ingress Pivot, RBAC Pods/Exec, HostPath & Kubelet |
