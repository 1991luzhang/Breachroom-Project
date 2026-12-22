import type { MouseEvent } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';

export interface TermsEligibilityViewProps {
  ageConfirmed: boolean;
  onAgeConfirmedChange: (checked: boolean) => void;
  termsAccepted: boolean;
  onTermsAcceptedChange: (checked: boolean) => void;
  onContinue: () => void;
  onOpenTermsOfService: () => void;
  onOpenPrivacyPolicy: () => void;
  accountEmail?: string | null;
  isSubmitting?: boolean;
  errorMessage?: string | null;
  reacceptanceNotice?: string | null;
}

export function TermsEligibilityView({
  ageConfirmed,
  onAgeConfirmedChange,
  termsAccepted,
  onTermsAcceptedChange,
  onContinue,
  onOpenTermsOfService,
  onOpenPrivacyPolicy,
  accountEmail,
  isSubmitting = false,
  errorMessage = null,
  reacceptanceNotice = null,
}: TermsEligibilityViewProps) {
  const canContinue = ageConfirmed && termsAccepted && !isSubmitting;

  const handleLegalClick = (
    event: MouseEvent<HTMLAnchorElement>,
    handler: () => void
  ) => {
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
    event.stopPropagation();
    handler();
  };

  return (
    <section
      data-testid="eligibility-gate-screen"
      aria-labelledby="eligibility-gate-heading"
      className="max-w-xl mx-auto py-4 sm:py-10"
    >
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/75 p-5 sm:p-8 space-y-6 transition-colors">
        <header className="space-y-2.5 border-b border-slate-200 dark:border-slate-800 pb-5">
          <div className="flex items-center gap-2 text-sky-700 dark:text-sky-400">
            <ShieldCheck className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span className="text-xs sm:text-sm font-medium">
              Before You Enter Breachroom
            </span>
          </div>

          <h1
            id="eligibility-gate-heading"
            className="text-2xl sm:text-3xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100 text-balance"
          >
            Terms &amp; Age Eligibility
          </h1>

          <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
            Confirm that you meet the minimum age requirement and agree to the platform terms before opening interactive challenges or the AI Assistant.
          </p>

          {accountEmail && (
            <p
              data-testid="eligibility-account-context"
              className="text-xs text-slate-500 dark:text-slate-400 pt-0.5 break-all"
            >
              Signed in as {accountEmail}
            </p>
          )}
        </header>

        {reacceptanceNotice && (
          <div
            role="status"
            data-testid="eligibility-reacceptance-notice"
            className="rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-amber-900 dark:text-amber-200 leading-relaxed"
          >
            {reacceptanceNotice}
          </div>
        )}

        <div className="space-y-3" role="group" aria-labelledby="eligibility-gate-heading">
          <label
            htmlFor="eligibility-age-checkbox"
            className="flex items-start gap-3.5 min-h-[48px] p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 cursor-pointer transition-colors"
          >
            <input
              id="eligibility-age-checkbox"
              data-testid="eligibility-age-checkbox"
              type="checkbox"
              checked={ageConfirmed}
              disabled={isSubmitting}
              onChange={(event) => onAgeConfirmedChange(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sky-600 focus:ring-2 focus:ring-sky-500 dark:focus:ring-sky-400 focus:ring-offset-0 cursor-pointer accent-sky-600 dark:accent-sky-400"
            />
            <span className="text-sm font-medium text-slate-800 dark:text-slate-100 leading-relaxed select-none">
              I confirm that I am at least 18 years old.
            </span>
          </label>

          <div className="flex items-start gap-3.5 min-h-[48px] p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 hover:border-slate-300 dark:hover:border-slate-700 transition-colors">
            <input
              id="eligibility-terms-checkbox"
              data-testid="eligibility-terms-checkbox"
              type="checkbox"
              checked={termsAccepted}
              disabled={isSubmitting}
              aria-label="I agree to the Terms of Use and acknowledge the Privacy Policy."
              onChange={(event) => onTermsAcceptedChange(event.target.checked)}
              className="mt-0.5 h-5 w-5 shrink-0 rounded border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-sky-600 focus:ring-2 focus:ring-sky-500 dark:focus:ring-sky-400 focus:ring-offset-0 cursor-pointer accent-sky-600 dark:accent-sky-400"
            />
            <span className="text-sm font-medium text-slate-800 dark:text-slate-100 leading-relaxed">
              <label htmlFor="eligibility-terms-checkbox" className="cursor-pointer select-none">
                I agree to the{' '}
              </label>
              <a
                href="/terms-of-service"
                data-testid="eligibility-terms-link"
                onClick={(event) => handleLegalClick(event, onOpenTermsOfService)}
                className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-0.5 transition-colors"
              >
                Terms of Use
              </a>
              <label htmlFor="eligibility-terms-checkbox" className="cursor-pointer select-none">
                {' '}and acknowledge the{' '}
              </label>
              <a
                href="/privacy-policy"
                data-testid="eligibility-privacy-link"
                onClick={(event) => handleLegalClick(event, onOpenPrivacyPolicy)}
                className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-0.5 transition-colors"
              >
                Privacy Policy
              </a>
              <label htmlFor="eligibility-terms-checkbox" className="cursor-pointer select-none">
                .
              </label>
            </span>
          </div>
        </div>

        {errorMessage && (
          <div
            role="alert"
            data-testid="eligibility-submit-error"
            className="rounded-lg border border-rose-300 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-3.5 py-2.5 text-xs sm:text-sm text-rose-800 dark:text-rose-200 leading-relaxed"
          >
            {errorMessage}
          </div>
        )}

        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
          {accountEmail
            ? 'Your confirmation and the accepted policy versions are saved to your account so you will not be asked again unless the Terms of Use or Privacy Policy are updated. You can review legal documents, contact support, switch themes, or sign out before continuing.'
            : 'For guests, your confirmation is verified by the server for this browser session (up to 24 hours). Signed-in accounts save acceptance for the current policy versions. You can review legal documents, contact support, switch themes, or sign in before continuing.'}
        </p>

        <div className="pt-1 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <button
            type="button"
            data-testid="eligibility-continue-btn"
            disabled={!canContinue}
            onClick={onContinue}
            className="w-full sm:w-auto min-h-[44px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-lg bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 disabled:cursor-not-allowed text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400"
          >
            <span>{isSubmitting ? 'Saving confirmation...' : 'Continue'}</span>
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
