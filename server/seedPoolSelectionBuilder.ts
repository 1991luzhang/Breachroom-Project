import type { ChallengeDifficulty } from './entitlements';
import {
  normalizeRawDynamicSelectionTasks,
  validateDynamicSelectionTasks,
  type DynamicFieldGradingRule,
  type DynamicInvestigationField,
} from './dynamicGrader';
import type { SupportingEvidenceFinding } from './scenarioPipeline';
import type { DynamicEvidenceItem } from './store';

export interface SeedSelectionTaskBuilderInput {
  difficulty: ChallengeDifficulty;
  title: string;
  domain: string;
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  rootCause?: string;
  expectedAnswer: string;
  evaluationCriteria?: string[];
  supportingEvidence?: SupportingEvidenceFinding[];
  containmentSteps?: string[];
  remediationSteps?: string[];
  verificationSteps?: string[];
  defensiveRecommendations?: string[];
}

function cleanSentence(raw: string | undefined | null, maxLen = 185): string {
  const cleaned = String(raw ?? '')
    .replace(/\s+/g, ' ')
    .replace(/^(?:\d+[.)]\s*|[-*•]\s*)/, '')
    .replace(/\(?\b(?:correct|answer|incorrect|wrong)\b\)?/gi, '')
    .trim();
  if (!cleaned) return '';
  if (cleaned.length <= maxLen) return cleaned;
  const cut = cleaned.slice(0, maxLen);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).replace(/[.,;:]+$/, '')}.`;
}

function normalizeDedupeKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function pickUniqueStrings(candidates: readonly string[], limit: number, excludeKeys?: Set<string>): string[] {
  const seen = new Set<string>(excludeKeys ?? []);
  const out: string[] = [];
  for (const raw of candidates) {
    const cleaned = cleanSentence(raw, 175);
    if (cleaned.length < 14) continue;
    const key = normalizeDedupeKey(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
    if (out.length >= limit) break;
  }
  return out;
}

function extractPrimaryArtifactLabels(evidence: readonly DynamicEvidenceItem[]): string[] {
  const labels = evidence
    .map((ev) => ev.label?.trim())
    .filter((label): label is string => Boolean(label && label.length > 0));
  return labels.length > 0 ? labels : ['Primary Security Artifact', 'Secondary Telemetry Log'];
}

function extractFirstTechnicalLine(ev: DynamicEvidenceItem | undefined): string {
  if (!ev?.content) return '';
  const lines = ev.content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length >= 16 && !line.startsWith('#') && !line.startsWith('---'));
  return cleanSentence(lines[0] ?? ev.content.slice(0, 140), 130);
}

/**
 * Deterministically builds evidence-grounded selection tasks (`single_select` & `multi_select`)
 * with server-side canonical answers and pregenerated per-option explanations for seed/fallback scenarios.
 */
export function buildSeedSelectionTasks(input: SeedSelectionTaskBuilderInput): {
  investigationFields: DynamicInvestigationField[];
  gradingRules: DynamicFieldGradingRule[];
} {
  const artifactLabels = extractPrimaryArtifactLabels(input.evidence);
  const ev1Label = artifactLabels[0] ?? 'Primary Artifact';
  const ev2Label = artifactLabels[1] ?? artifactLabels[0] ?? 'Secondary Telemetry';
  const ev3Label = artifactLabels[2] ?? ev2Label;
  const domain = input.domain.trim() || 'Network Security';

  // 1. Root Cause (single_select, critical)
  const rootCauseCorrect =
    cleanSentence(input.rootCause, 175) ||
    cleanSentence(input.expectedAnswer, 175) ||
    `Security control misconfiguration documented across ${ev1Label} and ${ev2Label} in the ${domain} path.`;

  const rootCauseExclude = new Set<string>([normalizeDedupeKey(rootCauseCorrect)]);
  const rootCauseDistractors = pickUniqueStrings(
    [
      `Transient upstream ISP packet loss causing intermittent timeouts unrelated to the ${ev1Label} control configuration.`,
      `Clock skew between NTP strata causing false-positive alert correlation in ${ev2Label} without any policy defect.`,
      `Exhausted client-side ephemeral port range triggering legitimate connection resets rather than a ${domain} control failure.`,
      `Scheduled certificate rotation maintenance window temporarily dropping active sessions without misconfiguration in ${ev1Label}.`,
      `Hardware transceiver CRC errors on an unrelated uplink port causing telemetry gaps instead of the failure shown in ${ev2Label}.`,
    ],
    4,
    rootCauseExclude
  );

  const rootCauseOptions = [
    {
      id: 'rc_primary',
      label: rootCauseCorrect,
      isCorrect: true,
      explanation: `Confirmed directly by ${ev1Label} and ${ev2Label}: this is the specific technical flaw that explains the observed ${domain} failure.`,
    },
    ...rootCauseDistractors.map((label, idx) => ({
      id: `rc_alt_${idx + 1}`,
      label,
      isCorrect: false,
      explanation: `Not supported by the artifacts: neither ${ev1Label} nor ${ev2Label} shows telemetry consistent with this hypothesis, and it does not explain the primary failure condition.`,
    })),
  ];

  // 2. Supporting Evidence Correlation (multi_select, 2 correct + 3 incorrect)
  const rawEvidenceFindings: string[] = [];
  if (Array.isArray(input.supportingEvidence) && input.supportingEvidence.length > 0) {
    for (const item of input.supportingEvidence) {
      const text = cleanSentence(
        `${item.artifactLabel}: ${item.finding}`,
        175
      );
      if (text) rawEvidenceFindings.push(text);
    }
  }
  if (rawEvidenceFindings.length < 2 && input.evidence[0]) {
    const snippet = extractFirstTechnicalLine(input.evidence[0]);
    rawEvidenceFindings.push(
      cleanSentence(`${ev1Label} records the primary misconfiguration or anomalous indicator (${snippet || 'observed artifact state'}).`, 175)
    );
  }
  if (rawEvidenceFindings.length < 2 && input.evidence[1]) {
    const snippet = extractFirstTechnicalLine(input.evidence[1]);
    rawEvidenceFindings.push(
      cleanSentence(`${ev2Label} corroborates the operational security impact (${snippet || 'correlating event log'}).`, 175)
    );
  }
  if (rawEvidenceFindings.length < 2) {
    rawEvidenceFindings.push(
      cleanSentence(`Cross-artifact correlation across ${ev1Label} and ${ev2Label} confirms the active ${domain} failure path.`, 175)
    );
  }

  const evidenceCorrectCount =
    (input.difficulty === 'Hard' || input.difficulty === 'Expert') && rawEvidenceFindings.length >= 3
      ? 3
      : 2;
  const evidenceCorrectLabels = pickUniqueStrings(rawEvidenceFindings, evidenceCorrectCount);
  while (evidenceCorrectLabels.length < 2) {
    const idx = evidenceCorrectLabels.length + 1;
    evidenceCorrectLabels.push(
      `${artifactLabels[idx - 1] ?? ev1Label} contains observable telemetry confirming the ${domain} security control failure.`
    );
  }

  const evidenceExclude = new Set<string>(evidenceCorrectLabels.map(normalizeDedupeKey));
  const evidenceDistractors = pickUniqueStrings(
    [
      `${ev1Label} confirms all security policies are operating in strict fail-closed enforcement with zero anomalies.`,
      `${ev2Label} attributes the incident exclusively to a planned firmware reboot with no unauthorized state changes.`,
      `${ev3Label} shows complete cryptographic and authorization compliance across every affected interface and principal.`,
      `Baseline monitoring confirms all traffic dropped cleanly at the perimeter prior to reaching the internal ${domain} plane.`,
      `Endpoint telemetry proves the observed alerts originated solely from a benign synthetic vulnerability scanner.`,
    ],
    3,
    evidenceExclude
  );

  const evidenceOptions = [
    ...evidenceCorrectLabels.map((label, idx) => ({
      id: `ev_corr_${idx + 1}`,
      label,
      isCorrect: true,
      explanation: `Directly observed in the provided incident artifacts and required to correlate the ${domain} root cause with observed impact.`,
    })),
    ...evidenceDistractors.map((label, idx) => ({
      id: `ev_dist_${idx + 1}`,
      label,
      isCorrect: false,
      explanation: `Contradicts the actual contents of the provided artifacts (${ev1Label} / ${ev2Label}), which clearly demonstrate an active security control failure rather than benign operation.`,
    })),
  ];

  // 3. Remediation & Hardening Controls (multi_select, critical, 2 correct + 3 incorrect)
  const rawRemediation = [
    ...(input.remediationSteps ?? []),
    ...(input.defensiveRecommendations ?? []),
    ...(input.containmentSteps ?? []),
    ...(input.evaluationCriteria ?? []),
  ];
  const remediationCorrectLabels = pickUniqueStrings(rawRemediation, 2);
  while (remediationCorrectLabels.length < 2) {
    remediationCorrectLabels.push(
      remediationCorrectLabels.length === 0
        ? `Correct the ${domain} control misconfiguration identified in ${ev1Label} to enforce least privilege and strict validation.`
        : `Harden adjacent ${domain} trust boundaries and audit policies highlighted in ${ev2Label} to prevent recurrence.`
    );
  }
  const remExclude = new Set<string>(remediationCorrectLabels.map(normalizeDedupeKey));
  const remediationDistractors = pickUniqueStrings(
    [
      `Suppress high-severity alerting rules in the SIEM for ${domain} events so the operations queue returns to green.`,
      `Expand permissive wildcard allow rules temporarily to bypass validation errors without fixing the underlying policy defect.`,
      `Reboot the logging collector while leaving the vulnerable configuration documented in ${ev1Label} unchanged.`,
      `Disable authentication and strict integrity checks across affected hosts to restore service availability immediately.`,
      `Archive ${ev2Label} and clear local audit buffers instead of remediating the misconfigured control plane.`,
    ],
    3,
    remExclude
  );

  const remediationOptions = [
    ...remediationCorrectLabels.map((label, idx) => ({
      id: `rem_corr_${idx + 1}`,
      label,
      isCorrect: true,
      explanation: `Directly remediates the verified ${domain} vulnerability and prevents the failure chain observed across ${ev1Label} and ${ev2Label}.`,
    })),
    ...remediationDistractors.map((label, idx) => ({
      id: `rem_dist_${idx + 1}`,
      label,
      isCorrect: false,
      explanation: `Unsafe or ineffective action: this masks telemetry or weakens security posture while leaving the root cause in ${ev1Label} unresolved.`,
    })),
  ];

  // 4. Post-Remediation Verification (single_select, Medium/Hard/Expert)
  const verificationCorrect =
    cleanSentence(input.verificationSteps?.[0], 175) ||
    `Re-test the affected ${domain} workflow and confirm ${ev1Label} and ${ev2Label} telemetry enforce the hardened policy without unauthorized access.`;
  const verExclude = new Set<string>([normalizeDedupeKey(verificationCorrect)]);
  const verificationDistractors = pickUniqueStrings(
    [
      `Confirm the incident ticket is closed after clearing historical alerts without re-testing the control path.`,
      `Verify only basic ICMP reachability while skipping policy, authorization, and telemetry validation in ${ev2Label}.`,
      `Rely on static configuration syntax checks without testing live enforcement or reviewing fresh audit logs.`,
      `Wait 24 hours for dashboard metrics to decay rather than validating the remediated ${domain} control directly.`,
    ],
    3,
    verExclude
  );

  const verificationOptions = [
    {
      id: 'ver_primary',
      label: verificationCorrect,
      isCorrect: true,
      explanation: `Validates end-to-end enforcement of the fix using concrete operational checks aligned with the original incident telemetry.`,
    },
    ...verificationDistractors.map((label, idx) => ({
      id: `ver_dist_${idx + 1}`,
      label,
      isCorrect: false,
      explanation: `Insufficient verification: this does not prove that the ${domain} defect identified in ${ev1Label} is actually closed under live traffic.`,
    })),
  ];

  // 5. Immediate Containment Priority (single_select, Expert)
  const containmentCorrect =
    cleanSentence(input.containmentSteps?.[0], 175) ||
    `Immediately isolate or restrict the exposed ${domain} attack surface identified in ${ev1Label} while preserving forensic logs for investigation.`;
  const contExclude = new Set<string>([normalizeDedupeKey(containmentCorrect)]);
  const containmentDistractors = pickUniqueStrings(
    [
      `Wipe and re-image all affected hosts before preserving volatile telemetry or isolating the active entry vector.`,
      `Leave the compromised path open for an additional week to passively observe potential follow-on activity without guardrails.`,
      `Rotate unrelated read-only reporting dashboards while leaving the active control bypass in ${ev1Label} exposed.`,
      `Disable centralized syslog forwarding to reduce ingestion volume during active incident response.`,
    ],
    3,
    contExclude
  );

  const containmentOptions = [
    {
      id: 'cont_primary',
      label: containmentCorrect,
      isCorrect: true,
      explanation: `Stops active exposure rapidly while maintaining forensic integrity and preventing unnecessary collateral disruption.`,
    },
    ...containmentDistractors.map((label, idx) => ({
      id: `cont_dist_${idx + 1}`,
      label,
      isCorrect: false,
      explanation: `Poor containment practice: this either destroys forensic evidence, leaves the active exposure open, or fails to address the verified attack vector.`,
    })),
  ];

  const rawTasks: Array<Record<string, unknown>> = [];

  if (input.difficulty === 'Easy') {
    rawTasks.push(
      {
        id: 'root_cause',
        label: 'Primary Root Cause',
        prompt: `Based on ${ev1Label} and ${ev2Label}, what is the primary technical root cause of this ${domain} incident?`,
        type: 'single_select',
        weight: 40,
        critical: true,
        options: rootCauseOptions,
        missedGuidance: `Review ${ev1Label} and ${ev2Label} closely to identify the exact control misconfiguration driving the incident.`,
        correctFeedback: 'Accurately identified the technical root cause from the incident artifacts.',
      },
      {
        id: 'evidence_correlation',
        label: 'Supporting Evidence Correlation',
        prompt: `Which ${evidenceCorrectLabels.length} artifact findings directly confirm the root cause and operational impact?`,
        type: 'multi_select',
        weight: 30,
        critical: false,
        options: evidenceOptions,
        missedGuidance: `Cross-check the specific entries in ${ev1Label} and ${ev2Label} to separate confirmed indicators from false assumptions.`,
        correctFeedback: 'Correctly correlated the key supporting evidence findings across artifacts.',
      },
      {
        id: 'remediation_controls',
        label: 'Remediation & Hardening Controls',
        prompt: `Which ${remediationCorrectLabels.length} remediation actions directly resolve the root cause and harden the environment?`,
        type: 'multi_select',
        weight: 30,
        critical: true,
        options: remediationOptions,
        missedGuidance: 'Select remediation actions that fix the underlying control defect rather than suppressing alerts or weakening security.',
        correctFeedback: 'Selected the verified remediation controls that eliminate the vulnerability.',
      }
    );
  } else if (input.difficulty === 'Medium' || input.difficulty === 'Hard') {
    rawTasks.push(
      {
        id: 'root_cause',
        label: 'Primary Root Cause',
        prompt: `Correlating ${ev1Label} with ${ev2Label}, what is the primary technical root cause of this ${domain} incident?`,
        type: 'single_select',
        weight: 35,
        critical: true,
        options: rootCauseOptions,
        missedGuidance: `Inspect ${ev1Label} and correlate its configuration against the runtime events in ${ev2Label}.`,
        correctFeedback: 'Accurately pinpointed the underlying technical root cause.',
      },
      {
        id: 'evidence_correlation',
        label: 'Multi-Source Evidence Correlation',
        prompt: `Which ${evidenceCorrectLabels.length} artifact observations directly prove the failure mechanism and blast radius?`,
        type: 'multi_select',
        weight: 25,
        critical: false,
        options: evidenceOptions,
        missedGuidance: `Verify each statement verbatim against ${artifactLabels.slice(0, 3).join(', ')}.`,
        correctFeedback: 'Correlated the exact multi-source evidence indicators supporting the root cause.',
      },
      {
        id: 'remediation_controls',
        label: 'Containment & Hardening Actions',
        prompt: `Which ${remediationCorrectLabels.length} technical actions are required to remediate the flaw and prevent recurrence?`,
        type: 'multi_select',
        weight: 25,
        critical: true,
        options: remediationOptions,
        missedGuidance: 'Focus on controls that close the verified vulnerability without weakening security enforcement or blinding telemetry.',
        correctFeedback: 'Verified the required remediation and hardening strategy.',
      },
      {
        id: 'verification_check',
        label: 'Post-Remediation Verification',
        prompt: 'Which verification procedure confirms the remediation is enforcing security properly in production?',
        type: 'single_select',
        weight: 15,
        critical: false,
        options: verificationOptions,
        missedGuidance: 'Choose an active verification test that validates live enforcement and audit telemetry after remediation.',
        correctFeedback: 'Confirmed an effective operational verification procedure.',
      }
    );
  } else {
    // Expert: 5 tasks
    rawTasks.push(
      {
        id: 'root_cause',
        label: 'Primary Root Cause Architecture',
        prompt: `Synthesizing ${artifactLabels.slice(0, 3).join(', ')}, what is the primary technical root cause enabling this ${domain} incident?`,
        type: 'single_select',
        weight: 25,
        critical: true,
        options: rootCauseOptions,
        missedGuidance: `Trace the full control-plane and data-plane failure chain across ${ev1Label} and ${ev2Label}.`,
        correctFeedback: 'Accurately diagnosed the multi-stage architectural root cause.',
      },
      {
        id: 'evidence_correlation',
        label: 'Cross-Artifact Forensic Correlation',
        prompt: `Which ${evidenceCorrectLabels.length} forensic findings across the artifacts confirm the attack path and impact?`,
        type: 'multi_select',
        weight: 20,
        critical: false,
        options: evidenceOptions,
        missedGuidance: `Cross-reference timestamps, identifiers, and policy states across ${artifactLabels.slice(0, 3).join(', ')}.`,
        correctFeedback: 'Verified the critical cross-artifact forensic indicators.',
      },
      {
        id: 'containment_priority',
        label: 'Immediate Containment Priority',
        prompt: 'Which immediate containment action limits active blast radius while preserving forensic integrity?',
        type: 'single_select',
        weight: 15,
        critical: false,
        options: containmentOptions,
        missedGuidance: 'Prioritize containment that halts exposure rapidly without destroying volatile evidence or disabling logging.',
        correctFeedback: 'Selected the appropriate immediate containment priority.',
      },
      {
        id: 'remediation_controls',
        label: 'Durable Remediation & Hardening',
        prompt: `Which ${remediationCorrectLabels.length} durable remediation controls permanently eliminate the root cause?`,
        type: 'multi_select',
        weight: 25,
        critical: true,
        options: remediationOptions,
        missedGuidance: 'Select durable architectural controls that remediate the root cause rather than bypassing validation.',
        correctFeedback: 'Verified durable remediation and architectural hardening controls.',
      },
      {
        id: 'verification_check',
        label: 'Operational Verification',
        prompt: 'Which post-remediation check proves the vulnerability is closed across affected systems?',
        type: 'single_select',
        weight: 15,
        critical: false,
        options: verificationOptions,
        missedGuidance: 'Select a live operational test that confirms enforcement and clean audit telemetry.',
        correctFeedback: 'Confirmed an effective post-remediation verification check.',
      }
    );
  }

  const normalized = normalizeRawDynamicSelectionTasks(rawTasks);
  const validation = validateDynamicSelectionTasks({
    difficulty: input.difficulty,
    investigationFields: normalized.investigationFields,
    gradingRules: normalized.gradingRules,
  });

  if (!validation.valid) {
    throw new Error(
      `Seed selection task validation failed for "${input.title}" (${input.difficulty}): ${validation.issues
        .map((i) => `${i.code}: ${i.message}`)
        .join('; ')}`
    );
  }

  return normalized;
}
