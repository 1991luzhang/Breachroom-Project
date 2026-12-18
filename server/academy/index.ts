import {
  ACADEMY_TOPIC_BY_SLUG,
  ACADEMY_TOPICS,
  type AcademyCatalogResponse,
  type AcademyChallengePublic,
  type AcademyChallengeSummary,
} from '../../shared/academy';
import type { AcademyServerChallengeDefinition } from './types';
import { ALL_ACADEMY_CHALLENGES } from './topics';

const CHALLENGE_MAP = new Map<string, AcademyServerChallengeDefinition>(
  ALL_ACADEMY_CHALLENGES.map((c) => [c.challengeId, c])
);

export function getAllAcademyChallenges(): readonly AcademyServerChallengeDefinition[] {
  return ALL_ACADEMY_CHALLENGES;
}

export function getAcademyChallengeById(
  challengeId: string
): AcademyServerChallengeDefinition | undefined {
  return CHALLENGE_MAP.get(challengeId);
}

export function toAcademyChallengeSummary(
  ch: AcademyServerChallengeDefinition
): AcademyChallengeSummary {
  const topicMeta = ACADEMY_TOPIC_BY_SLUG[ch.topicSlug];
  return {
    challengeId: ch.challengeId,
    incidentId: ch.incidentId,
    topicSlug: ch.topicSlug,
    topicTitle: topicMeta.title,
    topicOrder: topicMeta.order,
    orderInTopic: ch.orderInTopic,
    title: ch.title,
    difficulty: ch.difficulty,
    severity: ch.severity,
    environment: ch.environment,
    artifactCount: ch.evidence.length,
    estimatedMinutes: ch.estimatedMinutes,
    tags: [...ch.tags],
    learningObjectives: [...ch.learningObjectives],
    contentVersion: ch.contentVersion ?? '3.0',
  };
}

export function toAcademyChallengePublic(
  ch: AcademyServerChallengeDefinition
): AcademyChallengePublic {
  const topicMeta = ACADEMY_TOPIC_BY_SLUG[ch.topicSlug];
  const ruleByFieldId = new Map(ch.gradingRules.map((r) => [r.fieldId, r]));
  return {
    challengeId: ch.challengeId,
    incidentId: ch.incidentId,
    topicSlug: ch.topicSlug,
    topicTitle: topicMeta.title,
    topicOrder: topicMeta.order,
    orderInTopic: ch.orderInTopic,
    title: ch.title,
    difficulty: ch.difficulty,
    severity: ch.severity,
    environment: ch.environment,
    estimatedMinutes: ch.estimatedMinutes,
    tags: [...ch.tags],
    learningObjectives: [...ch.learningObjectives],
    briefing: ch.briefing,
    objective: ch.objective,
    evidence: ch.evidence.map((ev) => ({ ...ev })),
    topology: ch.topology
      ? {
          ...(ch.topology.summary ? { summary: ch.topology.summary } : {}),
          nodes: ch.topology.nodes.map((n) => ({
            ...n,
            ...(n.evidenceIds ? { evidenceIds: [...n.evidenceIds] } : {}),
          })),
          links: ch.topology.links.map((l) => ({ ...l })),
        }
      : null,
    // Strictly omit grading rules, canonical answers, option explanations, hints, MITRE spoilers, references, and solutions!
    investigationFields: ch.investigationFields.map((f) => {
      const rule = ruleByFieldId.get(f.id);
      const expectedSelectionCount =
        f.type === 'multi_select'
          ? Math.max(
              2,
              Array.isArray(rule?.canonicalAnswer) ? rule.canonicalAnswer.length : 2
            )
          : 1;
      return {
        ...f,
        options: f.options.map((o) => ({ ...o })),
        expectedSelectionCount,
      };
    }),
    hintsTotal: ch.hints.length,
    contentVersion: ch.contentVersion ?? '3.0',
  };
}

export function buildAcademyCatalogResponse(): AcademyCatalogResponse {
  const sorted = [...ALL_ACADEMY_CHALLENGES].sort((a, b) => {
    const topicDiff =
      ACADEMY_TOPIC_BY_SLUG[a.topicSlug].order - ACADEMY_TOPIC_BY_SLUG[b.topicSlug].order;
    if (topicDiff !== 0) return topicDiff;
    return a.orderInTopic - b.orderInTopic;
  });
  return {
    totalChallenges: sorted.length,
    topics: [...ACADEMY_TOPICS],
    challenges: sorted.map(toAcademyChallengeSummary),
  };
}
