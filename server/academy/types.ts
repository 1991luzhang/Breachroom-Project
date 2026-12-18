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
   * Canonical stable option ID (for single_select) or array of stable option IDs (for multi_select).
   * Stored exclusively server-side and only revealed when the challenge is solved or solution is unlocked.
   */
  canonicalAnswer: string | string[];
  /**
   * Server-side technical explanations keyed by stable option ID for EVERY option
   * (both correct and incorrect), revealed only inside unlocked official solutions.
   */
  optionExplanations: Record<string, string>;
  /**
   * When true, failing this field prevents passing the challenge regardless of total points earned.
   */
  critical?: boolean;
  /**
   * Custom guidance shown in feedback when missed or partially correct (without leaking the answer).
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
   * Semantic content revision version (e.g. '3.0' selection-based curriculum).
   */
  contentVersion?: string;
}
