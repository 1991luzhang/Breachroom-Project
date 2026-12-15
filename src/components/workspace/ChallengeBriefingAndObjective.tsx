import { Award, ChevronDown, FileText, Target } from 'lucide-react';

export interface ChallengeBriefingAndObjectiveProps {
  briefing: string;
  objective: string;
  incidentId?: string;
  environment?: string;
  severity?: string;
  estimatedMinutes?: number;
  maxScore?: number;
  learningObjectives?: string[];
}

/**
 * Sections 2 & 3: Incident Briefing followed by Investigation Objective.
 * Uses identical headings, icons, spacing, and typography in both Training Academy
 * and Dynamic Challenge Mode.
 */
export function ChallengeBriefingAndObjective({
  briefing,
  objective,
  incidentId,
  environment,
  severity,
  estimatedMinutes,
  maxScore,
  learningObjectives,
}: ChallengeBriefingAndObjectiveProps) {
  const metadataParts = [
    incidentId,
    environment,
    severity ? `${severity} Severity` : null,
    typeof estimatedMinutes === 'number' ? `~${estimatedMinutes}m` : null,
    typeof maxScore === 'number' ? `Max ${maxScore.toLocaleString()} pts` : null,
  ].filter((v): v is string => Boolean(v));

  return (
    <div className="space-y-4">
      {/* Section 2: Incident Briefing */}
      <section
        aria-label="Incident Briefing"
        data-workspace-section="briefing"
        className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5 shadow-xs dark:shadow-none"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <FileText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>Incident Briefing</span>
          </h2>
          {metadataParts.length > 0 && (
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {metadataParts.join(' · ')}
            </p>
          )}
        </div>
        <p className="text-sm text-slate-700 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
          {briefing}
        </p>
      </section>

      {/* Section 3: Investigation Objective */}
      <section
        aria-label="Investigation Objective"
        data-workspace-section="objective"
        className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5 shadow-xs dark:shadow-none"
      >
        <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
          <Target className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
          <span>Investigation Objective</span>
        </h2>
        <p className="text-sm text-slate-800 dark:text-slate-200 leading-relaxed whitespace-pre-wrap">
          {objective}
        </p>

        {learningObjectives && learningObjectives.length > 0 && (
          <details className="pt-2.5 border-t border-slate-200 dark:border-slate-800/80 group">
            <summary className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer list-none inline-flex items-center gap-1.5 select-none">
              <Award className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" aria-hidden="true" />
              <span>Learning Objectives ({learningObjectives.length})</span>
              <ChevronDown
                className="w-3.5 h-3.5 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <ul className="mt-2 space-y-1 text-xs text-slate-700 dark:text-slate-300 list-disc pl-5 leading-relaxed">
              {learningObjectives.map((item, idx) => (
                <li key={`learning-obj-${idx}`}>{item}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}
