import { Bug, Lightbulb, Mail, MessageSquare } from 'lucide-react';
import { FEEDBACK_CONTACT_EMAIL } from '../../shared/feedback';

interface GlobalFooterProps {
  onReportBug: () => void;
  onRequestFeature: () => void;
  onShareFeedback?: () => void;
  onOpenPrivacyPolicy?: () => void;
  onOpenTermsOfService?: () => void;
  hasMobileBottomBar?: boolean;
}

export function GlobalFooter({
  onReportBug,
  onRequestFeature,
  onShareFeedback,
  onOpenPrivacyPolicy,
  onOpenTermsOfService,
  hasMobileBottomBar = false,
}: GlobalFooterProps) {
  return (
    <footer
      aria-label="Global contact and feedback"
      className={`border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#0B1120] mt-8 transition-colors ${
        hasMobileBottomBar
          ? 'pt-4 pb-[max(10rem,calc(env(safe-area-inset-bottom)+9rem))] lg:py-4'
          : 'py-4'
      }`}
    >
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 lg:px-8 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-x-4 sm:gap-y-1 min-w-0">
          <span className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Breachroom · Interactive Cybersecurity &amp; Network Defense Platform
          </span>
          <span className="hidden sm:inline text-slate-300 dark:text-slate-700" aria-hidden="true">
            |
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-500">Contact Us:</span>
              <a
                href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                className="inline-flex items-center gap-1.5 text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-1 py-0.5 transition-colors"
              >
                <Mail className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{FEEDBACK_CONTACT_EMAIL}</span>
              </a>
            </div>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              |
            </span>
            <a
              href="/privacy-policy"
              data-testid="privacy-policy-link"
              onClick={(event) => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                ) {
                  return;
                }
                event.preventDefault();
                onOpenPrivacyPolicy?.();
              }}
              className="inline-flex items-center text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-1 py-0.5 whitespace-nowrap transition-colors"
            >
              Privacy Policy
            </a>
            <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
              |
            </span>
            <a
              href="/terms-of-service"
              data-testid="terms-of-service-link"
              onClick={(event) => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                ) {
                  return;
                }
                event.preventDefault();
                onOpenTermsOfService?.();
              }}
              className="inline-flex items-center text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-1 py-0.5 whitespace-nowrap transition-colors"
            >
              Terms of Service
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onShareFeedback?.()}
            className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400"
          >
            <MessageSquare className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Share Feedback</span>
          </button>

          <button
            type="button"
            onClick={onReportBug}
            className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400"
          >
            <Bug className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" aria-hidden="true" />
            <span>Report a Bug</span>
          </button>

          <button
            type="button"
            onClick={onRequestFeature}
            className="min-h-[40px] sm:min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 hover:border-slate-400 dark:hover:border-slate-600 text-xs font-medium text-slate-800 dark:text-slate-200 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400"
          >
            <Lightbulb className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
            <span>Request a Feature</span>
          </button>
        </div>
      </div>
    </footer>
  );
}
