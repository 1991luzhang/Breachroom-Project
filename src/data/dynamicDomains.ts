import type { Difficulty } from '../types/game';
export {
  ALL_DYNAMIC_DOMAINS,
  DYNAMIC_DOMAIN_CATEGORIES,
  LEGACY_DOMAIN_ALIASES,
  getCategoryForDomain,
  pickRandomDynamicDomain,
  resolveCanonicalDynamicDomain,
  type DynamicDomainCategory,
} from '../../shared/dynamicDomains';

export const DIFFICULTY_METADATA: Record<
  Difficulty,
  {
    artifactsRange: string;
    summary: string;
  }
> = {
  Easy: {
    artifactsRange: '2–3 artifacts',
    summary: 'Single focused misconfiguration or flaw with minimal noise.',
  },
  Medium: {
    artifactsRange: '3–5 artifacts',
    summary: 'Multi-source log and configuration correlation with routine operational traffic.',
  },
  Hard: {
    artifactsRange: '4–7 artifacts',
    summary: 'Layered multi-hop investigation with realistic distractors and service trade-offs.',
  },
  Expert: {
    artifactsRange: '5–10 artifacts',
    summary: 'Senior engineering incident across configs, telemetry, containment, and verification.',
  },
};
