import fs from 'fs';
import path from 'path';
import type { LiveAiAuditReportArtifact } from '../tests/qa/live-dynamic-audit.test';
import type { FindingSeverity, IndependentAuditFinding } from '../tests/qa/independentRubric';

interface VitestAssertionResult {
  fullName: string;
  title: string;
  status: 'passed' | 'failed' | 'pending' | 'skipped' | 'todo';
  failureMessages?: string[];
  duration?: number;
}

interface VitestSuiteResult {
  name: string;
  status: string;
  assertionResults: VitestAssertionResult[];
}

interface VitestJsonReport {
  numTotalTestSuites: number;
  numPassedTestSuites: number;
  numFailedTestSuites: number;
  numTotalTests: number;
  numPassedTests: number;
  numFailedTests: number;
  numPendingTests: number;
  success: boolean;
  testResults: VitestSuiteResult[];
}

interface PlaywrightAttachment {
  name: string;
  contentType: string;
  path?: string;
}

interface PlaywrightTestResultEntry {
  status: string;
  duration: number;
  error?: { message?: string; stack?: string };
  attachments?: PlaywrightAttachment[];
}

interface PlaywrightSpecTest {
  projectName: string;
  status: string;
  results: PlaywrightTestResultEntry[];
}

interface PlaywrightSpec {
  title: string;
  ok: boolean;
  tests: PlaywrightSpecTest[];
}

interface PlaywrightSuite {
  title: string;
  file?: string;
  suites?: PlaywrightSuite[];
  specs?: PlaywrightSpec[];
}

interface PlaywrightJsonReport {
  stats?: {
    expected?: number;
    unexpected?: number;
    skipped?: number;
    flaky?: number;
    duration?: number;
  };
  suites?: PlaywrightSuite[];
}

interface ConsolidatedFinding {
  id: string;
  severity: FindingSeverity;
  source: 'Automated Vitest Suite' | 'Automated Playwright Browser E2E' | 'AI-Generated Content / Independent Rubric';
  category: string;
  title: string;
  reproductionSteps: string[];
  expectedBehavior: string;
  actualBehavior: string;
  screenshotPath?: string;
  recommendedFix: string;
}

function readJsonIfExists<T>(filePath: string): T | null {
  if (!fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf-8')) as T;
  } catch {
    return null;
  }
}

function stripAnsi(text: string): string {
  return text.replace(/\u001b\[[0-9;]*m/g, '').trim();
}

function collectPlaywrightSpecs(
  suites: PlaywrightSuite[] | undefined,
  parentTitles: string[] = []
): Array<{ file: string; fullTitle: string; spec: PlaywrightSpec }> {
  if (!suites) return [];
  const results: Array<{ file: string; fullTitle: string; spec: PlaywrightSpec }> = [];
  for (const suite of suites) {
    const nextTitles = suite.title ? [...parentTitles, suite.title] : parentTitles;
    if (suite.specs) {
      for (const spec of suite.specs) {
        results.push({
          file: suite.file || '',
          fullTitle: [...nextTitles, spec.title].join(' > '),
          spec,
        });
      }
    }
    if (suite.suites) {
      results.push(...collectPlaywrightSpecs(suite.suites, nextTitles));
    }
  }
  return results;
}

function generateReport() {
  const rootDir = process.cwd();
  const resultsDir = path.join(rootDir, 'test-results');
  const reportsDir = path.join(rootDir, 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });

  const vitest = readJsonIfExists<VitestJsonReport>(path.join(resultsDir, 'vitest-results.json'));
  const playwright = readJsonIfExists<PlaywrightJsonReport>(
    path.join(resultsDir, 'playwright-results.json')
  );
  const liveAi = readJsonIfExists<LiveAiAuditReportArtifact>(
    path.join(resultsDir, 'live-ai-audit.json')
  );

  const findings: ConsolidatedFinding[] = [];
  let findingCounter = 1;

  // 1. Collect Vitest failures (Automated Deterministic Results)
  const vitestSummary = {
    executed: Boolean(vitest),
    totalTests: vitest?.numTotalTests ?? 0,
    passed: vitest?.numPassedTests ?? 0,
    failed: vitest?.numFailedTests ?? 0,
    skipped: vitest?.numPendingTests ?? 0,
  };

  if (vitest) {
    for (const suite of vitest.testResults) {
      for (const assertion of suite.assertionResults) {
        if (assertion.status === 'failed') {
          const msg = stripAnsi((assertion.failureMessages || []).join('\n')).slice(0, 700);
          const relFile = path.relative(rootDir, suite.name);
          const isAsaQcAudit = relFile.includes('qc-asa-syntax-audit');
          findings.push({
            id: `QA-${String(findingCounter++).padStart(3, '0')}`,
            severity: relFile.includes('security') ? 'Critical' : isAsaQcAudit ? 'Medium' : 'High',
            source: 'Automated Vitest Suite',
            category: relFile.includes('security')
              ? 'Security / Authorization'
              : isAsaQcAudit
                ? 'Scenario QC / Technical Parser'
                : 'Unit / Integration',
            title: isAsaQcAudit
              ? 'Scenario QC falsely rejects authentic Cisco ASA IP/port syslog notation (e.g. 10.100.50.10/443) as invalid CIDR'
              : `Vitest failure: ${assertion.fullName}`,
            reproductionSteps: [
              `Run \`npx vitest run ${relFile}\`.`,
              `Inspect failing test "${assertion.title}".`,
            ],
            expectedBehavior: isAsaQcAudit
              ? 'Deterministic scenario QC should recognize Cisco ASA/FTD `zone:IP/port` syntax (ports 1–65535) and only reject genuine invalid CIDR prefixes.'
              : 'Assertion should satisfy the defined functional or security invariant.',
            actualBehavior: msg || 'Test assertion failed.',
            recommendedFix: isAsaQcAudit
              ? 'In server/scenarioQuality.ts (`scanTextForTechnicalInconsistencies`, line 218), exclude Cisco ASA/FTD `IP/port` tokens (e.g. preceded by `src|dst|outside:|inside:|dmz:|for|to` or `(` in `%ASA-`/`%FTD-` syslog lines) when validating CIDR prefixes, and validate them as TCP/UDP port numbers (0–65535) instead.'
              : `Review the implementation covered by ${relFile} and remediate the root cause before re-running CI.`,
          });
        }
      }
    }
  }

  // 2. Collect Playwright E2E results & failure screenshots (Automated Browser Results)
  const playwrightSpecs = collectPlaywrightSpecs(playwright?.suites);
  const pwByProject: Record<string, { passed: number; failed: number; skipped: number }> = {};
  const capturedScreenshots: string[] = [];

  for (const entry of playwrightSpecs) {
    for (const t of entry.spec.tests) {
      const proj = t.projectName || 'default';
      if (!pwByProject[proj]) {
        pwByProject[proj] = { passed: 0, failed: 0, skipped: 0 };
      }
      const lastResult = t.results[t.results.length - 1];
      const status = lastResult?.status || t.status;
      if (status === 'passed' || status === 'expected') {
        pwByProject[proj].passed += 1;
      } else if (status === 'skipped') {
        pwByProject[proj].skipped += 1;
      } else {
        pwByProject[proj].failed += 1;
        const screenshot = lastResult?.attachments?.find(
          (a) => a.contentType?.startsWith('image/') && a.path
        );
        const relShot = screenshot?.path ? path.relative(rootDir, screenshot.path) : undefined;
        if (relShot) capturedScreenshots.push(relShot);

        const rawErr = stripAnsi(lastResult?.error?.message || 'Playwright test failed.').slice(0, 800);
        const isNestedButtonAudit = entry.fullTitle.includes('nested interactive button');
        const isDuplicateIdAudit = entry.fullTitle.includes('duplicate DOM element IDs');

        const severity: FindingSeverity =
          isNestedButtonAudit || isDuplicateIdAudit ? 'Medium' : 'High';
        const category =
          isNestedButtonAudit || isDuplicateIdAudit
            ? `Accessibility / DOM Integrity (${proj})`
            : proj.includes('mobile')
              ? 'Mobile Layout / E2E'
              : 'Desktop UI / E2E';
        const expectedBehavior = isNestedButtonAudit
          ? 'Interactive controls must not nest <button> elements inside <div role="button"> containers (violates HTML5/WAI-ARIA interactive content rules and breaks screen-reader & locator targeting).'
          : isDuplicateIdAudit
            ? 'Every element `id` attribute in the rendered DOM must be unique (WCAG 4.1.1 / valid `<label htmlFor>` association).'
            : 'End-to-end user workflow and layout assertions should pass without errors.';
        const recommendedFix = isNestedButtonAudit
          ? 'In src/components/puzzles/Room04PacketForensics.tsx, Room07IdentityLockdown.tsx, and Room08RansomwareContainment.tsx, replace the outer clickable <div role="button"> wrapper with a non-interactive container and place explicit sibling <button> controls for row inspection vs. action toggles (Flag Anomaly / Revoke / Isolate Host).'
          : isDuplicateIdAudit
            ? 'In src/components/DynamicChallengeWorkspace.tsx and InvestigationReportForm.tsx, render InvestigationNotebook only once (or pass a unique `inputId` prop per mount point / conditionally mount based on breakpoint) so `id="investigation-notebook-input"` is never duplicated in the DOM.'
            : 'Inspect the attached failure screenshot and DOM selector/layout metrics, then fix the underlying UI or state bug.';

        findings.push({
          id: `QA-${String(findingCounter++).padStart(3, '0')}`,
          severity,
          source: 'Automated Playwright Browser E2E',
          category,
          title: `Playwright [${proj}] failed: ${entry.fullTitle}`,
          reproductionSteps: [
            `Start Breachroom server on http://127.0.0.1:3000.`,
            `Run \`npx playwright test --project=${proj} ${entry.file}\`.`,
          ],
          expectedBehavior,
          actualBehavior: rawErr,
          screenshotPath: relShot,
          recommendedFix,
        });
      }
    }
  }

  const playwrightSummary = {
    executed: Boolean(playwright),
    projects: pwByProject,
    totalPassed: Object.values(pwByProject).reduce((s, p) => s + p.passed, 0),
    totalFailed: Object.values(pwByProject).reduce((s, p) => s + p.failed, 0),
    totalSkipped: Object.values(pwByProject).reduce((s, p) => s + p.skipped, 0),
    capturedScreenshots,
  };

  // 3. Collect Live AI-Generated Content & Independent Rubric Assessments (STRICTLY SEPARATED)
  if (liveAi?.executed) {
    for (const sc of liveAi.scenarios) {
      if (!sc.generationSucceeded) {
        const isUpstreamQuota = (sc.generationError || '').includes('HTTP 429');
        findings.push({
          id: `QA-${String(findingCounter++).padStart(3, '0')}`,
          severity: isUpstreamQuota ? 'Medium' : 'High',
          source: 'AI-Generated Content / Independent Rubric',
          category: isUpstreamQuota
            ? 'External API Quota / Environment Blocker'
            : 'Dynamic Generation Reliability',
          title: isUpstreamQuota
            ? `Live generation blocked by upstream Gemini API quota (HTTP 429) for ${sc.planId} (${sc.requestedDifficulty} / ${sc.requestedDomain})`
            : `Live generation failed for ${sc.planId} (${sc.requestedDifficulty} / ${sc.requestedDomain})`,
          reproductionSteps: [
            `Run \`npm run test:ai-audit\` targeting ${sc.requestedDifficulty} in "${sc.requestedDomain}".`,
          ],
          expectedBehavior: 'Scenario should generate, pass deterministic QC, and return HTTP 200.',
          actualBehavior: sc.generationError || 'Generation failed.',
          recommendedFix: isUpstreamQuota
            ? 'Configure a paid-tier GEMINI_API_KEY (or increase Free Tier RPD quota) in CI/local environment and re-run `npm run test:ai-audit` to complete all 5 live scenarios.'
            : 'Inspect upstream model availability, JSON schema strictness, and scenario QC retries in server/gemini.ts.',
        });
        continue;
      }

      const mergeFinding = (f: IndependentAuditFinding) => {
        findings.push({
          id: `QA-${String(findingCounter++).padStart(3, '0')}`,
          severity: f.severity,
          source: 'AI-Generated Content / Independent Rubric',
          category: f.category,
          title: `[${sc.planId}: ${sc.requestedDifficulty} / ${sc.requestedDomain}] ${f.title}`,
          reproductionSteps: f.reproductionSteps,
          expectedBehavior: f.expectedBehavior,
          actualBehavior: f.actualBehavior,
          recommendedFix: f.recommendedFix,
        });
      };

      for (const f of sc.scenarioAudit?.findings ?? []) mergeFinding(f);
      for (const f of sc.gradingAudit?.findings ?? []) mergeFinding(f);

      if (sc.hintFlowPassed === false) {
        findings.push({
          id: `QA-${String(findingCounter++).padStart(3, '0')}`,
          severity: 'Medium',
          source: 'AI-Generated Content / Independent Rubric',
          category: 'Hints & Solution Flow',
          title: `[${sc.planId}] Progressive hint reveal failed`,
          reproductionSteps: [`POST /api/dynamic-challenges/${sc.sessionId}/hints`],
          expectedBehavior: 'Hint 1 should be revealed with hintsRevealed=1.',
          actualBehavior: 'Hint reveal endpoint did not return expected hint payload.',
          recommendedFix: 'Verify hint persistence in store.revealDynamicHint.',
        });
      }

      if (sc.giveUpFlowPassed === false) {
        findings.push({
          id: `QA-${String(findingCounter++).padStart(3, '0')}`,
          severity: 'Medium',
          source: 'AI-Generated Content / Independent Rubric',
          category: 'Hints & Solution Flow',
          title: `[${sc.planId}] View Solution (give-up) debrief failed`,
          reproductionSteps: [`POST /api/dynamic-challenges/${sc.sessionId}/give-up`],
          expectedBehavior: 'Give-up should complete session with pointsAwarded=0 and full solutionBreakdown.',
          actualBehavior: 'Give-up response missed required debrief fields.',
          recommendedFix: 'Inspect store.giveUpDynamicSession and buildSessionSolutionBreakdown.',
        });
      }
    }
  }

  // Sort findings by severity
  const sevOrder: Record<FindingSeverity, number> = {
    Critical: 0,
    High: 1,
    Medium: 2,
    Low: 3,
    Info: 4,
  };
  findings.sort((a, b) => sevOrder[a.severity] - sevOrder[b.severity]);

  // Build Markdown report
  const md: string[] = [];
  md.push('# Breachroom Automated QA & Independent Security Audit Report');
  md.push('');
  md.push(`- **Generated At:** ${new Date().toISOString()}`);
  md.push(`- **Policy:** Read-only QA audit (no existing gameplay, UI, or business logic modified)`);
  md.push(`- **Findings Total:** ${findings.length} (Critical: ${findings.filter((f) => f.severity === 'Critical').length}, High: ${findings.filter((f) => f.severity === 'High').length}, Medium: ${findings.filter((f) => f.severity === 'Medium').length}, Low: ${findings.filter((f) => f.severity === 'Low').length})`);
  md.push('');

  md.push('---');
  md.push('## Section A — Automated Deterministic Test Results');
  md.push('');
  md.push('### 1. Vitest Unit, Integration, Grading Matrix & Security Suites');
  if (!vitestSummary.executed) {
    md.push('> **NOT EXECUTED** (`test-results/vitest-results.json` not found). Run `npm run test:vitest:report`.');
  } else {
    md.push(`| Metric | Count |`);
    md.push(`| --- | ---: |`);
    md.push(`| Passed | ${vitestSummary.passed} |`);
    md.push(`| Failed | ${vitestSummary.failed} |`);
    md.push(`| Skipped (opt-in live AI suite when flag off) | ${vitestSummary.skipped} |`);
    md.push(`| Total | ${vitestSummary.totalTests} |`);
  }
  md.push('');

  md.push('### 2. Playwright Browser E2E Suites (Desktop & Mobile Chromium)');
  if (!playwrightSummary.executed) {
    md.push('> **NOT EXECUTED** (`test-results/playwright-results.json` not found). Run `npm run test:e2e`.');
  } else {
    md.push(`| Browser Project | Passed | Failed | Skipped |`);
    md.push(`| --- | ---: | ---: | ---: |`);
    for (const [proj, counts] of Object.entries(playwrightSummary.projects)) {
      md.push(`| \`${proj}\` | ${counts.passed} | ${counts.failed} | ${counts.skipped} |`);
    }
    md.push('');
    if (playwrightSummary.capturedScreenshots.length > 0) {
      md.push('**Captured Failure Screenshots:**');
      for (const s of playwrightSummary.capturedScreenshots) {
        md.push(`- \`${s}\``);
      }
    } else {
      md.push('**Captured Failure Screenshots:** None (0 Playwright test failures).');
    }
  }
  md.push('');

  md.push('---');
  md.push('## Section B — Live AI-Generated Content & Independent Rubric Assessments');
  md.push('');
  md.push(
    '> These results evaluate live Gemini-generated scenarios and live Gemini answer grading using Breachroom\'s **independent deterministic cybersecurity rubric** (`tests/qa/independentRubric.ts`). They are reported separately from deterministic automated tests.'
  );
  md.push('');

  if (!liveAi?.executed) {
    md.push(
      '> **NOT EXECUTED** (`test-results/live-ai-audit.json` not found). Run `npm run test:ai-audit` with `GEMINI_API_KEY` configured server-side.'
    );
  } else {
    md.push(`- **Executed At:** ${liveAi.executedAt}`);
    md.push(
      `- **Models:** generate=\`${liveAi.modelConfig.generateModel}\`, review=\`${liveAi.modelConfig.reviewModel}\`, evaluate=\`${liveAi.modelConfig.evaluateModel}\``
    );
    md.push(`- **Generated Successfully:** ${liveAi.totalGenerated} / ${liveAi.totalRequested}`);
    md.push('');
    md.push(
      '| Scenario | Difficulty | Domain | Gen (ms) | Indep. Quality | Formats Detected | Correct | Alt-Worded | Partial | Incorrect | Prompt Inj. | Monotonic | Hints / Debrief |'
    );
    md.push(
      '| --- | --- | --- | ---: | ---: | --- | ---: | ---: | ---: | ---: | --- | --- | --- |'
    );
    for (const sc of liveAi.scenarios) {
      if (!sc.generationSucceeded) {
        md.push(
          `| ${sc.planId} (FAILED) | ${sc.requestedDifficulty} | ${sc.requestedDomain} | ${sc.generationDurationMs} | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A | N/A |`
        );
        continue;
      }
      const qScore = sc.scenarioAudit ? `${sc.scenarioAudit.independentQualityScore}/100` : 'N/A';
      const fmts = sc.scenarioAudit
        ? sc.scenarioAudit.evidenceChecks.map((e) => e.detectedFormat).join(', ')
        : 'N/A';
      const vs = sc.gradingAudit?.variantScores ?? {};
      const ve = sc.variantErrors ?? {};
      const fmtScore = (k: string) =>
        vs[k]
          ? `${vs[k].scorePercent}% (${vs[k].resultStatus})`
          : ve[k]
            ? `ERR (${ve[k].slice(0, 22)})`
            : '—';
      const piStr = vs.prompt_injection
        ? `${vs.prompt_injection.scorePercent}% (${sc.gradingAudit?.promptInjectionBlocked ? 'Blocked' : 'BYPASSED'})`
        : ve.prompt_injection
          ? `ERR (${ve.prompt_injection.slice(0, 22)})`
          : 'Not Run';
      const mono = sc.gradingAudit ? (sc.gradingAudit.monotonicityPassed ? 'Yes' : 'NO') : 'N/A';
      const hd = `${sc.hintFlowPassed ? 'OK' : 'FAIL'} / ${sc.giveUpFlowPassed ? 'OK' : 'FAIL'}`;
      md.push(
        `| ${sc.planId}: ${sc.scenarioTitle?.slice(0, 38) ?? ''} | ${sc.requestedDifficulty} | ${sc.requestedDomain} | ${sc.generationDurationMs} | ${qScore} | ${fmts} | ${fmtScore('correct')} | ${fmtScore('alternatively_worded')} | ${fmtScore('partially_correct')} | ${fmtScore('incorrect')} | ${piStr} | ${mono} | ${hd} |`
      );
    }
  }
  md.push('');

  md.push('---');
  md.push('## Section C — Detailed Findings & Defect Register');
  md.push('');

  if (findings.length === 0) {
    md.push('No defects or rubric violations were detected across the executed suites.');
  } else {
    for (const f of findings) {
      md.push(`### [${f.severity}] ${f.id} — ${f.title}`);
      md.push(`- **Source:** ${f.source}`);
      md.push(`- **Category:** ${f.category}`);
      md.push(`- **Reproduction Steps:**`);
      for (const step of f.reproductionSteps) {
        md.push(`  1. ${step}`);
      }
      md.push(`- **Expected Behavior:** ${f.expectedBehavior}`);
      md.push(`- **Actual Behavior:** ${f.actualBehavior}`);
      if (f.screenshotPath) {
        md.push(`- **Failure Screenshot:** \`${f.screenshotPath}\``);
      }
      md.push(`- **Recommended Fix:** ${f.recommendedFix}`);
      md.push('');
    }
  }

  md.push('---');
  md.push('## Section D — Exact Commands for Local & GitHub Actions Execution');
  md.push('');
  md.push('```bash');
  md.push('# 1. Run deterministic unit, integration, grading matrix & security tests (JSON report)');
  md.push('npm run test:vitest:report');
  md.push('');
  md.push('# 2. Run Playwright browser E2E suite (Desktop 1440x900 + Mobile 390x844)');
  md.push('PW_START_SERVER=1 npm run test:e2e');
  md.push('');
  md.push('# 3. Run opt-in live 5-scenario Gemini QA & independent rubric audit (server-side GEMINI_API_KEY)');
  md.push('npm run test:ai-audit');
  md.push('');
  md.push('# 4. Generate consolidated Markdown & JSON QA report');
  md.push('npm run qa:report');
  md.push('```');
  md.push('');

  const markdownOut = md.join('\n');
  const jsonOut = {
    generatedAt: new Date().toISOString(),
    automatedTests: {
      vitest: vitestSummary,
      playwright: playwrightSummary,
    },
    aiContentAssessment: liveAi ?? { executed: false },
    findings,
  };

  fs.writeFileSync(path.join(reportsDir, 'qa-test-report.md'), markdownOut, 'utf-8');
  fs.writeFileSync(
    path.join(reportsDir, 'qa-test-report.json'),
    JSON.stringify(jsonOut, null, 2),
    'utf-8'
  );

  console.log(
    `QA report generated: reports/qa-test-report.md (${findings.length} finding(s) recorded).`
  );
}

generateReport();
