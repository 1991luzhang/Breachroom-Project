import type {
  AcademyInvestigationField,
  AcademySolutionBreakdown,
  AcademyTopicSlug,
} from '../../shared/academy';
import type {
  Difficulty,
  DynamicEvidenceItem,
  NetworkTopologyData,
} from '../../src/types/game';

export interface AcademyFieldGradingRule {
  fieldId: string;
  /**
   * Canonical single string or array (for multi_select). Used strictly server-side
   * and only revealed when the challenge is solved or solution is unlocked.
   */
  canonicalAnswer: string | string[];
  /**
   * Alternative equivalent answers (for ip_cidr, port_protocol, acl_rule,
   * config_command, device_interface, evidence_ref, or short_text).
   */
  acceptedAlternatives?: string[];
  /**
   * Regex patterns accepted as full credit for config commands or technical tokens.
   */
  acceptedPatterns?: string[];
  /**
   * For short_text fields: groups of synonymous tokens where EACH group must match
   * at least one variant for full credit (partial credit awarded per matched group).
   */
  requiredConceptGroups?: string[][];
  /**
   * Any of these patterns immediately cap or penalize a dangerous/wrong claim.
   */
  forbiddenPatterns?: string[];
  /**
   * When true, failing this field (or submitting an unsafe/contradictory response)
   * prevents passing the challenge regardless of total points earned on other fields.
   */
  critical?: boolean;
  /**
   * Custom explanation snippet shown in feedback when missed (without giving away the answer).
   */
  missedGuidance: string;
  /**
   * Positive feedback snippet when earned full credit.
   */
  correctFeedback?: string;
}

export interface AcademyServerChallengeDefinition {
  challengeId: string;
  incidentId: string;
  topicSlug: AcademyTopicSlug;
  orderInTopic: number;
  title: string;
  difficulty: Difficulty;
  severity: 'Low' | 'Medium' | 'High' | 'Critical';
  environment: string;
  estimatedMinutes: number;
  tags: string[];
  learningObjectives: string[];
  briefing: string;
  objective: string;
  evidence: DynamicEvidenceItem[];
  topology: NetworkTopologyData | null;
  hints: [string, string, string];
  investigationFields: AcademyInvestigationField[];
  gradingRules: AcademyFieldGradingRule[];
  solution: AcademySolutionBreakdown;
  /**
   * Semantic content revision version (e.g. '1.0' baseline, '2.0' post-audit revision).
   */
  contentVersion?: string;
  /**
   * Alternative complete submission maps validated by the QA harness to confirm
   * equivalent valid solutions pass deterministically.
   */
  verifiedAlternativeSubmissions?: Array<Record<string, string | string[]>>;
}
