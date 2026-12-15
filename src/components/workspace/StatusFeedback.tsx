import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, Loader2 } from 'lucide-react';

export type StatusTone = 'error' | 'warning' | 'success' | 'info' | 'neutral';

const TONE_CLASSES: Record<
  StatusTone,
  { container: string; iconClass: string; titleClass: string; bodyClass: string }
> = {
  error: {
    container:
      'bg-rose-50 dark:bg-rose-950/35 border-rose-200 dark:border-rose-800/80 text-rose-900 dark:text-rose-100',
    iconClass: 'text-rose-600 dark:text-rose-400',
    titleClass: 'text-rose-900 dark:text-rose-100',
    bodyClass: 'text-rose-800 dark:text-rose-200/90',
  },
  warning: {
    container:
      'bg-amber-50 dark:bg-amber-950/25 border-amber-300 dark:border-amber-700/60 text-amber-950 dark:text-amber-100',
    iconClass: 'text-amber-600 dark:text-amber-400',
    titleClass: 'text-amber-950 dark:text-amber-200',
    bodyClass: 'text-amber-900 dark:text-amber-100/90',
  },
  success: {
    container:
      'bg-emerald-50 dark:bg-emerald-950/25 border-emerald-200 dark:border-emerald-800/60 text-emerald-950 dark:text-emerald-100',
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    titleClass: 'text-emerald-950 dark:text-emerald-200',
    bodyClass: 'text-emerald-800 dark:text-emerald-200/90',
  },
  info: {
    container:
      'bg-sky-50 dark:bg-sky-950/25 border-sky-200 dark:border-sky-800/60 text-sky-950 dark:text-sky-100',
    iconClass: 'text-sky-600 dark:text-sky-400',
    titleClass: 'text-sky-950 dark:text-sky-200',
    bodyClass: 'text-sky-900 dark:text-sky-100/90',
  },
  neutral: {
    container:
      'bg-white dark:bg-slate-900/60 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300',
    iconClass: 'text-slate-500 dark:text-slate-400',
    titleClass: 'text-slate-900 dark:text-slate-100',
    bodyClass: 'text-slate-700 dark:text-slate-300',
  },
};

export interface StatusBannerProps {
  tone?: StatusTone;
  title?: string;
  children: ReactNode;
  actions?: ReactNode;
  icon?: ReactNode | null;
  role?: 'alert' | 'status' | 'region';
  ariaLabel?: string;
  className?: string;
}

export function StatusBanner({
  tone = 'info',
  title,
  children,
  actions,
  icon,
  role,
  ariaLabel,
  className = '',
}: StatusBannerProps) {
  const styles = TONE_CLASSES[tone];
  const resolvedRole = role ?? (tone === 'error' ? 'alert' : 'status');
  const renderedIcon =
    icon === null ? null : icon !== undefined ? (
      icon
    ) : tone === 'error' || tone === 'warning' ? (
      <AlertTriangle className={`w-4 h-4 shrink-0 mt-0.5 ${styles.iconClass}`} aria-hidden="true" />
    ) : tone === 'success' ? (
      <CheckCircle2 className={`w-4 h-4 shrink-0 mt-0.5 ${styles.iconClass}`} aria-hidden="true" />
    ) : (
      <Info className={`w-4 h-4 shrink-0 mt-0.5 ${styles.iconClass}`} aria-hidden="true" />
    );

  return (
    <div
      role={resolvedRole}
      aria-label={ariaLabel}
      className={`rounded-xl border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs ${styles.container} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0">
        {renderedIcon}
        <div className="space-y-0.5 min-w-0">
          {title && <p className={`text-sm font-semibold ${styles.titleClass}`}>{title}</p>}
          <div className={`leading-relaxed ${styles.bodyClass}`}>{children}</div>
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 shrink-0">{actions}</div>}
    </div>
  );
}

export interface LoadingStateCardProps {
  title: string;
  description?: string;
  compact?: boolean;
}

export function LoadingStateCard({
  title,
  description,
  compact = false,
}: LoadingStateCardProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl text-center space-y-2.5 shadow-xs dark:shadow-none ${
        compact ? 'p-8' : 'max-w-lg mx-auto my-12 p-8'
      }`}
    >
      <Loader2 className="w-6 h-6 text-sky-600 dark:text-sky-400 animate-spin mx-auto" aria-hidden="true" />
      <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</p>
      {description && <p className="text-xs text-slate-600 dark:text-slate-400">{description}</p>}
    </div>
  );
}

export interface EmptyStateCardProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyStateCard({
  icon,
  title,
  description,
  action,
}: EmptyStateCardProps) {
  return (
    <div className="bg-white dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center space-y-3 shadow-xs dark:shadow-none">
      {icon && <div className="flex justify-center">{icon}</div>}
      <div className="space-y-1 max-w-md mx-auto">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-200">{title}</p>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{description}</p>
      </div>
      {action && <div className="pt-1 flex justify-center">{action}</div>}
    </div>
  );
}
