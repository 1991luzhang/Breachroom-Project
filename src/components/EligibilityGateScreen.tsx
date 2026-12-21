import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  HelpCircle,
  Loader2,
  LogIn,
  LogOut,
  Moon,
  Scale,
  Shield,
  Sun,
  X,
} from 'lucide-react';
import {
  ELIGIBILITY_CONFIRMATION_LABEL,
  ELIGIBILITY_POLICY_VERSION,
} from '../../shared/eligibility';
import { FEEDBACK_CONTACT_EMAIL } from '../../shared/feedback';

interface EligibilityGateScreenProps {
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  userEmail: string | null;
  userDisplayName: string | null;
  isAuthenticated: boolean;
  checking: boolean;
  submitting: boolean;
  error: string | null;
  onConfirm: () => Promise<void> | void;
  onRetryCheck: () => void;
  onOpenSignIn: () => void;
  onSignOut: () => void;
  onOpenSupport: () => void;
}

export function EligibilityGateScreen({
  theme,
  onToggleTheme,
  userEmail,
  userDisplayName,
  isAuthenticated,
  checking,
  submitting,
  error,
  onConfirm,
  onRetryCheck,
  onOpenSignIn,
  onSignOut,
  onOpenSupport,
}: EligibilityGateScreenProps) {
  const [confirmedChecked, setConfirmedChecked] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmedChecked || submitting || checking) return;
    await onConfirm();
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Minimal Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-800/80 bg-white/95 dark:bg-slate-950/95 backdrop-blur">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 border border-sky-500/35 flex items-center justify-center shrink-0">
              <Shield className="w-4 h-4 text-sky-600 dark:text-sky-400" aria-hidden="true" />
            </div>
            <div className="leading-none">
              <span className="font-display font-bold tracking-tight text-slate-950 dark:text-white text-base">
                BREACHROOM
              </span>
              <span className="hidden sm:inline-block ml-2 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Cybersecurity Training Platform
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Moon className="w-4 h-4" aria-hidden="true" />
              )}
            </button>

            {isAuthenticated ? (
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign Out</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onOpenSignIn}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-900 transition-colors cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Sign In</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Confirmation Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-10 sm:py-16">
        <div
          className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/90 shadow-lg shadow-slate-950/5 dark:shadow-black/40 p-6 sm:p-8 space-y-6"
          data-testid="eligibility-gate-card"
        >
          <div className="space-y-2.5">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-700 dark:text-sky-400">
              <Shield className="w-4 h-4" aria-hidden="true" />
              <span>Age Eligibility Verification (18+)</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-display font-bold tracking-tight text-slate-950 dark:text-white">
              Confirm You Are 18 or Older
            </h1>
            <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              Breachroom’s interactive cybersecurity training labs and AI-assisted features are
              restricted to users aged 18 or older. Please confirm your eligibility to continue.
            </p>
          </div>

          {isAuthenticated && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-4 py-3 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
              <p className="font-semibold text-slate-900 dark:text-slate-100">
                Signed in as {userDisplayName || userEmail || 'Account User'}
              </p>
              <p>
                Confirming eligibility saves your confirmation to this account and preserves all
                existing progress.
              </p>
            </div>
          )}

          {checking ? (
            <div className="py-8 flex flex-col items-center justify-center gap-3 text-sm text-slate-600 dark:text-slate-300">
              <Loader2 className="w-5 h-5 animate-spin text-sky-500" aria-hidden="true" />
              <span>Verifying eligibility status...</span>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {error && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-300 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 px-4 py-3 text-xs text-rose-800 dark:text-rose-200 flex items-start justify-between gap-3"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                  <button
                    type="button"
                    onClick={onRetryCheck}
                    className="shrink-0 font-semibold underline hover:no-underline cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              )}

              <label
                htmlFor="eligibility-confirm-checkbox"
                className="flex items-start gap-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-950/60 p-4 cursor-pointer hover:border-sky-500/60 transition-colors"
              >
                <input
                  id="eligibility-confirm-checkbox"
                  type="checkbox"
                  checked={confirmedChecked}
                  onChange={(e) => setConfirmedChecked(e.target.checked)}
                  disabled={submitting}
                  className="mt-0.5 h-4 w-4 rounded border-slate-400 dark:border-slate-600 text-sky-600 focus:ring-2 focus:ring-sky-500 cursor-pointer shrink-0"
                />
                <span className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                  {ELIGIBILITY_CONFIRMATION_LABEL}
                </span>
              </label>

              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                We store only your eligibility confirmation, confirmation timestamp, and policy
                version ({ELIGIBILITY_POLICY_VERSION}). We do not collect dates of birth or
                government identity documents.
              </p>

              <button
                type="submit"
                disabled={!confirmedChecked || submitting}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold transition-colors bg-sky-600 hover:bg-sky-500 text-white disabled:bg-slate-200 disabled:text-slate-500 dark:disabled:bg-slate-800 dark:disabled:text-slate-500 disabled:cursor-not-allowed cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                    <span>Confirming...</span>
                  </>
                ) : (
                  <>
                    <span>Continue</span>
                    <ArrowRight className="w-4 h-4" aria-hidden="true" />
                  </>
                )}
              </button>
            </form>
          )}

          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
            <button
              type="button"
              onClick={() => setLegalModalOpen(true)}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
            >
              <Scale className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Legal &amp; Privacy Information</span>
            </button>

            <button
              type="button"
              onClick={onOpenSupport}
              className="inline-flex items-center gap-1.5 font-medium text-slate-600 dark:text-slate-300 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer"
            >
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Contact Support</span>
            </button>
          </div>
        </div>
      </main>

      {/* Public Legal & Privacy Information Modal (accessible without confirming eligibility) */}
      {legalModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="eligibility-legal-title"
          onClick={() => setLegalModalOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="eligibility-legal-title"
                  className="text-lg font-display font-bold text-slate-950 dark:text-white"
                >
                  Legal &amp; Privacy Summary
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Policy version {ELIGIBILITY_POLICY_VERSION}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLegalModalOpen(false)}
                aria-label="Close legal information"
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="space-y-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
              <div>
                <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  18+ Age Eligibility
                </h3>
                <p>
                  Breachroom’s gameplay modes and AI Assistant are limited to users aged 18 or
                  older. We store only your confirmation status, confirmation timestamp, and policy
                  version—never dates of birth or identity documents.
                </p>
              </div>

              <div>
                <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  AI Processing Disclosure
                </h3>
                <p>
                  Optional AI Assistant conversations and dynamic scenario generation are processed
                  by Google Gemini. Do not submit personal information, passwords, confidential
                  company data, or real network configurations.
                </p>
              </div>

              <div>
                <h3 className="font-semibold text-slate-900 dark:text-slate-100 mb-1">
                  Support &amp; Inquiries
                </h3>
                <p>
                  For privacy questions or support requests, contact{' '}
                  <a
                    href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                    className="font-medium text-sky-600 dark:text-sky-400 underline hover:no-underline"
                  >
                    {FEEDBACK_CONTACT_EMAIL}
                  </a>{' '}
                  or use the Contact Support form without confirming age eligibility.
                </p>
              </div>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                onClick={() => setLegalModalOpen(false)}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
