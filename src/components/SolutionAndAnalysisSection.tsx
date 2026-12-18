import { ArrowUpRight, BookOpen, ChevronDown, Info } from 'lucide-react';
import type {
  AcademyChallengePublic,
  AcademySolutionBreakdown,
} from '../../shared/academy';
import type {
  DynamicChallengePublic,
  DynamicEvidenceItem,
  DynamicSolutionBreakdown,
  RoomDefinition,
  SupportingEvidenceItem,
  UnifiedSolutionAnalysis,
} from '../types/game';

const LEADING_STEP_NUMBER_RE = /^(?:(?:step|phase|item)\s+\d+[\s.:)\-—–]+|\d+[.)]\s+|[-*•]\s+)/i;
const RAW_EVIDENCE_ID_PREFIX_RE = /^(?:\[|\()?(ev-\d+)(?:\]|\))?[\s:\-—–]+/i;
const INLINE_RAW_EVIDENCE_ID_RE = /(?:\[|\()?(ev-\d+)(?:\]|\))?/gi;
const IMPERATIVE_REMEDIATION_START_RE =
  /^(?:block|disable|enable|configure|enforce|rotate|revoke|patch|upgrade|remove|delete|isolate|quarantine|restrict|require|implement|apply|deploy|reset|terminate|kill|drop|deny|add|set|update|harden|migrate|replace|reissue|invalidate|clear|flush|drain|re-?enable|lock)\b/i;
const CAUSAL_ROOT_CAUSE_SIGNAL_RE =
  /\b(?:because|caused by|due to|resulted from|stem(?:s|med)? from|misconfigur\w*|vulnerab\w*|defect|flaw|weakness|exposed|unauthenticated|missing|lacked|lack of|failed to|did not|without|allowed|permitted|enabled|bypassed|trusted|accepted|over-?permissive|compromised|leaked|stale|expired|poisoned|spoofed|injected|reused|hardcoded|default)\b/i;

function normalizeKey(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function stripLeadingStepNumber(value: string): string {
  let out = value.trim();
  for (let i = 0; i < 3; i += 1) {
    const stripped = out.replace(LEADING_STEP_NUMBER_RE, '').trim();
    if (stripped === out) break;
    out = stripped;
  }
  return out;
}

function buildEvidenceLabelMap(
  evidence: ReadonlyArray<Pick<DynamicEvidenceItem, 'id' | 'label'>>
): Map<string, string> {
  const map = new Map<string, string>();
  for (const item of evidence) {
    if (item.id && item.label) {
      map.set(item.id.trim().toLowerCase(), item.label.trim());
    }
  }
  return map;
}

export function replaceRawEvidenceIds(
  text: string,
  evidenceMap: Map<string, string>
): string {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed
    .replace(INLINE_RAW_EVIDENCE_ID_RE, (fullMatch, id: string) => {
      const resolved = evidenceMap.get(id.toLowerCase());
      if (resolved) {
        return resolved;
      }
      // Never leave standalone raw ev-N tokens when the ID cannot be resolved
      return fullMatch.startsWith('(') || fullMatch.startsWith('[') ? '' : 'artifact';
    })
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,.;:])/g, '$1')
    .trim();
}

function looksLikeRemediationInsteadOfRootCause(text: string): boolean {
  const cleaned = text.trim();
  if (!cleaned) return true;
  return IMPERATIVE_REMEDIATION_START_RE.test(cleaned) && !CAUSAL_ROOT_CAUSE_SIGNAL_RE.test(cleaned);
}

function dedupeCleanList(
  items: string[] | undefined,
  seen: Set<string>,
  evidenceMap?: Map<string, string>
): string[] {
  if (!Array.isArray(items) || items.length === 0) return [];
  const out: string[] = [];
  for (const raw of items) {
    if (typeof raw !== 'string') continue;
    const cleaned = stripLeadingStepNumber(
      evidenceMap ? replaceRawEvidenceIds(raw, evidenceMap) : raw.trim()
    );
    if (!cleaned) continue;
    const key = normalizeKey(cleaned);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(cleaned);
  }
  return out;
}

function dedupeSupportingEvidence(
  items: SupportingEvidenceItem[],
  seen: Set<string>
): SupportingEvidenceItem[] {
  const out: SupportingEvidenceItem[] = [];
  for (const item of items) {
    const artifactLabel = item.artifactLabel.trim();
    const finding = item.finding.trim();
    const supportsConclusion = item.supportsConclusion?.trim() || undefined;
    if (!artifactLabel || !finding) continue;
    const key = normalizeKey(`${artifactLabel} ${finding}`);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      ...(item.artifactId ? { artifactId: item.artifactId } : {}),
      artifactLabel,
      finding,
      ...(supportsConclusion ? { supportsConclusion } : {}),
    });
  }
  return out;
}

function matchEvidenceItem(
  evidence: ReadonlyArray<Pick<DynamicEvidenceItem, 'id' | 'label'>>,
  candidateId?: string,
  candidateLabel?: string
): Pick<DynamicEvidenceItem, 'id' | 'label'> | undefined {
  if (candidateId) {
    const byId = evidence.find(
      (ev) => ev.id.trim().toLowerCase() === candidateId.trim().toLowerCase()
    );
    if (byId) return byId;
  }
  if (candidateLabel) {
    const normLabel = normalizeKey(candidateLabel);
    if (normLabel) {
      const exact = evidence.find((ev) => normalizeKey(ev.label) === normLabel);
      if (exact) return exact;
      const partial = evidence.find((ev) => {
        const evNorm = normalizeKey(ev.label);
        return evNorm.length >= 4 && (normLabel.includes(evNorm) || evNorm.includes(normLabel));
      });
      if (partial) return partial;
    }
  }
  return undefined;
}

function parseLegacyKeyEvidenceLine(
  rawLine: string,
  evidence: ReadonlyArray<Pick<DynamicEvidenceItem, 'id' | 'label'>>,
  evidenceMap: Map<string, string>
): SupportingEvidenceItem | null {
  let working = stripLeadingStepNumber(rawLine);
  if (!working) return null;

  let matchedEvidence: Pick<DynamicEvidenceItem, 'id' | 'label'> | undefined;

  // Strip leading "ev-1:" / "[ev-2]" prefixes and resolve to human-readable label
  const prefixMatch = working.match(RAW_EVIDENCE_ID_PREFIX_RE);
  if (prefixMatch) {
    matchedEvidence = matchEvidenceItem(evidence, prefixMatch[1]);
    working = working.slice(prefixMatch[0].length).trim();
  }

  // Try matching any known evidence label at the start or inside the string
  if (!matchedEvidence) {
    for (const ev of evidence) {
      const escaped = ev.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const leadingLabelRe = new RegExp(`^${escaped}(?:\\s*[:\\-—–]\\s*|\\s+)`, 'i');
      if (leadingLabelRe.test(working)) {
        matchedEvidence = ev;
        const remainder = working.replace(leadingLabelRe, '').trim();
        if (remainder.length > 0) {
          working = remainder;
        }
        break;
      }
    }
  }

  if (!matchedEvidence) {
    for (const ev of evidence) {
      if (ev.label.length >= 4 && working.toLowerCase().includes(ev.label.toLowerCase())) {
        matchedEvidence = ev;
        break;
      }
    }
  }

  const cleanedFinding = replaceRawEvidenceIds(working, evidenceMap);
  if (!cleanedFinding) return null;

  if (matchedEvidence) {
    // Avoid duplicating the artifact label right at the start of the finding
    const escapedLabel = matchedEvidence.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const withoutDupPrefix = cleanedFinding
      .replace(new RegExp(`^${escapedLabel}\\s*[:\\-—–]\\s*`, 'i'), '')
      .trim();
    return {
      artifactId: matchedEvidence.id,
      artifactLabel: matchedEvidence.label,
      finding: withoutDupPrefix || cleanedFinding,
    };
  }

  // Fallback split on "Artifact Name: finding" if the prefix looks like a short artifact title
  const colonIdx = cleanedFinding.indexOf(':');
  if (colonIdx > 2 && colonIdx <= 60) {
    const left = cleanedFinding.slice(0, colonIdx).trim();
    const right = cleanedFinding.slice(colonIdx + 1).trim();
    if (left && right && !/^ev-\d+$/i.test(left)) {
      return {
        artifactLabel: left,
        finding: right,
      };
    }
  }

  return {
    artifactLabel: 'Observed evidence',
    finding: cleanedFinding,
  };
}

/**
 * Normalizes a Campaign room's Solution & Analysis into the canonical 9-section
 * structure while deduplicating overlapping entries and stripping duplicate numbering.
 */
export function buildCampaignSolutionAnalysis(room: RoomDefinition): UnifiedSolutionAnalysis {
  const src = room.solutionAnalysis;
  const seen = new Set<string>();

  const incidentSummary = src.incidentSummary.trim();
  const rootCause = src.rootCause ? src.rootCause.trim() : null;
  if (incidentSummary) seen.add(normalizeKey(incidentSummary));
  if (rootCause) seen.add(normalizeKey(rootCause));

  const supportingEvidence = dedupeSupportingEvidence(src.supportingEvidence, seen);
  const stepByStepSolution = dedupeCleanList(src.stepByStepSolution, seen);
  const containment = dedupeCleanList(src.containment, seen);
  const remediation = dedupeCleanList(src.remediation, seen);
  const recovery = dedupeCleanList(src.recovery, seen);
  const verification = dedupeCleanList(src.verification, seen);
  const keyTakeaways = dedupeCleanList(src.keyTakeaways, seen);

  return {
    mitreId: src.mitreId ?? room.threatIntel.mitreId,
    actorPattern: src.actorPattern ?? room.threatIntel.actorPattern,
    incidentSummary,
    rootCause,
    supportingEvidence,
    stepByStepSolution,
    containment,
    remediation,
    ...(recovery.length > 0 ? { recovery } : {}),
    verification,
    keyTakeaways,
  };
}

/**
 * Normalizes a Dynamic Challenge's unlocked solution breakdown into the canonical
 * 9-section Solution & Analysis structure.
 *
 * Semantic guarantees:
 * - Never substitutes remediation instructions (`correctSolution`) into `rootCause`.
 * - Never fabricates missing `rootCause` or generic `verification` boilerplate for legacy records.
 * - Never exposes raw internal evidence IDs (`ev-1`, `ev-2`, ...) in user-facing labels or text.
 * - Resolves clickable `artifactId` links to the challenge's evidence artifacts wherever possible.
 */
export function buildDynamicSolutionAnalysis(
  challenge: Pick<
    DynamicChallengePublic,
    'title' | 'domain' | 'difficulty' | 'briefing' | 'objective' | 'environment' | 'severity' | 'evidence'
  >,
  breakdown: DynamicSolutionBreakdown
): UnifiedSolutionAnalysis {
  const seen = new Set<string>();
  const evidenceMap = buildEvidenceLabelMap(challenge.evidence);

  // 1. Incident summary
  const rawIncidentSummary =
    breakdown.incidentSummary?.trim() ||
    challenge.briefing?.trim() ||
    `${challenge.title} (${challenge.domain}, ${challenge.difficulty}).`;
  const incidentSummary = replaceRawEvidenceIds(rawIncidentSummary, evidenceMap);
  if (incidentSummary) seen.add(normalizeKey(incidentSummary));

  // 2. Root cause (strictly causal — NEVER fall back to correctSolution)
  const rawRootCause =
    typeof breakdown.rootCause === 'string' && breakdown.rootCause.trim().length > 0
      ? replaceRawEvidenceIds(breakdown.rootCause.trim(), evidenceMap)
      : null;
  const rootCause =
    rawRootCause && !looksLikeRemediationInsteadOfRootCause(rawRootCause)
      ? rawRootCause
      : null;
  if (rootCause) seen.add(normalizeKey(rootCause));

  const legacyReferenceSolution =
    rootCause === null
      ? replaceRawEvidenceIds(
          breakdown.legacyReferenceSolution?.trim() || breakdown.correctSolution?.trim() || '',
          evidenceMap
        ) || null
      : null;

  const legacyDataNotice =
    rootCause === null
      ? breakdown.legacyDataNotice?.trim() ||
        'This saved challenge predates structured root cause analysis. The original reference solution is preserved below without inventing missing causal details.'
      : null;

  // 3. Supporting evidence (structured clickable items with human-readable artifact labels)
  const rawSupportingEvidence: SupportingEvidenceItem[] = [];
  if (Array.isArray(breakdown.supportingEvidence) && breakdown.supportingEvidence.length > 0) {
    for (const item of breakdown.supportingEvidence) {
      const matched = matchEvidenceItem(challenge.evidence, item.evidenceId, item.artifactLabel);
      const rawLabel = matched?.label || replaceRawEvidenceIds(item.artifactLabel || '', evidenceMap);
      const safeLabel =
        rawLabel && !/^ev-\d+$/i.test(rawLabel) ? rawLabel : 'Observed evidence';
      const finding = replaceRawEvidenceIds(item.finding || '', evidenceMap);
      const supportsConclusion = item.supportsConclusion
        ? replaceRawEvidenceIds(item.supportsConclusion, evidenceMap)
        : undefined;
      if (!finding) continue;
      rawSupportingEvidence.push({
        ...(matched?.id ? { artifactId: matched.id } : {}),
        artifactLabel: safeLabel,
        finding,
        ...(supportsConclusion ? { supportsConclusion } : {}),
      });
    }
  } else if (Array.isArray(breakdown.keyEvidence) && breakdown.keyEvidence.length > 0) {
    for (const line of breakdown.keyEvidence) {
      const parsed = parseLegacyKeyEvidenceLine(line, challenge.evidence, evidenceMap);
      if (parsed) {
        rawSupportingEvidence.push(parsed);
      }
    }
  }
  const supportingEvidence = dedupeSupportingEvidence(rawSupportingEvidence, seen);

  // 4. Step-by-step solution (logical investigation workflow only)
  const stepByStepSolution = dedupeCleanList(
    breakdown.stepByStepExplanation,
    seen,
    evidenceMap
  );

  // 5. Containment
  const containment = dedupeCleanList(breakdown.containmentSteps, seen, evidenceMap);

  // 6. Remediation
  const remediationSource =
    Array.isArray(breakdown.remediationSteps) && breakdown.remediationSteps.length > 0
      ? breakdown.remediationSteps
      : breakdown.defensiveRecommendations;
  const remediation = dedupeCleanList(remediationSource, seen, evidenceMap);

  // 7. Recovery (only when applicable / non-empty)
  const recovery = dedupeCleanList(breakdown.recoverySteps, seen, evidenceMap);

  // 8. Verification (never fabricate generic boilerplate if absent on legacy records)
  const verification = dedupeCleanList(breakdown.verificationSteps, seen, evidenceMap);

  // 9. Key takeaways
  const takeawaySource =
    Array.isArray(breakdown.keyTakeaways) && breakdown.keyTakeaways.length > 0
      ? breakdown.keyTakeaways
      : breakdown.cybersecurityConcepts;
  const keyTakeaways = dedupeCleanList(takeawaySource, seen, evidenceMap);

  const metaParts = [
    challenge.environment,
    challenge.severity ? `${challenge.severity} Severity` : null,
  ].filter((v): v is string => Boolean(v));

  return {
    mitreId: challenge.domain,
    actorPattern: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
    incidentSummary,
    rootCause,
    supportingEvidence,
    stepByStepSolution,
    containment,
    remediation,
    ...(recovery.length > 0 ? { recovery } : {}),
    verification,
    keyTakeaways,
    ...(legacyReferenceSolution ? { legacyReferenceSolution } : {}),
    ...(legacyDataNotice ? { legacyDataNotice } : {}),
  };
}

/**
 * Normalizes a Training Academy unlocked solution into the canonical Solution & Analysis structure.
 */
export function buildAcademySolutionAnalysis(
  challenge: Pick<
    AcademyChallengePublic,
    'topicTitle' | 'difficulty' | 'environment' | 'severity' | 'evidence'
  >,
  breakdown: AcademySolutionBreakdown
): UnifiedSolutionAnalysis {
  const seen = new Set<string>();
  const evidenceMap = buildEvidenceLabelMap(challenge.evidence);

  const incidentSummary = replaceRawEvidenceIds(breakdown.incidentSummary, evidenceMap);
  if (incidentSummary) seen.add(normalizeKey(incidentSummary));

  const rootCause = replaceRawEvidenceIds(breakdown.rootCause, evidenceMap) || null;
  if (rootCause) seen.add(normalizeKey(rootCause));

  const rawSupporting: SupportingEvidenceItem[] = breakdown.supportingEvidence.map((item) => {
    const matched = matchEvidenceItem(challenge.evidence, item.artifactId, item.artifactLabel);
    return {
      ...(matched?.id ? { artifactId: matched.id } : item.artifactId ? { artifactId: item.artifactId } : {}),
      artifactLabel: matched?.label || item.artifactLabel,
      finding: replaceRawEvidenceIds(item.finding, evidenceMap),
      ...(item.supportsConclusion
        ? { supportsConclusion: replaceRawEvidenceIds(item.supportsConclusion, evidenceMap) }
        : {}),
    };
  });
  const supportingEvidence = dedupeSupportingEvidence(rawSupporting, seen);

  return {
    mitreId: breakdown.mitreTechniques?.[0] ?? challenge.topicTitle,
    actorPattern: `${challenge.environment} · ${challenge.severity} Severity`,
    incidentSummary,
    rootCause,
    supportingEvidence,
    stepByStepSolution: dedupeCleanList(breakdown.stepByStepWalkthrough, seen, evidenceMap),
    containment: dedupeCleanList(breakdown.containmentSteps, seen, evidenceMap),
    remediation: dedupeCleanList(breakdown.remediationSteps, seen, evidenceMap),
    verification: dedupeCleanList(breakdown.verificationSteps, seen, evidenceMap),
    keyTakeaways: dedupeCleanList(breakdown.keyTakeaways, seen, evidenceMap),
    mitreTechniques: breakdown.mitreTechniques,
    references: breakdown.references,
  };
}

export interface CanonicalAnswerEntry {
  id: string;
  label: string;
  answer: string;
}

export interface OptionExplanationGroup {
  fieldId: string;
  fieldLabel: string;
  options: Array<{
    optionId: string;
    label: string;
    correct: boolean;
    explanation: string;
  }>;
}

export interface SolutionAndAnalysisSectionProps {
  analysis: UnifiedSolutionAnalysis;
  /**
   * "standalone" renders its own outer border/surface (Campaign completion view).
   * "embedded" renders flush inside an existing hairline divider container (Dynamic evaluation view).
   */
  variant?: 'standalone' | 'embedded';
  defaultOpen?: boolean;
  /**
   * Optional canonical answers key (used by Training Academy structured tasks).
   */
  canonicalAnswers?: CanonicalAnswerEntry[];
  /**
   * Optional option-by-option explanations (used by Training Academy unlocked solutions
   * to explain why every correct and incorrect option is right or wrong).
   */
  optionExplanations?: OptionExplanationGroup[];
  /**
   * Optional handler invoked when the user clicks a supporting evidence artifact reference
   * to jump directly to that artifact in the Evidence Explorer.
   */
  onSelectEvidence?: (artifactId: string) => void;
}

/**
 * Unified post-unlock "Solution & Analysis" component shared across Campaign Mode,
 * Training Academy, and Dynamic Challenge Mode. Renders the canonical 9-section structure:
 * 1. Incident summary
 * 2. Root cause
 * 3. Supporting evidence
 * 4. Step-by-step solution
 * 5. Containment
 * 6. Remediation
 * 7. Recovery (when applicable)
 * 8. Verification
 * 9. Key takeaways
 */
export function SolutionAndAnalysisSection({
  analysis,
  variant = 'standalone',
  defaultOpen = true,
  canonicalAnswers,
  optionExplanations,
  onSelectEvidence,
}: SolutionAndAnalysisSectionProps) {
  const wrapperClass =
    variant === 'standalone'
      ? 'bg-slate-50 dark:bg-slate-950/75 border border-emerald-200 dark:border-emerald-800/50 rounded-xl overflow-hidden'
      : '';

  const metadataLabel = [analysis.mitreId, analysis.actorPattern]
    .filter((v): v is string => Boolean(v && v.trim()))
    .join(' · ');

  return (
    <section
      aria-label="Solution & Analysis"
      data-workspace-section="solution-analysis"
      className={wrapperClass}
    >
      <details open={defaultOpen} className="group">
        <summary className="px-4 py-3.5 min-h-[44px] flex items-center justify-between gap-3 cursor-pointer list-none hover:bg-slate-100/80 dark:hover:bg-slate-900/40 transition-colors select-none">
          <div className="min-w-0 flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
              <BookOpen
                className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0"
                aria-hidden="true"
              />
              Solution &amp; Analysis
            </span>
            {metadataLabel && (
              <>
                <span aria-hidden="true" className="text-slate-400 dark:text-slate-600 text-xs">
                  ·
                </span>
                <span className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">
                  {metadataLabel}
                </span>
              </>
            )}
          </div>
          <ChevronDown
            className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform duration-200 group-open:rotate-180"
            aria-hidden="true"
          />
        </summary>

        <div className="px-4 pb-5 pt-1 border-t border-slate-200 dark:border-slate-800/80 divide-y divide-slate-200 dark:divide-slate-800/70">
          {canonicalAnswers && canonicalAnswers.length > 0 && (
            <div className="py-3.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-400">
                Canonical Investigation Answers
              </h4>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                {canonicalAnswers.map((entry) => (
                  <div
                    key={`canon-${entry.id}`}
                    className="bg-white dark:bg-slate-900/70 border border-slate-200/80 dark:border-slate-800 rounded-lg px-3 py-2"
                  >
                    <dt className="text-slate-500 dark:text-slate-400 text-[11px]">{entry.label}</dt>
                    <dd className="font-mono text-emerald-700 dark:text-emerald-300 break-words mt-0.5">
                      {entry.answer}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          )}

          {optionExplanations && optionExplanations.length > 0 && (
            <div className="py-3.5 space-y-3" data-testid="academy-option-explanations">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-400">
                Option-by-Option Answer Analysis
              </h4>
              <div className="space-y-3">
                {optionExplanations.map((group) => (
                  <div
                    key={`opt-exp-group-${group.fieldId}`}
                    className="bg-white dark:bg-slate-900/60 border border-slate-200/80 dark:border-slate-800 rounded-lg p-3 space-y-2"
                  >
                    <h5 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {group.fieldLabel}
                    </h5>
                    <ul className="space-y-2 divide-y divide-slate-100 dark:divide-slate-800/70">
                      {group.options.map((opt) => (
                        <li
                          key={`opt-exp-${group.fieldId}-${opt.optionId}`}
                          className="pt-2 first:pt-0 space-y-1 text-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-medium text-slate-900 dark:text-slate-100 leading-snug">
                              {opt.label}
                            </span>
                            <span
                              className={`text-[11px] font-semibold uppercase tracking-wide shrink-0 ${
                                opt.correct
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {opt.correct ? 'Correct' : 'Incorrect'}
                            </span>
                          </div>
                          <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                            {opt.explanation}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 1. Incident summary */}
          {analysis.incidentSummary && (
            <div className="py-3.5 space-y-1.5">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-400">
                Incident summary
              </h4>
              <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                {analysis.incidentSummary}
              </p>
            </div>
          )}

          {/* 2. Root cause */}
          <div className="py-3.5 space-y-2">
            <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-400">
              Root cause
            </h4>
            {analysis.rootCause ? (
              <p className="text-sm text-slate-900 dark:text-slate-100 leading-relaxed whitespace-pre-wrap">
                {analysis.rootCause}
              </p>
            ) : (
              <div className="space-y-2">
                <p className="flex items-start gap-2 text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  <Info
                    className="w-4 h-4 text-slate-500 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>
                    {analysis.legacyDataNotice ||
                      'Root cause analysis was not separately recorded for this saved challenge.'}
                  </span>
                </p>
                {analysis.legacyReferenceSolution && (
                  <div className="pl-3 border-l-2 border-slate-300 dark:border-slate-700 space-y-1">
                    <p className="text-[11px] font-medium uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                      Original reference solution
                    </p>
                    <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
                      {analysis.legacyReferenceSolution}
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* 3. Supporting evidence */}
          {analysis.supportingEvidence.length > 0 && (
            <div className="py-3.5 space-y-2.5">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-amber-700 dark:text-amber-300">
                Supporting evidence
              </h4>
              <ul className="space-y-2.5">
                {analysis.supportingEvidence.map((item, idx) => {
                  const canJump = Boolean(item.artifactId && onSelectEvidence);
                  return (
                    <li
                      key={`ev-${idx}-${item.artifactLabel}`}
                      className="text-xs sm:text-sm leading-relaxed space-y-0.5 pl-3 border-l border-slate-300 dark:border-slate-800"
                    >
                      <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                        {canJump ? (
                          <button
                            type="button"
                            onClick={() => onSelectEvidence?.(item.artifactId!)}
                            className="inline-flex items-center gap-1 font-semibold text-sky-700 dark:text-sky-300 hover:text-sky-800 dark:hover:text-sky-200 underline decoration-sky-500/40 hover:decoration-sky-600 dark:hover:decoration-sky-300 underline-offset-2 transition-colors text-left"
                          >
                            <span>{item.artifactLabel}</span>
                            <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          </button>
                        ) : (
                          <span className="font-semibold text-slate-900 dark:text-slate-100">
                            {item.artifactLabel}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-800 dark:text-slate-200">{item.finding}</p>
                      {item.supportsConclusion && (
                        <p className="text-slate-600 dark:text-slate-400 text-xs leading-relaxed">
                          {item.supportsConclusion}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* 4. Step-by-step solution */}
          {analysis.stepByStepSolution.length > 0 && (
            <div className="py-3.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-300">
                Step-by-step solution
              </h4>
              <ol className="space-y-1.5 text-xs sm:text-sm text-slate-800 dark:text-slate-200 list-decimal pl-5 leading-relaxed">
                {analysis.stepByStepSolution.map((step, idx) => (
                  <li key={`step-${idx}-${step}`}>{step}</li>
                ))}
              </ol>
            </div>
          )}

          {/* 5. Containment */}
          {analysis.containment.length > 0 && (
            <div className="py-3.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-amber-700 dark:text-amber-300">
                Containment
              </h4>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-disc pl-5 leading-relaxed">
                {analysis.containment.map((action, idx) => (
                  <li key={`contain-${idx}-${action}`}>{action}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 6. Remediation */}
          {analysis.remediation.length > 0 && (
            <div className="py-3.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-emerald-700 dark:text-emerald-300">
                Remediation
              </h4>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-disc pl-5 leading-relaxed">
                {analysis.remediation.map((rec, idx) => (
                  <li key={`rem-${idx}-${rec}`}>{rec}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 7. Recovery (rendered only when applicable) */}
          {analysis.recovery && analysis.recovery.length > 0 && (
            <div className="py-3.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-300">
                Recovery
              </h4>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-disc pl-5 leading-relaxed">
                {analysis.recovery.map((step, idx) => (
                  <li key={`recov-${idx}-${step}`}>{step}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 8. Verification */}
          {analysis.verification.length > 0 && (
            <div className="py-3.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-800 dark:text-slate-200">
                Verification
              </h4>
              <ol className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-decimal pl-5 leading-relaxed">
                {analysis.verification.map((step, idx) => (
                  <li key={`ver-${idx}-${step}`}>{step}</li>
                ))}
              </ol>
            </div>
          )}

          {/* 9. Key takeaways */}
          {analysis.keyTakeaways.length > 0 && (
            <div className="pt-3.5 pb-0.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-sky-700 dark:text-sky-300">
                Key takeaways
              </h4>
              <ul className="space-y-1.5 text-xs sm:text-sm text-slate-700 dark:text-slate-300 list-disc pl-5 leading-relaxed">
                {analysis.keyTakeaways.map((item, idx) => (
                  <li key={`takeaway-${idx}-${item}`}>{item}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Optional MITRE & Standards References (Training Academy) */}
          {((analysis.mitreTechniques && analysis.mitreTechniques.length > 0) ||
            (analysis.references && analysis.references.length > 0)) && (
            <div className="pt-3.5 pb-0.5 space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-[0.08em] text-slate-600 dark:text-slate-400">
                Standards &amp; ATT&amp;CK References
              </h4>
              {analysis.mitreTechniques && analysis.mitreTechniques.length > 0 && (
                <p className="text-xs font-mono text-slate-700 dark:text-slate-300">
                  Techniques: {analysis.mitreTechniques.join(' · ')}
                </p>
              )}
              {analysis.references && analysis.references.length > 0 && (
                <ul className="space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-5">
                  {analysis.references.map((ref, idx) => (
                    <li key={`ref-${idx}-${ref.identifier}`}>
                      <span className="font-mono text-sky-700 dark:text-sky-300">
                        {ref.identifier}
                      </span>{' '}
                      — {ref.title}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
