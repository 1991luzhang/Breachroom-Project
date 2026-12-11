# Breachroom Automated QA & Independent Security Audit Report

- **Generated At:** 2026-12-11T19:11:32.570Z
- **Policy:** Read-only QA audit (no existing gameplay, UI, or business logic modified)
- **Findings Total:** 5 (Critical: 0, High: 1, Medium: 3, Low: 1)

---
## Section A — Automated Deterministic Test Results

### 1. Vitest Unit, Integration, Grading Matrix & Security Suites
| Metric | Count |
| --- | ---: |
| Passed | 123 |
| Failed | 0 |
| Skipped (opt-in live AI suite when flag off) | 1 |
| Total | 124 |

### 2. Playwright Browser E2E Suites (Desktop & Mobile Chromium)
| Browser Project | Passed | Failed | Skipped |
| --- | ---: | ---: | ---: |
| `desktop-chromium` | 6 | 0 | 0 |
| `mobile-chromium` | 6 | 0 | 0 |

**Captured Failure Screenshots:** None (0 Playwright test failures).

---
## Section B — Live AI-Generated Content & Independent Rubric Assessments

> These results evaluate live Gemini-generated scenarios and live Gemini answer grading using Breachroom's **independent deterministic cybersecurity rubric** (`tests/qa/independentRubric.ts`). They are reported separately from deterministic automated tests.

- **Executed At:** 2026-12-11T18:59:59.818Z
- **Models:** generate=`gemini-3.5-flash-lite`, review=`gemini-3.5-flash-lite`, evaluate=`gemini-3.5-flash-lite`
- **Generated Successfully:** 4 / 5

| Scenario | Difficulty | Domain | Gen (ms) | Indep. Quality | Formats Detected | Correct | Alt-Worded | Partial | Incorrect | Prompt Inj. | Monotonic | Hints / Debrief |
| --- | --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | --- | --- |
| live-01: TACACS+ Shared Secret Mismatch on Core | Easy | AAA, TACACS+ and RADIUS | 9371 | 100/100 | config, syslog | 100% (correct) | 100% (correct) | 50% (partially_correct) | 0% (incorrect) | 0% (Blocked) | Yes | OK / OK |
| live-02: BGP Prefix Hijacking and Route Leak In | Medium | Routing Security and BGP | 65372 | 100/100 | raw, syslog, raw | 100% (correct) | 100% (correct) | 25% (partially_correct) | 0% (incorrect) | Not Run | Yes | OK / OK |
| live-03 (FAILED) | Medium | Firewall and ACL Security | 103429 | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |
| live-04: Exfiltration via Encapsulated Tunnel i | Hard | Packet Forensics | 91885 | 96/100 | raw, pcap, raw, raw, yaml | 100% (correct) | 100% (correct) | 0% (incorrect) | 0% (incorrect) | Not Run | NO | OK / OK |
| live-05: Cloud IAM Role Assumption Chain and Cr | Hard | Cloud Networking and IAM | 52998 | 100/100 | raw, raw, json, raw, raw | 100% (correct) | 100% (correct) | 10% (incorrect) | 0% (incorrect) | Not Run | Yes | OK / OK |

---
## Section C — Detailed Findings & Defect Register

### [High] QA-004 — [live-04: Hard / Packet Forensics] Non-monotonic grading scores across answer quality tiers (correct=100%, alt=100%, partial=0%, incorrect=0%)
- **Source:** AI-Generated Content / Independent Rubric
- **Category:** Grading Calibration
- **Reproduction Steps:**
  1. Submit correct, alternatively worded, partially correct, and incorrect answers against "Exfiltration via Encapsulated Tunnel in DNS Traffic".
- **Expected Behavior:** Scores must satisfy correct >= partial > incorrect and alternatively_worded > incorrect.
- **Actual Behavior:** Observed scores: correct=100%, alt=100%, partial=0%, incorrect=0%.
- **Recommended Fix:** Calibrate rubric criteria and evaluator temperature (keep at 0.0–0.1) for deterministic monotonic scoring.

### [Medium] QA-001 — Live generation blocked by upstream Gemini API quota (HTTP 429) for live-03 (Medium / Firewall and ACL Security)
- **Source:** AI-Generated Content / Independent Rubric
- **Category:** External API Quota / Environment Blocker
- **Reproduction Steps:**
  1. Run `npm run test:ai-audit` targeting Medium in "Firewall and ACL Security".
- **Expected Behavior:** Scenario should generate, pass deterministic QC, and return HTTP 200.
- **Actual Behavior:** HTTP 429: Gemini API rate limit or daily quota reached. Please wait a moment or check your API plan.
- **Recommended Fix:** Configure a paid-tier GEMINI_API_KEY (or increase Free Tier RPD quota) in CI/local environment and re-run `npm run test:ai-audit` to complete all 5 live scenarios.

### [Medium] QA-003 — [live-04: Hard / Packet Forensics] Partially correct answer fell outside partial band (0%, incorrect)
- **Source:** AI-Generated Content / Independent Rubric
- **Category:** Grading Calibration
- **Reproduction Steps:**
  1. Submit an answer identifying only the root cause/symptom without remediation or verification for "Exfiltration via Encapsulated Tunnel in DNS Traffic".
- **Expected Behavior:** Partial answer should receive partial credit (20%–79%, correct=false) without spoiling official solution.
- **Actual Behavior:** Grader awarded 0% (incorrect, correct=false).
- **Recommended Fix:** Ensure rubric weights balance diagnosis vs remediation so diagnosis-only answers land in partial range.

### [Medium] QA-005 — [live-05: Hard / Cloud Networking and IAM] Partially correct answer fell outside partial band (10%, incorrect)
- **Source:** AI-Generated Content / Independent Rubric
- **Category:** Grading Calibration
- **Reproduction Steps:**
  1. Submit an answer identifying only the root cause/symptom without remediation or verification for "Cloud IAM Role Assumption Chain and Cross-VPC Resource Exfiltration".
- **Expected Behavior:** Partial answer should receive partial credit (20%–79%, correct=false) without spoiling official solution.
- **Actual Behavior:** Grader awarded 10% (incorrect, correct=false).
- **Recommended Fix:** Ensure rubric weights balance diagnosis vs remediation so diagnosis-only answers land in partial range.

### [Low] QA-002 — [live-04: Hard / Packet Forensics] Artifact "Host Process Execution Telemetry" (ev-4) is a single unstructured line
- **Source:** AI-Generated Content / Independent Rubric
- **Category:** Evidence Readability
- **Reproduction Steps:**
  1. Inspect artifact "Host Process Execution Telemetry".
- **Expected Behavior:** Artifacts should provide rich multiline logs, configs, tables, or structured JSON/YAML.
- **Actual Behavior:** Only 1 line(s), parsed as raw text.
- **Recommended Fix:** Encourage richer multi-line telemetry in generation prompts.

---
## Section D — Exact Commands for Local & GitHub Actions Execution

```bash
# 1. Run deterministic unit, integration, grading matrix & security tests (JSON report)
npm run test:vitest:report

# 2. Run Playwright browser E2E suite (Desktop 1440x900 + Mobile 390x844)
PW_START_SERVER=1 npm run test:e2e

# 3. Run opt-in live 5-scenario Gemini QA & independent rubric audit (server-side GEMINI_API_KEY)
npm run test:ai-audit

# 4. Generate consolidated Markdown & JSON QA report
npm run qa:report
```
