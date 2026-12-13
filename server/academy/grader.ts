import {
  ACADEMY_PASSING_SCORE_PERCENT,
  type AcademyFieldEvaluation,
  type AcademyInvestigationField,
  type AcademySubmitResponse,
} from '../../shared/academy';
import type {
  AcademyFieldGradingRule,
  AcademyServerChallengeDefinition,
} from './types';

function collapseWhitespace(val: string): string {
  return val.trim().replace(/\s+/g, ' ');
}

function normalizeTextToken(val: string): string {
  return collapseWhitespace(val)
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/\s*([/:,=()])\s*/g, '$1');
}

function parseIpv4Int(ip: string): number | null {
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const oct = Number(part);
    if (!Number.isInteger(oct) || oct < 0 || oct > 255) return null;
    num = (num << 8) | oct;
  }
  return num >>> 0;
}

function intToIpv4(num: number): string {
  return [
    (num >>> 24) & 255,
    (num >>> 16) & 255,
    (num >>> 8) & 255,
    num & 255,
  ].join('.');
}

function maskToPrefix(maskStr: string, isWildcard: boolean): number | null {
  const maskInt = parseIpv4Int(maskStr);
  if (maskInt === null) return null;
  const effective = isWildcard ? (~maskInt >>> 0) : maskInt;
  // Verify contiguous 1s followed by 0s
  let seenZero = false;
  let ones = 0;
  for (let bit = 31; bit >= 0; bit--) {
    const isOne = ((effective >>> bit) & 1) === 1;
    if (isOne) {
      if (seenZero) return null;
      ones++;
    } else {
      seenZero = true;
    }
  }
  return ones;
}

/**
 * Normalizes IPv4, IPv4/CIDR, "IP NETMASK", and Cisco wildcard "IP WILDCARD"
 * into canonical IP or network/prefix form.
 */
export function normalizeIpOrCidr(raw: string): string {
  const trimmed = collapseWhitespace(raw).replace(/^ip\s+/i, '');
  if (!trimmed) return '';

  // Handle "host 192.0.2.10"
  const hostMatch = trimmed.match(/^host\s+(\d{1,3}(?:\.\d{1,3}){3})$/i);
  if (hostMatch) {
    const ipInt = parseIpv4Int(hostMatch[1]);
    return ipInt !== null ? intToIpv4(ipInt) : trimmed.toLowerCase();
  }

  // Handle CIDR "192.0.2.0/24" or "192.0.2.10/32"
  const cidrMatch = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})\/(\d{1,2})$/);
  if (cidrMatch) {
    const ipInt = parseIpv4Int(cidrMatch[1]);
    const prefix = Number(cidrMatch[2]);
    if (ipInt !== null && Number.isInteger(prefix) && prefix >= 0 && prefix <= 32) {
      if (prefix === 32) {
        return intToIpv4(ipInt);
      }
      const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
      const net = (ipInt & mask) >>> 0;
      return `${intToIpv4(net)}/${prefix}`;
    }
  }

  // Handle "192.0.2.0 255.255.255.0" or "192.0.2.0 0.0.0.255"
  const twoPart = trimmed.match(/^(\d{1,3}(?:\.\d{1,3}){3})\s+(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (twoPart) {
    const ipInt = parseIpv4Int(twoPart[1]);
    if (ipInt !== null) {
      const prefixNetmask = maskToPrefix(twoPart[2], false);
      if (prefixNetmask !== null) {
        if (prefixNetmask === 32) return intToIpv4(ipInt);
        const mask = prefixNetmask === 0 ? 0 : (~0 << (32 - prefixNetmask)) >>> 0;
        return `${intToIpv4((ipInt & mask) >>> 0)}/${prefixNetmask}`;
      }
      const prefixWildcard = maskToPrefix(twoPart[2], true);
      if (prefixWildcard !== null) {
        if (prefixWildcard === 32) return intToIpv4(ipInt);
        const mask = prefixWildcard === 0 ? 0 : (~0 << (32 - prefixWildcard)) >>> 0;
        return `${intToIpv4((ipInt & mask) >>> 0)}/${prefixWildcard}`;
      }
    }
  }

  // Plain IPv4 (strip leading zeros in octets)
  const plainInt = parseIpv4Int(trimmed);
  if (plainInt !== null) {
    return intToIpv4(plainInt);
  }

  // Handle IPv6 basic lowercase normalization
  return trimmed.toLowerCase();
}

const SERVICE_PORT_ALIASES: Record<string, string> = {
  ftp: 'tcp/21',
  ssh: 'tcp/22',
  telnet: 'tcp/23',
  smtp: 'tcp/25',
  dns: 'udp/53',
  domain: 'udp/53',
  http: 'tcp/80',
  www: 'tcp/80',
  https: 'tcp/443',
  'www-ssl': 'tcp/443',
  tacacs: 'tcp/49',
  'tacacs+': 'tcp/49',
  radius: 'udp/1812',
  radsec: 'tcp/2083',
  snmp: 'udp/161',
  snmptrap: 'udp/162',
  bgp: 'tcp/179',
  ldap: 'tcp/389',
  ldaps: 'tcp/636',
  syslog: 'udp/514',
  'syslog-tls': 'tcp/6514',
  rdp: 'tcp/3389',
  ntp: 'udp/123',
  'kubernetes-api': 'tcp/6443',
};

export function normalizePortProtocol(raw: string): string {
  const cleaned = collapseWhitespace(raw).toLowerCase().replace(/^port\s+/, '');
  if (!cleaned) return '';
  if (SERVICE_PORT_ALIASES[cleaned]) {
    return SERVICE_PORT_ALIASES[cleaned];
  }
  // tcp/443 or udp/53 or tcp 443 or 443/tcp
  const protoFirst = cleaned.match(/^(tcp|udp|icmp|sctp|gre|esp)\s*[/: ]\s*(\d{1,5})$/);
  if (protoFirst) {
    return `${protoFirst[1]}/${Number(protoFirst[2])}`;
  }
  const portFirst = cleaned.match(/^(\d{1,5})\s*[/: ]\s*(tcp|udp|icmp|sctp)$/);
  if (portFirst) {
    return `${portFirst[2]}/${Number(portFirst[1])}`;
  }
  const justPort = cleaned.match(/^(\d{1,5})$/);
  if (justPort) {
    return String(Number(justPort[1]));
  }
  return cleaned;
}

const INTERFACE_PREFIX_EXPANSIONS: Array<[RegExp, string]> = [
  [/^(?:gigabitethernet|gigabit|gige|gig|gi)\s*/i, 'gi'],
  [/^(?:tengigabitethernet|tengige|tengig|te)\s*/i, 'te'],
  [/^(?:twentyfivegige|twe)\s*/i, 'twe'],
  [/^(?:fortygigabitethernet|fo)\s*/i, 'fo'],
  [/^(?:hundredgige|hu)\s*/i, 'hu'],
  [/^(?:fastethernet|fasteth|fa)\s*/i, 'fa'],
  [/^(?:ethernet|eth|et)\s*/i, 'eth'],
  [/^(?:port-channel|portchannel|po)\s*/i, 'po'],
  [/^(?:loopback|lo)\s*/i, 'lo'],
  [/^(?:vlan)\s*/i, 'vlan'],
  [/^(?:management|mgmt|ma)\s*/i, 'mgmt'],
  [/^(?:tunnel|tu)\s*/i, 'tu'],
];

export function normalizeDeviceInterface(raw: string): string {
  const cleaned = collapseWhitespace(raw).toLowerCase();
  if (!cleaned) return '';
  // Optional device prefix like "fw-01:gi0/1" or "r1 Gi0/1"
  const colonParts = cleaned.split(/\s*[:@]\s*/);
  const normalizeIface = (segment: string): string => {
    let out = segment.trim();
    for (const [re, canonical] of INTERFACE_PREFIX_EXPANSIONS) {
      if (re.test(out)) {
        out = out.replace(re, canonical);
        break;
      }
    }
    return out.replace(/\s+/g, '');
  };
  if (colonParts.length === 2) {
    return `${colonParts[0].trim()}:${normalizeIface(colonParts[1])}`;
  }
  return normalizeIface(cleaned);
}

export function normalizeAclRule(raw: string): string {
  const cleaned = collapseWhitespace(raw).toLowerCase();
  if (!cleaned) return '';
  return cleaned
    .replace(/^(?:seq|sequence|rule|line|ace|entry|id)\s*#?\s*/i, '')
    .replace(/^#/, '')
    .trim();
}

export function normalizeConfigCommand(raw: string): string {
  return collapseWhitespace(raw)
    .toLowerCase()
    .replace(/[`'"]/g, '')
    .replace(/\bgigabitethernet\s*/gi, 'gi')
    .replace(/\bfastethernet\s*/gi, 'fa')
    .replace(/\btengigabitethernet\s*/gi, 'te')
    .replace(/\binterface\s+/gi, 'int ')
    .replace(/\s*;\s*$/g, '')
    .trim();
}

export function normalizeEvidenceRef(raw: string): string {
  const cleaned = collapseWhitespace(raw)
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/:l?\d+$/i, '')
    .trim();
  return cleaned;
}

function normalizeFieldByType(type: AcademyInvestigationField['type'], val: string): string {
  switch (type) {
    case 'ip_cidr':
      return normalizeIpOrCidr(val);
    case 'port_protocol':
      return normalizePortProtocol(val);
    case 'device_interface':
      return normalizeDeviceInterface(val);
    case 'acl_rule':
      return normalizeAclRule(val);
    case 'config_command':
      return normalizeConfigCommand(val);
    case 'evidence_ref':
      return normalizeEvidenceRef(val);
    case 'single_select':
      return val.trim().toLowerCase();
    case 'short_text':
    default:
      return normalizeTextToken(val);
  }
}

function matchScalarValue(
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule,
  submittedRaw: string
): boolean {
  const submittedNorm = normalizeFieldByType(field.type, submittedRaw);
  if (!submittedNorm) return false;

  const candidates = [
    ...(typeof rule.canonicalAnswer === 'string'
      ? [rule.canonicalAnswer]
      : rule.canonicalAnswer),
    ...(rule.acceptedAlternatives ?? []),
  ];

  for (const candidate of candidates) {
    const candidateNorm = normalizeFieldByType(field.type, candidate);
    if (submittedNorm === candidateNorm) {
      return true;
    }
    // Allow port number only when canonical is proto/port and user wrote exact port (or vice versa)
    if (field.type === 'port_protocol') {
      const subPort = submittedNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
      const candPort = candidateNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
      if (/^\d+$/.test(submittedRaw.trim()) && subPort === candPort) {
        // Require protocol only if canonical specifically includes another port ambiguity? Give partial below instead of full if protocol omitted
        continue;
      }
    }
  }

  if (Array.isArray(rule.acceptedPatterns)) {
    for (const patternStr of rule.acceptedPatterns) {
      try {
        const re = new RegExp(patternStr, 'i');
        if (re.test(submittedRaw.trim()) || re.test(submittedNorm)) {
          return true;
        }
      } catch {
        // Ignore malformed pattern
      }
    }
  }

  return false;
}

function gradeSingleField(
  field: AcademyInvestigationField,
  rule: AcademyFieldGradingRule,
  rawAnswer: string | string[] | undefined
): AcademyFieldEvaluation {
  const maxWeight = field.weight;

  // Check multi_select separately
  if (field.type === 'multi_select') {
    const expectedSet = new Set(
      (Array.isArray(rule.canonicalAnswer)
        ? rule.canonicalAnswer
        : [rule.canonicalAnswer]
      ).map((v) => v.trim().toLowerCase())
    );
    const submittedArr = Array.isArray(rawAnswer)
      ? rawAnswer
      : typeof rawAnswer === 'string' && rawAnswer.trim()
        ? rawAnswer.split(',').map((s) => s.trim())
        : [];
    const submittedSet = new Set(
      submittedArr.map((v) => v.trim().toLowerCase()).filter(Boolean)
    );

    if (submittedSet.size === 0) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: 0,
        maxWeight,
        scorePercent: 0,
        status: 'missing',
        feedback: `No selection provided. ${rule.missedGuidance}`,
      };
    }

    let truePositives = 0;
    let falsePositives = 0;
    for (const item of submittedSet) {
      if (expectedSet.has(item)) {
        truePositives++;
      } else {
        falsePositives++;
      }
    }

    if (truePositives === expectedSet.size && falsePositives === 0) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: maxWeight,
        maxWeight,
        scorePercent: 100,
        status: 'correct',
        feedback: rule.correctFeedback ?? `All required findings selected accurately.`,
      };
    }

    const rawRatio = Math.max(
      0,
      (truePositives - falsePositives * 0.5) / Math.max(1, expectedSet.size)
    );
    const scorePercent = Math.round(rawRatio * 100);
    const earnedWeight = Number(((maxWeight * scorePercent) / 100).toFixed(2));
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight,
      maxWeight,
      scorePercent,
      status: scorePercent > 0 ? 'partial' : 'incorrect',
      feedback:
        falsePositives > 0 && truePositives > 0
          ? `Partially accurate (${truePositives}/${expectedSet.size} key items identified, but ${falsePositives} distractor selection${falsePositives > 1 ? 's' : ''} included). ${rule.missedGuidance}`
          : truePositives > 0
            ? `Identified ${truePositives}/${expectedSet.size} required items. ${rule.missedGuidance}`
            : `Selected items do not match the evidence. ${rule.missedGuidance}`,
    };
  }

  // Scalar field
  const submittedStr = Array.isArray(rawAnswer)
    ? rawAnswer.join(', ').trim()
    : typeof rawAnswer === 'string'
      ? rawAnswer.trim()
      : '';

  if (!submittedStr) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: 0,
      maxWeight,
      scorePercent: 0,
      status: 'missing',
      feedback: `No response submitted. ${rule.missedGuidance}`,
    };
  }

  // Check forbidden dangerous/wrong patterns first
  if (Array.isArray(rule.forbiddenPatterns)) {
    for (const pat of rule.forbiddenPatterns) {
      try {
        if (new RegExp(pat, 'i').test(submittedStr)) {
          return {
            fieldId: field.id,
            label: field.label,
            earnedWeight: 0,
            maxWeight,
            scorePercent: 0,
            status: 'incorrect',
            feedback: `Unsafe or incorrect approach detected. ${rule.missedGuidance}`,
          };
        }
      } catch {
        // Ignore invalid regex
      }
    }
  }

  if (matchScalarValue(field, rule, submittedStr)) {
    return {
      fieldId: field.id,
      label: field.label,
      earnedWeight: maxWeight,
      maxWeight,
      scorePercent: 100,
      status: 'correct',
      feedback: rule.correctFeedback ?? `${field.label} verified against challenge evidence.`,
    };
  }

  // Partial credit logic for port_protocol (right port number, missing/wrong protocol)
  if (field.type === 'port_protocol') {
    const canonicalStr = typeof rule.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
    const canonNorm = normalizePortProtocol(canonicalStr);
    const subNorm = normalizePortProtocol(submittedStr);
    const canonPort = canonNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
    const subPort = subNorm.replace(/^(?:tcp|udp|icmp|sctp)\//, '');
    if (canonPort && subPort === canonPort && !/^(?:tcp|udp)\//.test(subNorm)) {
      const earnedWeight = Number((maxWeight * 0.6).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent: 60,
        status: 'partial',
        feedback: `Port number matches, but include the transport protocol (e.g., tcp/${canonPort} or udp/${canonPort}). ${rule.missedGuidance}`,
      };
    }
  }

  // Partial credit logic for ip_cidr (right IP, missing/wrong CIDR prefix or vice versa)
  if (field.type === 'ip_cidr') {
    const canonicalStr = typeof rule.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
    const canonNorm = normalizeIpOrCidr(canonicalStr);
    const subNorm = normalizeIpOrCidr(submittedStr);
    const canonIp = canonNorm.split('/')[0];
    const subIp = subNorm.split('/')[0];
    if (canonIp && subIp === canonIp && canonNorm !== subNorm) {
      const earnedWeight = Number((maxWeight * 0.5).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent: 50,
        status: 'partial',
        feedback: `Address partially matches, but verify the exact CIDR prefix length. ${rule.missedGuidance}`,
      };
    }
  }

  // Partial credit logic for device_interface (matching interface without device or matching device)
  if (field.type === 'device_interface') {
    const canonicalStr = typeof rule.canonicalAnswer === 'string' ? rule.canonicalAnswer : '';
    const canonNorm = normalizeDeviceInterface(canonicalStr);
    const subNorm = normalizeDeviceInterface(submittedStr);
    const canonIfaceOnly = canonNorm.includes(':') ? canonNorm.split(':')[1] : canonNorm;
    const subIfaceOnly = subNorm.includes(':') ? subNorm.split(':')[1] : subNorm;
    if (canonIfaceOnly && subIfaceOnly === canonIfaceOnly && canonNorm !== subNorm) {
      const earnedWeight = Number((maxWeight * 0.6).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent: 60,
        status: 'partial',
        feedback: `Interface identifier matches, but verify the exact device or full interface path. ${rule.missedGuidance}`,
      };
    }
  }

  // Concept-group matching for short_text or config_command fallback
  if (Array.isArray(rule.requiredConceptGroups) && rule.requiredConceptGroups.length > 0) {
    const lowerText = submittedStr.toLowerCase();
    let matchedGroups = 0;
    for (const group of rule.requiredConceptGroups) {
      const hit = group.some((synonym) => lowerText.includes(synonym.toLowerCase()));
      if (hit) matchedGroups++;
    }
    if (matchedGroups === rule.requiredConceptGroups.length) {
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight: maxWeight,
        maxWeight,
        scorePercent: 100,
        status: 'correct',
        feedback: rule.correctFeedback ?? `Covered all required technical elements for ${field.label}.`,
      };
    }
    if (matchedGroups > 0) {
      const scorePercent = Math.round((matchedGroups / rule.requiredConceptGroups.length) * 100);
      const earnedWeight = Number(((maxWeight * scorePercent) / 100).toFixed(2));
      return {
        fieldId: field.id,
        label: field.label,
        earnedWeight,
        maxWeight,
        scorePercent,
        status: 'partial',
        feedback: `Captured ${matchedGroups} of ${rule.requiredConceptGroups.length} key technical concepts. ${rule.missedGuidance}`,
      };
    }
  }

  return {
    fieldId: field.id,
    label: field.label,
    earnedWeight: 0,
    maxWeight,
    scorePercent: 0,
    status: 'incorrect',
    feedback: rule.missedGuidance,
  };
}

export function gradeAcademySubmission(
  challenge: AcademyServerChallengeDefinition,
  submittedAnswers: Record<string, string | string[] | undefined>,
  options?: { revealSolution?: boolean }
): AcademySubmitResponse {
  const ruleByFieldId = new Map(challenge.gradingRules.map((r) => [r.fieldId, r]));
  const fieldResults: AcademyFieldEvaluation[] = [];
  const whatYouGotRight: string[] = [];
  const whatYouMissed: string[] = [];
  const recommendedNextSteps: string[] = [];

  let totalMaxWeight = 0;
  let totalEarnedWeight = 0;

  for (const field of challenge.investigationFields) {
    const rule = ruleByFieldId.get(field.id);
    if (!rule) {
      throw new Error(`Missing grading rule for field "${field.id}" in ${challenge.challengeId}`);
    }
    const evaluation = gradeSingleField(field, rule, submittedAnswers[field.id]);
    fieldResults.push(evaluation);
    totalMaxWeight += evaluation.maxWeight;
    totalEarnedWeight += evaluation.earnedWeight;

    if (evaluation.status === 'correct') {
      whatYouGotRight.push(`${field.label}: ${evaluation.feedback}`);
    } else if (evaluation.status === 'partial') {
      whatYouGotRight.push(`${field.label}: Partial credit (${evaluation.scorePercent}%).`);
      whatYouMissed.push(`${field.label}: ${evaluation.feedback}`);
      recommendedNextSteps.push(`Refine "${field.label}" by re-checking the relevant artifacts.`);
    } else {
      whatYouMissed.push(`${field.label}: ${evaluation.feedback}`);
      recommendedNextSteps.push(`Investigate "${field.label}" further using the evidence artifacts.`);
    }
  }

  const scorePercent =
    totalMaxWeight > 0 ? Math.min(100, Math.round((totalEarnedWeight / totalMaxWeight) * 100)) : 0;
  const correct = scorePercent >= ACADEMY_PASSING_SCORE_PERCENT;

  let feedbackSummary: string;
  if (scorePercent === 100) {
    feedbackSummary =
      'Complete investigation validated. Every technical finding and remediation criterion matched the incident evidence.';
  } else if (correct) {
    feedbackSummary = `Investigation passed (${scorePercent}%). Core findings and safe remediation are verified; review any partial items below to refine full mastery.`;
  } else if (scorePercent >= 50) {
    feedbackSummary = `Partial investigation (${scorePercent}%). You are on the right track on several indicators, but need ${ACADEMY_PASSING_SCORE_PERCENT}%+ to solve. Review the missed areas and retry without penalty.`;
  } else {
    feedbackSummary = `Investigation needs further evidence correlation (${scorePercent}%). Re-examine the artifacts and use the free progressive hints if you want guidance.`;
  }

  const shouldIncludeSolution = correct || Boolean(options?.revealSolution);

  return {
    challengeId: challenge.challengeId,
    correct,
    scorePercent,
    passingScorePercent: ACADEMY_PASSING_SCORE_PERCENT,
    feedbackSummary,
    fieldResults,
    whatYouGotRight,
    whatYouMissed,
    recommendedNextSteps: correct ? [] : recommendedNextSteps.slice(0, 4),
    solutionBreakdown: shouldIncludeSolution ? challenge.solution : null,
    evaluatedAt: new Date().toISOString(),
  };
}
