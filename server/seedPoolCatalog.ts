import type { ChallengeDifficulty } from './entitlements';
import type { GeneratedScenarioData } from './gemini';
import { DIFFICULTY_STANDARDS, type ScenarioRubricCategory } from './scenarioQuality';
import type { SupportingEvidenceFinding } from './scenarioPipeline';
import { DOMAIN_SEED_BLUEPRINTS_A, type DomainSeedBlueprint } from './seedPoolBlueprintsA';
import { DOMAIN_SEED_BLUEPRINTS_B } from './seedPoolBlueprintsB';
import { buildSeedSelectionTasks } from './seedPoolSelectionBuilder';
import type { DynamicEvidenceItem } from './store';

export interface ExpandedSeedScenarioEntry {
  difficulty: ChallengeDifficulty;
  scenario: GeneratedScenarioData;
  contentVersion: string;
}

const ALL_DIFFICULTIES: readonly ChallengeDifficulty[] = ['Easy', 'Medium', 'Hard', 'Expert'];

const DIFFICULTY_CODE: Record<ChallengeDifficulty, string> = {
  Easy: 'E01',
  Medium: 'M01',
  Hard: 'H01',
  Expert: 'X01',
};

const EXTRA_ARTIFACT_COUNT_BY_DIFFICULTY: Record<ChallengeDifficulty, number> = {
  Easy: 0,
  Medium: 2,
  Hard: 3,
  Expert: 4,
};

const ALL_DOMAIN_BLUEPRINTS: readonly DomainSeedBlueprint[] = [
  ...DOMAIN_SEED_BLUEPRINTS_A,
  ...DOMAIN_SEED_BLUEPRINTS_B,
];

function buildScenarioFromBlueprint(
  bp: DomainSeedBlueprint,
  difficulty: ChallengeDifficulty
): GeneratedScenarioData {
  const extraCount = EXTRA_ARTIFACT_COUNT_BY_DIFFICULTY[difficulty];
  const rawArtifacts = [...bp.coreArtifacts, ...bp.extraArtifacts.slice(0, extraCount)];
  const evidence: DynamicEvidenceItem[] = rawArtifacts.map((artifact, idx) => ({
    id: `ev-${idx + 1}`,
    label: artifact.label,
    category: artifact.category,
    content: artifact.content,
    formatHint: artifact.formatHint,
  }));

  const validEvidenceIds = new Set(evidence.map((item) => item.id));
  const topology = {
    summary: bp.topology.summary,
    nodes: bp.topology.nodes.map((node) => ({
      ...node,
      evidenceIds: node.evidenceIds?.filter((id) => validEvidenceIds.has(id)),
    })),
    links: bp.topology.links.map((link) => ({ ...link })),
  };

  const rubric: ScenarioRubricCategory[] =
    difficulty === 'Easy'
      ? [
          {
            category: 'Root Cause Identification',
            weight: 40,
            criteria: bp.evaluationCriteria[0],
            evidenceRefs: ['ev-1', 'ev-2'],
          },
          {
            category: 'Telemetry Correlation & Impact Analysis',
            weight: 30,
            criteria: bp.evaluationCriteria[1],
            evidenceRefs: ['ev-1', 'ev-2'],
          },
          {
            category: 'Containment, Remediation & Verification',
            weight: 30,
            criteria: bp.evaluationCriteria[2],
            evidenceRefs: ['ev-1', 'ev-2'],
          },
        ]
      : [
          {
            category: 'Root Cause Architecture Analysis',
            weight: 35,
            criteria: bp.evaluationCriteria[0],
            evidenceRefs: ['ev-1', 'ev-2'],
          },
          {
            category: 'Multi-Source Telemetry Correlation',
            weight: 25,
            criteria: bp.evaluationCriteria[1],
            evidenceRefs: ['ev-2', 'ev-3', 'ev-4'],
          },
          {
            category: 'Containment & Hardening Strategy',
            weight: 25,
            criteria: bp.evaluationCriteria[2],
            evidenceRefs: evidence.map((item) => item.id),
          },
          {
            category: 'Operational Verification & Scope Isolation',
            weight: 15,
            criteria:
              'Define concrete post-remediation verification checks and accurately scope affected assets versus benign or secondary telemetry.',
            evidenceRefs: evidence.slice(2).map((item) => item.id),
          },
        ];

  const supportingEvidence: SupportingEvidenceFinding[] = [
    {
      evidenceId: 'ev-1',
      artifactLabel: evidence[0].label,
      finding: bp.primaryFinding1,
      supportsConclusion: bp.primaryConclusion1,
    },
    {
      evidenceId: 'ev-2',
      artifactLabel: evidence[1].label,
      finding: bp.primaryFinding2,
      supportsConclusion: bp.primaryConclusion2,
    },
    ...(evidence.length >= 3
      ? [
          {
            evidenceId: 'ev-3',
            artifactLabel: evidence[2].label,
            finding: bp.extraFinding3,
            supportsConclusion: bp.extraConclusion3,
          },
        ]
      : []),
  ];

  const stepByStepExplanation: string[] = [
    `Inspect ${evidence[0].label} to pinpoint the underlying control weakness: ${bp.primaryFinding1}`,
    `Correlate ${evidence[1].label} chronologically against the reported symptoms: ${bp.primaryFinding2}`,
    ...(evidence.length === 2
      ? [
          `Synthesize the configuration and runtime findings across ${evidence[0].label} and ${evidence[1].label} within the ${bp.environment} topology to confirm the exact failure mechanism.`,
        ]
      : [
          `Cross-reference ${evidence[2].label} (${bp.extraFinding3}) with ${evidence[3].label} to determine full blast-radius scope and rule out secondary noise.`,
        ]),
    ...(evidence.length >= 5
      ? [
          `Examine ${evidence
            .slice(4)
            .map((item) => item.label)
            .join(' and ')} to confirm lateral exposure boundaries and dependencies prior to recovery.`,
        ]
      : []),
  ];

  const keyEvidenceSupportingSolution: string[] = [
    `${evidence[0].label}: ${bp.primaryFinding1}`,
    `${evidence[1].label}: ${bp.primaryFinding2}`,
    ...(evidence.length >= 3 ? [`${evidence[2].label}: ${bp.extraFinding3}`] : []),
  ];

  const selectionTasks = buildSeedSelectionTasks({
    difficulty,
    title: bp.titles[difficulty],
    domain: bp.domain,
    briefing: bp.briefing,
    objective: bp.objective,
    evidence,
    rootCause: bp.rootCause,
    expectedAnswer: bp.expectedAnswer,
    evaluationCriteria: bp.evaluationCriteria,
    supportingEvidence,
    containmentSteps: bp.containmentSteps,
    remediationSteps: bp.remediationSteps,
    verificationSteps: bp.verificationSteps,
    defensiveRecommendations: bp.remediationSteps,
  });

  return {
    incidentId: `INC-SEED-${bp.code}-${DIFFICULTY_CODE[difficulty]}`,
    environment: bp.environment,
    severity: bp.severityByDifficulty[difficulty],
    title: bp.titles[difficulty],
    domain: bp.domain,
    briefing: bp.briefing,
    objective: bp.objective,
    evidence,
    topology,
    investigationFields: selectionTasks.investigationFields,
    gradingRules: selectionTasks.gradingRules,
    recommendedReportSections: [...DIFFICULTY_STANDARDS[difficulty].recommendedSections],
    hints: [...bp.hints] as [string, string, string],
    expectedAnswer: bp.expectedAnswer,
    evaluationCriteria: [...bp.evaluationCriteria],
    rubric,
    explanation: `${bp.incidentSummary} Root cause: ${bp.rootCause}`,
    incidentSummary: bp.incidentSummary,
    rootCause: bp.rootCause,
    supportingEvidence,
    stepByStepExplanation,
    containmentSteps: [...bp.containmentSteps],
    remediationSteps: [...bp.remediationSteps],
    recoverySteps: [...bp.recoverySteps],
    verificationSteps: [...bp.verificationSteps],
    keyTakeaways: [...bp.keyTakeaways],
    keyEvidenceSupportingSolution,
    cybersecurityConcepts: [...bp.cybersecurityConcepts],
    defensiveRecommendations: [...bp.remediationSteps],
    tokensUsed: 0,
  };
}

export function buildExpandedSeedScenarioEntries(
  existingDifficultyDomainPairs: ReadonlySet<string>
): ExpandedSeedScenarioEntry[] {
  const entries: ExpandedSeedScenarioEntry[] = [];
  for (const difficulty of ALL_DIFFICULTIES) {
    for (const bp of ALL_DOMAIN_BLUEPRINTS) {
      const pairKey = `${difficulty.toLowerCase()}::${bp.domain.trim().toLowerCase()}`;
      if (existingDifficultyDomainPairs.has(pairKey)) {
        continue;
      }
      entries.push({
        difficulty,
        scenario: buildScenarioFromBlueprint(bp, difficulty),
        contentVersion: '2.0',
      });
    }
  }
  return entries;
}
