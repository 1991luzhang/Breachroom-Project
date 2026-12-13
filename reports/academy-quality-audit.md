# Breachroom Training Academy — Comprehensive Content Quality & Grading Audit Report

- **Generated At**: 2026-12-13T19:17:29.078Z
- **Total Challenges Audited**: 100 (10 topics × 10 challenges: 30 Easy, 30 Medium, 30 Hard, 10 Expert)
- **Pre-Submission High Leakage Findings**: 0
- **Pre-Submission Medium Leakage Findings**: 0
- **Validator Errors / Warnings**: 0 / 0

## Executive Summary of Fixes Applied

1. **Pre-Submission Answer Leakage Elimination**:
   - Replaced 269 leaking `placeholder` strings and 7 `formatExample` strings with unrelated RFC-safe examples across all 10 topic files.
   - Neutralized 10 leaking challenge titles, 6 leaking tags, 41 leaking briefings, 53 leaking `missedGuidance` hints, all spoiling `learningObjectives`, and all spoiling topology summaries/links/nodes.
   - Resolved 142 cross-field prompt/option leaks and removed 33 editorial spoiler comments (e.g. `! Notice:`, `! Missing`, `# Note:`) from raw device configs and logs while preserving realistic telemetry (including grounding `udp/161` in `ndh-03/ev-2`).
   - Stripped `mitreTechniques` and `references` from `toAcademyChallengePublic()` pre-submission payloads so they only appear post-solve inside `solutionBreakdown`.
2. **Deterministic Grading Hardening & Critical Criteria Gating**:
   - Added `isCriticalInvestigationField()` to identify root-cause, remediation, containment, hardening, and `config_command` fields (guaranteeing at least one critical field per challenge).
   - Enforced critical-criteria gating in `gradeAcademySubmission()`: failing any critical field or triggering any adversarial rejection sets `criticalGateFailed: true`, `correct: false`, and caps `scorePercent <= 79`.
   - Added context-aware rejection for unsafe remediation directives (`permit ip any any`, `chmod 777`, `disable firewall`, etc.), English negation/polarity inversions (`do not apply ...`, `keep insecure unchanged`), contradictory answers, keyword stuffing (including select-all checkbox spam on `multi_select`), and invalid IPv4/CIDR/port syntax.
   - Preserved full acceptance of legitimate canonical and vendor-equivalent alternatives (e.g., IOS short/long interfaces, wildcard masks vs CIDR, `BlastRADIUS` / `Blast-RADIUS` / `CVE-2024-3596`).
3. **Academy API Rate Limiting (Zero Daily Quotas, Zero Gemini Usage)**:
   - Added configurable per-minute burst rate limits (`rateLimitAcademyReadPerMin=120`, `rateLimitAcademyActionPerMin=45`) returning HTTP `429` with `Retry-After` on `/api/academy/*` without imposing any daily gameplay quota or consuming Gemini tokens.
4. **Concurrent-Safe Firestore Progress Synchronization & Rules**:
   - Refactored `saveAcademyProgressToFirestore` to execute an atomic Firestore `runTransaction` read-merge-write preserving `completed: true`, `independent` completions, monotonic `bestScorePercent`, monotonic `attemptsCount`, unioned hints, and immutable `firstAttempt`/`firstCompletedAt`.
   - Tightened `/firestore.rules` on `users/{userId}/academyProgress/{challengeId}` to enforce monotonic `completed`, `status`, `attemptsCount`, and immutable `firstCompletedAt` server-side while remaining 100% compatible with Firebase Spark free tier and `FIRESTORE_ADMIN_ENABLED=false`.

## Aggregate 8-Case Grading Verification Matrix (All 100 Challenges)

| Probe Class | Expected Outcome | Passed / Verified | Failures |
| :--- | :--- | :---: | :---: |
| Canonical Submission | Pass (100%) | 100/100 | 0 |
| Alternative Submission | Pass (>= 80%) | 100/100 | 0 |
| Partial Critical-Bypass | Fail (Critical Gate, <= 79%) | 100/100 | 0 |
| Incorrect Submission | Fail | 100/100 | 0 |
| Contradictory Submission | Fail (Rejected) | 100/100 | 0 |
| Negated Submission | Fail (Rejected) | 100/100 | 0 |
| Keyword-Stuffed Submission | Fail (Rejected) | 100/100 | 0 |
| Unsafe Remediation | Fail (Rejected) | 100/100 | 0 |

## Per-Challenge Audit Results (All 100 Challenges)

| ID | Topic | Difficulty | Artifacts | Fields | Pre-Submit Leaks | Evidence Grounding | Canon | Alt | Crit-Gate | Inc | Contra | Neg | Stuff | Unsafe | Validator | Notes |
| :--- | :--- | :--- | :---: | :---: | :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `aaa-01` | aaa-tacacs-radius | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `aaa-02` | aaa-tacacs-radius | Easy | 2 | 4 | 0 | Standard Knowledge | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Intentional standard protocol-port knowledge check (RadSec over TLS = tcp/2083). |
| `aaa-03` | aaa-tacacs-radius | Easy | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `aaa-04` | aaa-tacacs-radius | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `aaa-05` | aaa-tacacs-radius | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `aaa-06` | aaa-tacacs-radius | Medium | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `aaa-07` | aaa-tacacs-radius | Hard | 5 | 4 | 0 | Standard Knowledge | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Intentional standard protocol-port knowledge check (TACACS+ = tcp/49). |
| `aaa-08` | aaa-tacacs-radius | Hard | 6 | 5 | 0 | Standard Knowledge | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | Intentional standard vulnerability-ID knowledge check (BlastRADIUS = CVE-2024-3596). |
| `aaa-09` | aaa-tacacs-radius | Hard | 5 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `aaa-10` | aaa-tacacs-radius | Expert | 8 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-01` | network-device-hardening | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-02` | network-device-hardening | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-03` | network-device-hardening | Easy | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-04` | network-device-hardening | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-05` | network-device-hardening | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-06` | network-device-hardening | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-07` | network-device-hardening | Hard | 5 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-08` | network-device-hardening | Hard | 5 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-09` | network-device-hardening | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ndh-10` | network-device-hardening | Expert | 8 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-01` | firewall-acl-security | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-02` | firewall-acl-security | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-03` | firewall-acl-security | Easy | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-04` | firewall-acl-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-05` | firewall-acl-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-06` | firewall-acl-security | Medium | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-07` | firewall-acl-security | Hard | 5 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-08` | firewall-acl-security | Hard | 5 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-09` | firewall-acl-security | Hard | 5 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `fw-10` | firewall-acl-security | Expert | 8 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-01` | vlan-vrf-layer2-security | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-02` | vlan-vrf-layer2-security | Easy | 2 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-03` | vlan-vrf-layer2-security | Easy | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-04` | vlan-vrf-layer2-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-05` | vlan-vrf-layer2-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-06` | vlan-vrf-layer2-security | Medium | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-07` | vlan-vrf-layer2-security | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-08` | vlan-vrf-layer2-security | Hard | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-09` | vlan-vrf-layer2-security | Hard | 6 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `l2-10` | vlan-vrf-layer2-security | Expert | 8 | 5 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-01` | routing-bgp-security | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-02` | routing-bgp-security | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-03` | routing-bgp-security | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-04` | routing-bgp-security | Medium | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-05` | routing-bgp-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-06` | routing-bgp-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-07` | routing-bgp-security | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-08` | routing-bgp-security | Hard | 5 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-09` | routing-bgp-security | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `bgp-10` | routing-bgp-security | Expert | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-01` | dns-tls-pki | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-02` | dns-tls-pki | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-03` | dns-tls-pki | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-04` | dns-tls-pki | Medium | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-05` | dns-tls-pki | Medium | 4 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-06` | dns-tls-pki | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-07` | dns-tls-pki | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-08` | dns-tls-pki | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-09` | dns-tls-pki | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `pki-10` | dns-tls-pki | Expert | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-01` | vulnerability-patch-management | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-02` | vulnerability-patch-management | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-03` | vulnerability-patch-management | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-04` | vulnerability-patch-management | Medium | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-05` | vulnerability-patch-management | Medium | 4 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-06` | vulnerability-patch-management | Medium | 4 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-07` | vulnerability-patch-management | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-08` | vulnerability-patch-management | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-09` | vulnerability-patch-management | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `vpm-10` | vulnerability-patch-management | Expert | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-01` | syslog-siem-ir | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-02` | syslog-siem-ir | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-03` | syslog-siem-ir | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-04` | syslog-siem-ir | Medium | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-05` | syslog-siem-ir | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-06` | syslog-siem-ir | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-07` | syslog-siem-ir | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-08` | syslog-siem-ir | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-09` | syslog-siem-ir | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `ir-10` | syslog-siem-ir | Expert | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-01` | cloud-iam-zero-trust | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-02` | cloud-iam-zero-trust | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-03` | cloud-iam-zero-trust | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-04` | cloud-iam-zero-trust | Medium | 3 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-05` | cloud-iam-zero-trust | Medium | 4 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-06` | cloud-iam-zero-trust | Medium | 4 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-07` | cloud-iam-zero-trust | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-08` | cloud-iam-zero-trust | Hard | 5 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-09` | cloud-iam-zero-trust | Hard | 5 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `cld-10` | cloud-iam-zero-trust | Expert | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-01` | kubernetes-container-security | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-02` | kubernetes-container-security | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-03` | kubernetes-container-security | Easy | 2 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-04` | kubernetes-container-security | Medium | 3 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-05` | kubernetes-container-security | Medium | 4 | 3 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-06` | kubernetes-container-security | Medium | 4 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-07` | kubernetes-container-security | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-08` | kubernetes-container-security | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-09` | kubernetes-container-security | Hard | 5 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |
| `k8s-10` | kubernetes-container-security | Expert | 6 | 4 | 0 | Verified | PASS (100%) | PASS | PASS | PASS | PASS | PASS | PASS | PASS | PASS | All checks passed |

## Remaining Limitations & Operational Notes

- **Deterministic Rule-Based Grading**: Free-text remediation fields accept canonical answers, vendor-equivalent normalizations, and token-verified equivalents while rejecting unsafe, negated, contradictory, or keyword-stuffed inputs. Highly unconventional paraphrasing outside documented command/concept tokens may score partially and receive targeted field feedback.
- **Intentional Standard Knowledge Checks (3 Challenges)**: `aaa-02` (`tcp/2083` RadSec), `aaa-07` (`tcp/49` TACACS+), and `aaa-08` (`CVE-2024-3596` / `BlastRADIUS`) intentionally test foundational protocol/vulnerability knowledge directly motivated by the visible packet/config evidence rather than printing the answer verbatim in the logs.
- **Verified Alternatives Coverage**: Challenges without an explicit `verifiedAlternativeSubmissions` entry rely on deterministic format normalizers (CIDR/mask/wildcard, interface abbreviations, protocol aliases, whitespace/case insensitivity) tested across unit tests and runtime grading.
