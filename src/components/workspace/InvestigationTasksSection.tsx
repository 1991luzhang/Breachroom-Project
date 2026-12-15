import type { ReactNode } from 'react';
import { ListChecks } from 'lucide-react';

export interface InvestigationTasksSectionProps {
  subtitle?: ReactNode;
  headerActions?: ReactNode;
  children: ReactNode;
}

/**
 * Section 5: Standardized Investigation Tasks container shared across
 * Training Academy and Dynamic Challenge Mode.
 */
export function InvestigationTasksSection({
  subtitle,
  headerActions,
  children,
}: InvestigationTasksSectionProps) {
  return (
    <section
      aria-label="Investigation Tasks"
      data-workspace-section="investigation-tasks"
      className="bg-white dark:bg-slate-900/75 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4 shadow-xs dark:shadow-none"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-0.5 min-w-0">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
            <ListChecks className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
            <span>Investigation Tasks</span>
          </h2>
          {subtitle && (
            <div className="text-xs text-slate-600 dark:text-slate-400">{subtitle}</div>
          )}
        </div>

        {headerActions && <div className="shrink-0">{headerActions}</div>}
      </div>

      <div className="space-y-4">{children}</div>
    </section>
  );
}
