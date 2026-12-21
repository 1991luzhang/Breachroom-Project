import { useEffect, type MouseEvent } from 'react';
import { ArrowLeft, Mail, Shield } from 'lucide-react';
import { FEEDBACK_CONTACT_EMAIL } from '../../shared/feedback';

export interface PrivacyPolicyViewProps {
  onBack: () => void;
  returnLabel?: string;
}

const SECTIONS = [
  { id: 'privacy-policy-overview', label: '1. Scope & Draft Status' },
  { id: 'privacy-policy-accounts', label: '2. Accounts & Authentication' },
  { id: 'privacy-policy-profile', label: '3. Display Names & Callsigns' },
  { id: 'privacy-policy-gameplay', label: '4. Gameplay Progress, Drafts & Feedback' },
  { id: 'privacy-policy-ai-conversations', label: '5. AI Assistant Conversations' },
  { id: 'privacy-policy-storage', label: '6. Browser Storage & Cloud Persistence' },
  { id: 'privacy-policy-gemini', label: '7. Data Sent to Google Gemini' },
  { id: 'privacy-policy-leaderboard', label: '8. Public Leaderboard & Withdrawal' },
  { id: 'privacy-policy-admin', label: '9. Administrative Access' },
  { id: 'privacy-policy-security', label: '10. Security Measures & Limitations' },
  { id: 'privacy-policy-providers', label: '11. Third-Party Service Providers' },
  { id: 'privacy-policy-controls', label: '12. Existing Data Controls & Limitations' },
  { id: 'privacy-policy-contact', label: '13. Privacy Inquiries & Contact' },
] as const;

export function PrivacyPolicyView({
  onBack,
  returnLabel = 'Previous View',
}: PrivacyPolicyViewProps) {
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const rawHash = window.location.hash.replace(/^#/, '');
    if (!rawHash || !SECTIONS.some((section) => section.id === rawHash)) return;
    const target = document.getElementById(rawHash);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior: 'auto', block: 'start' });
    }
  }, []);

  const handleSectionLinkClick = (
    event: MouseEvent<HTMLAnchorElement>,
    sectionId: string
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
    const target = document.getElementById(sectionId);
    if (target && typeof target.scrollIntoView === 'function') {
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      target.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'start',
      });
    }
    if (typeof window !== 'undefined' && window.history?.replaceState) {
      const baseUrl = `${window.location.pathname}${window.location.search}`;
      window.history.replaceState(window.history.state, '', `${baseUrl}#${sectionId}`);
    }
  };

  return (
    <article
      data-testid="privacy-policy-page"
      aria-labelledby="privacy-policy-heading"
      className="max-w-4xl mx-auto pb-8 sm:pb-12"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          data-testid="privacy-policy-back-btn"
          onClick={onBack}
          className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700/80 bg-white dark:bg-slate-900/80 hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-medium text-slate-800 dark:text-slate-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400"
        >
          <ArrowLeft className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <span>Back to {returnLabel}</span>
        </button>

        <p className="text-xs text-slate-600 dark:text-slate-400">
          Draft for Owner Review · Reflects Current Implementation
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-5 sm:p-8 space-y-8 transition-colors">
        <header className="space-y-3 border-b border-slate-200 dark:border-slate-800 pb-6">
          <div className="flex items-center gap-2.5 text-sky-700 dark:text-sky-400">
            <Shield className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span className="text-sm font-medium">Breachroom Privacy Notice</span>
          </div>
          <h1
            id="privacy-policy-heading"
            className="text-2xl sm:text-3xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100 text-balance"
          >
            Privacy Policy
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
            This Privacy Policy describes how Breachroom currently collects, stores, uses, and
            shares information based on the platform’s active technical implementation. It is
            provided as a draft pending owner review and approval prior to formal public
            publication.
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-1">
            <span>Status: Draft pending owner approval</span>
            <span aria-hidden="true">·</span>
            <span>Applies to guests and signed-in accounts</span>
            <span aria-hidden="true">·</span>
            <a
              href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
              className="text-sky-700 dark:text-sky-400 hover:underline font-medium"
            >
              {FEEDBACK_CONTACT_EMAIL}
            </a>
          </div>
        </header>

        <nav
          aria-label="Privacy Policy sections"
          className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 p-4"
        >
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
            Contents
          </h2>
          <ol className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  onClick={(event) => handleSectionLinkClick(event, section.id)}
                  className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 hover:underline underline-offset-2 transition-colors"
                >
                  {section.label}
                </a>
              </li>
            ))}
          </ol>
        </nav>

        <div className="space-y-8 text-sm sm:text-[15px] text-slate-700 dark:text-slate-300 leading-relaxed">
          <section id="privacy-policy-overview" className="space-y-3 scroll-mt-20">
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              1. Scope &amp; Draft Status
            </h2>
            <p>
              Breachroom is an interactive cybersecurity and network defense training application
              offering Campaign Mode, Training Academy, Dynamic Challenge Mode, a Campaign
              Leaderboard, and an AI Assistant. This notice explains what information the
              application currently handles when you visit as a guest or use a signed-in account.
            </p>
            <p>
              Certain legal disclosures—including formal operator or legal entity details, business
              address, effective date, defined data retention schedules, and jurisdiction-specific
              statutory notices—are not yet finalized and remain subject to owner review before
              formal public launch.
            </p>
          </section>

          <section
            id="privacy-policy-accounts"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              2. Account Information &amp; Authentication
            </h2>
            <p>
              You may browse Breachroom and access limited preview content as a guest without
              signing in (including Campaign Room 01, selected free Training Academy challenges,
              and a curated Dynamic Challenge sample). Creating an account unlocks full Campaign
              rooms, all Training Academy challenges, Dynamic Challenge generation and saving,
              cloud progress synchronization, and verified leaderboard participation.
            </p>
            <p>
              Authentication is provided through <strong>Firebase Authentication</strong>. Breachroom
              currently supports:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Google Sign-In:</strong> Authenticates you via a Google OAuth popup and
                provides your Firebase user ID (UID), email address, email verification status, and
                Google profile display name.
              </li>
              <li>
                <strong>Email and Password Authentication:</strong> Allows registration and sign-in
                using an email address and password managed by Firebase Authentication, including
                verification emails on registration and password reset emails upon request.
              </li>
            </ul>
            <p>
              When signed in, your account email address, display name, display-name source, and
              guest-migration status are stored in your private user record in Cloud Firestore
              (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/private/info</code>).
              Breachroom does not currently collect dates of birth or government identification
              documents, and does not currently enforce an in-app age verification or policy
              consent gate.
            </p>
          </section>

          <section
            id="privacy-policy-profile"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              3. Display Names &amp; Callsigns
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Account Display Name:</strong> Used in the navigation header and Account
                Profile dialog. By default it uses the display name from your sign-in provider, and
                you may customize it or reset it back to your provider name. It is stored in
                Firebase Authentication, your private Firestore info document, and a UID-scoped
                browser cache.
              </li>
              <li>
                <strong>Callsign:</strong> A separate handle (2–24 characters) associated with your
                Campaign profile (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;</code>)
                and displayed publicly on the Campaign Leaderboard if you choose to publish your
                verified Campaign score.
              </li>
            </ul>
          </section>

          <section
            id="privacy-policy-gameplay"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              4. Gameplay Progress, Saved Challenges, Notes, Drafts &amp; Feedback
            </h2>
            <p>Depending on the features you use, Breachroom currently stores:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Campaign Mode Data:</strong> Completed rooms, server-verified scores,
                elapsed times, hints used, attempts/mistakes, outcomes, achievements, read intel
                briefs, and in-progress room drafts (such as selected answers and notes).
              </li>
              <li>
                <strong>Training Academy Data:</strong> Challenge completion status, scores,
                attempt counts, revealed hints, whether official solutions were viewed, and saved
                answer drafts or investigation notes.
              </li>
              <li>
                <strong>Dynamic Challenge Data:</strong> Generated and saved challenges in your
                Challenge Library, favorite flags, scores, attempt history, replay counts,
                investigation notes, answer drafts, evidence annotations/bookmarks, deletion
                tombstones (IDs of deleted challenges used to keep deletions synchronized), and
                compact non-personal scenario fingerprints used to reduce repeated scenarios.
              </li>
              <li>
                <strong>Optional Feedback, Bug Reports &amp; Feature Requests:</strong> If you use
                the footer forms (Share Feedback, Report a Bug, or Request a Feature), Breachroom
                processes the text and rating you enter, any optional reply email you provide, and
                reviewable context diagnostics (app version, current page, mode, room or challenge
                identifier, browser, operating system, and timestamp).
              </li>
            </ul>
          </section>

          <section
            id="privacy-policy-ai-conversations"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              5. AI Assistant Conversations
            </h2>
            <p>
              When you interact with the AI Assistant, Breachroom records the questions you submit,
              AI-generated replies, timestamps, conversation mode, model identifier, and any
              selected challenge evidence reference attached to a message.
            </p>
            <p>
              Conversations are saved locally in your browser (isolated to your account UID when
              signed in, or stored in separate guest storage when signed out). For signed-in,
              email-verified accounts, AI Assistant threads and messages are also synchronized to
              Cloud Firestore under{' '}
              <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                /users/&lt;uid&gt;/tutorThreads/&lt;threadId&gt;/messages/&lt;messageId&gt;
              </code>
              .
            </p>
          </section>

          <section
            id="privacy-policy-storage"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              6. Browser Local Storage &amp; Cloud Persistence
            </h2>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Browser Local Storage &amp; Session Storage:</strong> Breachroom stores UI
                preferences (light/dark theme and audio mute state), guest gameplay progress and
                drafts, and UID-scoped local caches of signed-in gameplay progress, drafts, display
                name preferences, and AI Assistant threads in <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>.
                Guest progress is kept separate from signed-in accounts and is only imported into
                an account if you explicitly approve the guest-import prompt. Firebase
                Authentication also stores session credentials in browser storage (such as
                IndexedDB or <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>)
                to keep you signed in.
              </li>
              <li>
                <strong>Cloud Firestore &amp; Backend Persistence:</strong> For signed-in,
                email-verified users, client progress, profile metadata, saved challenges, drafts,
                and AI threads synchronize to Cloud Firestore. On the backend server, active
                sessions, verified Campaign progress, Dynamic Challenge library records, usage
                quotas, rate-limit counters, feedback daily counters, and leaderboard entries are
                persisted either in Cloud Firestore (when server-side Firestore Admin persistence
                is enabled) or in server-local JSON files in preview or single-instance
                deployments.
              </li>
              <li>
                <strong>Data Retention:</strong> Breachroom does not currently enforce an automated
                retention or expiration schedule for user accounts, gameplay records, saved
                challenges, or AI Assistant conversation history. Server usage-quota records are
                subject to periodic cleanup based on server configuration, while overall retention
                policies remain pending owner definition.
              </li>
            </ul>
          </section>

          <section
            id="privacy-policy-gemini"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              7. Information Transmitted to Google Gemini
            </h2>
            <p>
              Breachroom uses the <strong>Google Gemini API</strong> to power the AI Assistant and
              Dynamic Challenge generation.
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>AI Assistant Requests:</strong> When you send a message to the AI
                Assistant, Breachroom transmits your current question and recent conversation
                history from the active thread (up to 12 recent messages sent from the client and
                compacted by the server) to Google Gemini.
              </li>
              <li>
                <strong>Automatic Challenge Context &amp; Evidence (Excluding Notes &amp; Drafts):</strong>{' '}
                When an active Campaign, Training Academy, or Dynamic Challenge is open, requests to
                the AI Assistant <strong>automatically include</strong> fictional challenge context
                (title, domain, difficulty, briefing, objective, visible tasks, network topology
                summary, relevant evidence artifacts, revealed hints, and recent grading feedback)
                and any <strong>selected evidence excerpt</strong>. Your{' '}
                <strong>investigation notes</strong> and <strong>answer drafts</strong> are{' '}
                <strong>not automatically shared</strong> with Google Gemini unless you choose to
                include information directly in an AI Assistant message.
              </li>
              <li>
                <strong>Dynamic Challenge Generation:</strong> When generating a Dynamic Challenge,
                Breachroom transmits your selected domain, difficulty, optional focus preferences,
                and non-personal fingerprints of recently encountered scenarios to Google Gemini.
                Deterministic grading for Campaign, Academy, and selection-based Dynamic Challenges
                runs on Breachroom’s server without sending answers to Gemini.
              </li>
            </ul>
            <p>
              Breachroom does not intentionally place your email address, Firebase UID, or account
              display name into Gemini prompts; however, any text you manually enter into AI
              Assistant messages is transmitted to Google Gemini. Please avoid entering personal
              information, passwords, confidential company data, or real network configurations.
              Breachroom does not make representations about whether or how long Google retains or
              reviews Gemini API inputs or outputs; Google’s processing is governed by the
              configured Google Gemini API billing tier and Google’s applicable terms and privacy
              policies.
            </p>
          </section>

          <section
            id="privacy-policy-leaderboard"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              8. Public Leaderboard Information &amp; Withdrawal Controls
            </h2>
            <p>
              If you sign in and publish your verified Campaign progress to the Campaign
              Leaderboard, your leaderboard entry is publicly readable—including by unauthenticated
              visitors through the leaderboard view, backend API, and Cloud Firestore. Public
              leaderboard entries display your chosen <strong>callsign</strong>, total verified
              score, rooms cleared, achievements count, time/hint/accuracy metrics, and last
              updated timestamp. Your email address is not published on the leaderboard.
            </p>
            <p>
              <strong>Withdrawal Controls:</strong> You can withdraw your entry from the public
              leaderboard at any time using the removal control on the Leaderboard page.
              Withdrawing removes your public leaderboard entry while preserving your private
              Campaign progress, and you may choose to republish later.
            </p>
          </section>

          <section
            id="privacy-policy-admin"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              9. Existing Administrative Access
            </h2>
            <p>
              Breachroom currently includes an Administrator Activity view and corresponding
              Firestore security rules that grant verified accounts matching the configured
              administrator email list read access to user data stored in Cloud Firestore. Under
              the current implementation, authorized administrators can view:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                User profile records, including account UID, callsign, display name, and email
                address (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/private/info</code>).
              </li>
              <li>
                Gameplay progress and records across Campaign Mode, Training Academy, and saved
                Dynamic Challenges (including stored notes and answer drafts).
              </li>
              <li>
                AI Assistant conversation threads and message contents stored in Cloud Firestore.
              </li>
            </ul>
          </section>

          <section
            id="privacy-policy-security"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              10. Security Measures &amp; Limitations
            </h2>
            <p>Current technical safeguards implemented in Breachroom include:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                Cryptographic verification of Firebase Authentication ID tokens on protected server
                API endpoints.
              </li>
              <li>
                Cloud Firestore security rules restricting private user documents to the matching
                email-verified account owner (and designated administrators as noted above), and
                blocking direct client access to server-only collections.
              </li>
              <li>
                Separation of account email and display name into a dedicated private subdocument,
                and strict UID-based scoping of browser local caches.
              </li>
              <li>
                Per-endpoint rate limiting, AI usage quotas, and redaction of common sensitive
                fields and credential patterns (such as emails, JWTs, Bearer tokens, and API keys)
                in structured server logs and feedback diagnostic fields.
              </li>
            </ul>
            <p>
              <strong>Current Limitations:</strong> No web application can guarantee absolute
              security. In the current implementation, Breachroom does not automatically strip
              personal data or secrets from free-text AI Assistant messages before transmitting them
              to Google Gemini (though investigation notes and answer drafts are not automatically
              shared); administrators have
              broad read access to user records and AI conversations; browser{' '}
              <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>{' '}
              data remains on your device until cleared; and backend token verification validates
              token signatures and expiration without performing real-time token revocation
              lookups.
            </p>
          </section>

          <section
            id="privacy-policy-providers"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              11. Third-Party Service Providers
            </h2>
            <p>Breachroom currently relies on the following third-party services:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Google Firebase (Firebase Authentication &amp; Cloud Firestore):</strong>{' '}
                User sign-in, email verification, password recovery emails, and cloud data storage.
              </li>
              <li>
                <strong>Google Gemini API:</strong> Processing AI Assistant prompts and generating
                or reviewing Dynamic Challenge scenarios.
              </li>
              <li>
                <strong>Google Fonts:</strong> Loads web typefaces (Plus Jakarta Sans, Outfit, and
                JetBrains Mono) from Google’s font servers, which receive standard browser request
                metadata such as IP address and user-agent headers.
              </li>
              <li>
                <strong>Cloud Hosting Infrastructure:</strong> Hosts the web application and
                backend server environment (specific production hosting details are subject to
                owner confirmation).
              </li>
              <li>
                <strong>Optional Email Delivery Providers (Feedback Forms):</strong> When direct
                email delivery is configured on the server, bug reports, feature requests, and
                feedback submitted through the in-app forms may be sent via Resend, SendGrid, or a
                configured SMTP / Gmail provider to{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  {FEEDBACK_CONTACT_EMAIL}
                </code>
                . When direct delivery is not configured, submissions use a pre-filled{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">
                  mailto:
                </code>{' '}
                link through your own email client.
              </li>
            </ul>
          </section>

          <section
            id="privacy-policy-controls"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              12. Existing Data Management Controls &amp; Limitations
            </h2>
            <p>Controls currently available inside Breachroom:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Account Display Name:</strong> Update your display name or reset it to your
                authentication provider’s name from the Account Profile dialog.
              </li>
              <li>
                <strong>Leaderboard Visibility:</strong> Update your callsign, withdraw your public
                entry from the Campaign Leaderboard, or republish later from the Leaderboard view.
              </li>
              <li>
                <strong>Saved Dynamic Challenges:</strong> Permanently delete individual saved
                Dynamic Challenges from the Dynamic Challenge Library.
              </li>
              <li>
                <strong>AI Assistant Conversations:</strong> Clear your AI Assistant conversation
                history from the AI Assistant panel.
              </li>
              <li>
                <strong>Local Browser Data:</strong> Sign out at any time and clear site storage
                through your browser settings.
              </li>
            </ul>
            <p>
              <strong>Features Not Currently Implemented:</strong> Breachroom does not currently
              offer self-service account deletion, automated personal data export, AI context
              opt-in controls, or in-app age verification and consent management. To inquire about
              manual data assistance, please contact us using the email address below.
            </p>
          </section>

          <section
            id="privacy-policy-contact"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              13. Privacy Inquiries &amp; Contact
            </h2>
            <p>
              If you have questions about this Privacy Policy or wish to submit a privacy-related
              inquiry, please contact:
            </p>
            <p>
              <a
                href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                className="inline-flex items-center gap-2 text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-1 py-0.5 transition-colors"
              >
                <Mail className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{FEEDBACK_CONTACT_EMAIL}</span>
              </a>
            </p>
          </section>
        </div>

        <div className="border-t border-slate-200 dark:border-slate-800 pt-6 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            data-testid="privacy-policy-back-btn-bottom"
            onClick={onBack}
            className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 text-sm font-semibold transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400"
          >
            <ArrowLeft className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Back to {returnLabel}</span>
          </button>

          <span className="text-xs text-slate-500 dark:text-slate-400">
            Returning preserves your current workspace and unsaved progress.
          </span>
        </div>
      </div>
    </article>
  );
}
