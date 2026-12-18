import type {
  DynamicFieldGradingRule,
  DynamicInvestigationField,
} from '../../server/dynamicGrader';
import type { GeneratedScenarioData } from '../../server/gemini';
import { buildSeedSelectionTasks } from '../../server/seedPoolSelectionBuilder';

export const SAMPLE_DYNAMIC_SELECTION_FIELDS: DynamicInvestigationField[] = [
  {
    id: 'root_cause',
    label: 'Primary Root Cause',
    prompt: 'Which misconfiguration directly caused the security exposure shown in the artifacts?',
    type: 'single_select',
    weight: 40,
    required: true,
    expectedSelectionCount: 1,
    options: [
      { id: 'opt_a', label: 'Unrestricted fallback or permissive policy rule exposed management access' },
      { id: 'opt_b', label: 'OSPF hello timer mismatch on the secondary uplink' },
      { id: 'opt_c', label: 'Expired leaf TLS certificate on the internal syslog collector' },
      { id: 'opt_d', label: 'Suboptimal MTU setting on the out-of-band loopback interface' },
    ],
  },
  {
    id: 'remediation',
    label: 'Remediation Controls',
    prompt: 'Select the two actions that contain the exposure and enforce verified access control.',
    type: 'multi_select',
    weight: 60,
    required: true,
    expectedSelectionCount: 2,
    options: [
      { id: 'opt_a', label: 'Restrict administrative access to verified credentials and trusted management subnets' },
      { id: 'opt_b', label: 'Remove the overly permissive bypass rule and validate policy hit counters after deployment' },
      { id: 'opt_c', label: 'Enable unencrypted legacy management protocols across external interfaces' },
      { id: 'opt_d', label: 'Disable audit logging so authentication failures no longer accumulate' },
      { id: 'opt_e', label: 'Increase keepalive timers on unused transit VLANs' },
    ],
  },
];

export const SAMPLE_DYNAMIC_SELECTION_RULES: DynamicFieldGradingRule[] = [
  {
    fieldId: 'root_cause',
    critical: true,
    canonicalAnswer: 'opt_a',
    missedGuidance: 'Inspect the authentication or policy configuration artifact for the permissive bypass.',
    optionExplanations: {
      opt_a: 'The configuration directly permits unauthenticated or overly broad administrative fallback access.',
      opt_b: 'No OSPF timer mismatch explains the unauthorized security event in the artifacts.',
      opt_c: 'A syslog certificate issue does not explain the primary access control failure.',
      opt_d: 'MTU tuning affects packet fragmentation, not access control enforcement.',
    },
  },
  {
    fieldId: 'remediation',
    critical: true,
    canonicalAnswer: ['opt_a', 'opt_b'],
    missedGuidance: 'Address both least-privilege credential/network scoping and removal of the permissive rule.',
    optionExplanations: {
      opt_a: 'Scoping administrative access to verified credentials and management subnets stops unauthorized exposure.',
      opt_b: 'Removing the permissive bypass rule and verifying post-change telemetry confirms effective remediation.',
      opt_c: 'Legacy cleartext protocols increase credential interception risk.',
      opt_d: 'Disabling audit logging hides attacker activity without closing the vulnerability.',
      opt_e: 'Transit VLAN keepalive tuning does not fix access control or authentication flaws.',
    },
  },
];

export const SAMPLE_CORRECT_DYNAMIC_ANSWERS: Record<string, string | string[]> = {
  root_cause: 'opt_a',
  remediation: ['opt_a', 'opt_b'],
};

export const SAMPLE_PARTIAL_DYNAMIC_ANSWERS: Record<string, string | string[]> = {
  root_cause: 'opt_a',
  remediation: ['opt_a'],
};

export const SAMPLE_WRONG_DYNAMIC_ANSWERS: Record<string, string | string[]> = {
  root_cause: 'opt_b',
  remediation: ['opt_c', 'opt_d'],
};

export function toRawSelectionTasks(
  fields: DynamicInvestigationField[],
  rules: DynamicFieldGradingRule[]
) {
  return fields.map((field) => {
    const rule = rules.find((r) => r.fieldId === field.id);
    const correctSet = new Set(
      rule
        ? Array.isArray(rule.canonicalAnswer)
          ? rule.canonicalAnswer
          : [rule.canonicalAnswer]
        : []
    );
    return {
      id: field.id,
      label: field.label,
      prompt: field.prompt,
      type: field.type,
      weight: field.weight,
      required: field.required ?? true,
      critical: rule?.critical ?? true,
      missedGuidance: rule?.missedGuidance ?? `Review the evidence carefully for ${field.label}.`,
      options: field.options.map((opt) => ({
        id: opt.id,
        label: opt.label,
        isCorrect: correctSet.has(opt.id),
        explanation:
          rule?.optionExplanations?.[opt.id] ??
          (correctSet.has(opt.id)
            ? `Correctly reflects verified findings in the artifacts for ${field.label}.`
            : `Does not match the verified evidence in the artifacts for ${field.label}.`),
      })),
    };
  });
}

export function withSelectionTasks<T extends Partial<GeneratedScenarioData>>(
  scenario: T,
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Expert' = 'Medium'
): T & {
  investigationFields: DynamicInvestigationField[];
  gradingRules: DynamicFieldGradingRule[];
} {
  if (
    Array.isArray(scenario.investigationFields) &&
    scenario.investigationFields.length > 0 &&
    Array.isArray(scenario.gradingRules) &&
    scenario.gradingRules.length > 0
  ) {
    return scenario as T & {
      investigationFields: DynamicInvestigationField[];
      gradingRules: DynamicFieldGradingRule[];
    };
  }
  const derived = buildSeedSelectionTasks({
    difficulty,
    title: scenario.title || 'Security Incident Investigation',
    domain: scenario.domain || 'Access Control',
    briefing: scenario.briefing || 'Security telemetry detected an unauthorized access configuration.',
    objective: scenario.objective || 'Identify the root cause and required remediation controls.',
    evidence: scenario.evidence || [
      { id: 'ev-1', label: 'Primary Configuration', category: 'config', content: 'permit any any' },
    ],
    expectedAnswer: scenario.expectedAnswer || 'Restrict overly permissive access rules and verify logs.',
    defensiveRecommendations: scenario.defensiveRecommendations || [
      'Apply least privilege and restrict administrative access to trusted subnets.',
    ],
    rootCause: scenario.rootCause,
    supportingEvidence: scenario.supportingEvidence,
    containmentSteps: scenario.containmentSteps,
    remediationSteps: scenario.remediationSteps,
    verificationSteps: scenario.verificationSteps,
  });
  return {
    ...scenario,
    investigationFields: derived.investigationFields,
    gradingRules: derived.gradingRules,
  };
}

export function withRawSelectionTasks<T extends Partial<GeneratedScenarioData>>(
  scenario: T,
  difficulty: 'Easy' | 'Medium' | 'Hard' | 'Expert' = 'Medium'
) {
  const withFields = withSelectionTasks(scenario, difficulty);
  const { investigationFields: _fields, gradingRules: _rules, ...rawScenario } = scenario;
  return {
    ...rawScenario,
    selectionTasks: toRawSelectionTasks(withFields.investigationFields, withFields.gradingRules),
  };
}
