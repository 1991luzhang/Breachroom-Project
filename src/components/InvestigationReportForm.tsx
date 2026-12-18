import type { StructuredReportDraft } from '../types/game';

export const EMPTY_STRUCTURED_REPORT: StructuredReportDraft = {
  rootCause: '',
  supportingEvidence: '',
  impactAssessment: '',
  containment: '',
  remediation: '',
  verification: '',
};

export interface StructuredReportFieldDefinition {
  key: keyof StructuredReportDraft;
  label: string;
  prompt: string;
  placeholder: string;
  rows: number;
}

export const STRUCTURED_REPORT_FIELDS: ReadonlyArray<StructuredReportFieldDefinition> = [
  {
    key: 'rootCause',
    label: 'Root Cause',
    prompt:
      'Identify the primary vulnerability, misconfiguration, or attack mechanism behind the incident.',
    placeholder: 'State the exact vulnerability, misconfiguration, or attack mechanism...',
    rows: 3,
  },
  {
    key: 'supportingEvidence',
    label: 'Supporting Evidence',
    prompt:
      'Cite specific IPs, timestamps, device configs, hashes, or log entries that prove your findings.',
    placeholder: 'Cite specific IPs, timestamps, configs, hashes, or log entries observed...',
    rows: 2,
  },
  {
    key: 'impactAssessment',
    label: 'Impact & Scope',
    prompt:
      'Describe the affected hosts, network segments, accounts, or traffic flows impacted by the incident.',
    placeholder: 'Identify affected systems, segments, accounts, or traffic flows...',
    rows: 2,
  },
  {
    key: 'containment',
    label: 'Immediate Containment',
    prompt:
      'Specify safe short-term isolation or mitigation steps that avoid disrupting legitimate services.',
    placeholder: 'Specify safe short-term isolation or mitigation steps without breaking core services...',
    rows: 2,
  },
  {
    key: 'remediation',
    label: 'Remediation & Hardening',
    prompt:
      'Provide exact configuration changes, rules, or security controls to permanently fix the issue.',
    placeholder: 'Provide exact configuration changes, rules, or controls to permanently fix the issue...',
    rows: 3,
  },
  {
    key: 'verification',
    label: 'Verification & Operational Checks',
    prompt:
      'Explain how to validate the fix and confirm legitimate production services remain healthy.',
    placeholder: 'Explain how to validate the fix and confirm legitimate services remain healthy...',
    rows: 2,
  },
];

export function hasStructuredReportContent(
  report: StructuredReportDraft | null | undefined
): boolean {
  if (!report) return false;
  return STRUCTURED_REPORT_FIELDS.some((field) => (report[field.key] ?? '').trim().length > 0);
}

export function composeStructuredReport(report: StructuredReportDraft): string {
  const sections: string[] = [];
  for (const field of STRUCTURED_REPORT_FIELDS) {
    const val = (report[field.key] ?? '').trim();
    if (val) {
      sections.push(`${field.label}:\n${val}`);
    }
  }
  return sections.join('\n\n').trim();
}

const SECTION_LABEL_TO_KEY: ReadonlyArray<{
  key: keyof StructuredReportDraft;
  pattern: RegExp;
}> = [
  { key: 'rootCause', pattern: /^Root Cause:\s*$/i },
  { key: 'supportingEvidence', pattern: /^Supporting Evidence:\s*$/i },
  { key: 'impactAssessment', pattern: /^Impact & Scope:\s*$/i },
  { key: 'containment', pattern: /^Immediate Containment:\s*$/i },
  { key: 'remediation', pattern: /^Remediation & Hardening:\s*$/i },
  { key: 'verification', pattern: /^Verification & Operational Checks:\s*$/i },
];

/**
 * Hydrates a StructuredReportDraft from an existing structured draft or legacy
 * free-form answer text so previously saved challenges and drafts load with
 * zero data loss.
 */
export function hydrateStructuredReportFromAnswer(
  legacyAnswer: string | null | undefined,
  existingStructured: StructuredReportDraft | null | undefined
): StructuredReportDraft {
  const base: StructuredReportDraft = {
    ...EMPTY_STRUCTURED_REPORT,
    ...(existingStructured ?? {}),
  };
  if (hasStructuredReportContent(base)) {
    return base;
  }

  const trimmed = (legacyAnswer ?? '').trim();
  if (!trimmed) {
    return base;
  }

  const parsed: StructuredReportDraft = { ...EMPTY_STRUCTURED_REPORT };
  const lines = trimmed.split(/\r?\n/);
  let currentKey: keyof StructuredReportDraft | null = null;
  let matchedAnyHeader = false;
  const buffers: Record<keyof StructuredReportDraft, string[]> = {
    rootCause: [],
    supportingEvidence: [],
    impactAssessment: [],
    containment: [],
    remediation: [],
    verification: [],
  };

  for (const line of lines) {
    const headerMatch = SECTION_LABEL_TO_KEY.find((entry) => entry.pattern.test(line.trim()));
    if (headerMatch) {
      currentKey = headerMatch.key;
      matchedAnyHeader = true;
      continue;
    }
    if (currentKey) {
      buffers[currentKey].push(line);
    }
  }

  if (matchedAnyHeader) {
    for (const field of STRUCTURED_REPORT_FIELDS) {
      parsed[field.key] = buffers[field.key].join('\n').trim();
    }
    if (hasStructuredReportContent(parsed)) {
      return parsed;
    }
  }

  // Legacy unformatted free-form text: preserve safely in Root Cause so nothing is lost.
  return {
    ...EMPTY_STRUCTURED_REPORT,
    rootCause: trimmed,
  };
}
