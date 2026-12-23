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
              signing in (including Campaign Rooms 01 and 02, the first challenge in each of the 10
              Training Academy topics—10 of 100 challenges—and one built-in sample Dynamic
              Challenge, plus limited guest AI Assistant usage subject to server quotas). Creating
              an account unlocks all Campaign rooms, all Training Academy challenges, Dynamic
              Challenge generation and saving, cloud progress synchronization, and verified
              leaderboard participation.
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
            </p>
            <p>
              <strong>Mandatory 18+ Eligibility &amp; Versioned Policy Acceptance:</strong> Before
              accessing interactive gameplay modes or AI Assistant services, both guests and
              signed-in users must complete an in-app eligibility check confirming that they are at
              least <strong>18 years old</strong>, accepting the Terms of Use, and acknowledging
              this Privacy Policy. Breachroom relies on self-confirmation and does not collect dates
              of birth or government identification documents.
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Signed-In Accounts (Persistent Acceptance):</strong> Your confirmation,
                minimum-age flag (18), explicit Terms of Use and Privacy Policy version identifiers,
                and acceptance timestamps are persisted server-side in Cloud Firestore
                (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/private/legalAcceptance</code>,
                written only by the backend server) or in server-local storage in preview
                deployments. No IP address, user-agent, or date of birth is stored in this record.
                If either policy version is updated, re-confirmation is required before resuming
                gameplay or AI features. Personal data export and account deletion endpoints remain
                accessible even if policy acceptance is missing or outdated.
              </li>
              <li>
                <strong>Guests (Browser-Session Acceptance):</strong> Guest confirmation is verified
                by the server using an opaque server-issued token stored in browser{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">sessionStorage</code>{' '}
                and matched against a SHA-256 hashed server record (containing no personal
                identifying information) that expires after up to 24 hours. Ending the browser
                session or token expiration requires re-confirmation.
              </li>
            </ul>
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
                drafts, a guest-migration claim ledger, and UID-scoped local caches of signed-in
                gameplay progress, drafts, display name preferences, and AI Assistant threads in{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>.
                For guests, the server-issued eligibility token is stored in{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">sessionStorage</code>.
                Guest progress is kept separate from signed-in accounts and is only imported into
                an account if you explicitly approve the guest-import prompt. Firebase
                Authentication also manages its own session credentials in browser storage (such as
                IndexedDB or <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>)
                to keep you signed in.
              </li>
              <li>
                <strong>Sign-Out Cleanup &amp; Limitations:</strong> When you sign out (including
                cross-tab sign-out coordination across open browser tabs), switch accounts, or
                complete account deletion, Breachroom activates a session write-fence to block late
                writes, aborts active AI streams, and removes the account’s explicit UID-scoped{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>{' '}
                cache keys while preserving separate guest progress, guest session eligibility, and
                global UI preferences (theme and audio mute). If browser storage is inaccessible,
                restricted by privacy settings or extensions, or throws storage errors, automatic
                cleanup may fail partially or completely (Breachroom displays a notice when local
                cleanup fails, and users on shared devices should also clear site storage in
                browser settings).
              </li>
              <li>
                <strong>Cloud Firestore &amp; Backend Persistence:</strong> For signed-in,
                email-verified users, client progress, profile metadata, saved challenges, drafts,
                metadata-only operational activity summaries, and AI threads synchronize to Cloud
                Firestore. On the backend server, legal acceptance records, guest eligibility
                hashes, active sessions, verified Campaign progress, Dynamic Challenge library
                records, usage quotas, rate-limit counters, feedback daily counters, account
                deletion status records, and leaderboard entries are persisted either in Cloud
                Firestore (when server-side Firestore Admin persistence is enabled) or in
                server-local JSON files in preview or single-instance deployments.
              </li>
              <li>
                <strong>Data Retention:</strong> Breachroom does not currently enforce an automated
                retention or expiration schedule for user accounts, gameplay records, saved
                challenges, or AI Assistant conversation history; formal long-term retention
                policies remain pending owner definition. Certain operational records expire
                automatically based on technical configuration—including guest eligibility tokens
                (24 hours), active gameplay sessions (configured session TTLs), server usage-quota
                records (periodic cleanup, default 35 days), and completed account-deletion
                tombstone records (2 hours after completion, while incomplete deletion records
                remain active until deletion completes).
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
                <strong>AI Assistant Data Minimization (Notes &amp; Drafts Never Automatically Sent):</strong>{' '}
                When an active Campaign, Training Academy, or Dynamic Challenge is open, requests to
                the AI Assistant <strong>automatically include</strong> fictional challenge context
                (title, domain, difficulty, briefing, objective, visible tasks, network topology
                summary, relevant evidence artifacts, revealed hints, and recent grading feedback)
                and any <strong>selected evidence excerpt</strong>. Your{' '}
                <strong>investigation notes</strong> and <strong>answer drafts</strong> are{' '}
                <strong>never automatically transmitted</strong> (not automatically shared) to
                Google Gemini unless you choose to enter information directly into an AI Assistant
                message.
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
              Breachroom does not promise zero Gemini data retention or guaranteed confidentiality
              for data sent to the Gemini API; Google’s processing and retention are governed by
              the configured Google Gemini API billing tier and Google’s applicable terms and
              privacy policies.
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
              9. Existing Administrative Access, Privacy Restrictions &amp; Audit Logging
            </h2>
            <p>
              Breachroom includes an Administrator Activity dashboard and operational server
              endpoints restricted to verified accounts matching the configured administrator email
              allowlist (or configured operator token for server metrics/maintenance routes).
              Firestore security rules and dashboard queries restrict routine administrator access
              so operational monitoring is separated from private user content:
            </p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Private User Content Excluded From Routine Administrator Access:</strong>{' '}
                Administrators cannot routinely access other users’ private AI Assistant
                conversation transcripts and message contents (
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/tutorThreads/&lt;threadId&gt;/messages</code>
                ), private Dynamic Challenge records containing investigation notes, answer drafts,
                or submitted answers (
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/savedChallenges</code>
                ), private Training Academy records containing notes, answer drafts, or individual
                attempts (
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/academyProgress</code>
                ), or private Campaign room drafts.
              </li>
              <li>
                <strong>Support Information, Aggregate Gameplay Statistics &amp; Operational Metrics:</strong>{' '}
                Authorized administrators can view account support metadata (account UID, callsign,
                display name, email address in{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/private/info</code>,
                and legal acceptance status in{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/private/legalAcceptance</code>
                ), Campaign room completion and achievement summaries, metadata-only operational
                activity summaries for Training Academy (
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/academyActivity</code>)
                and Dynamic Challenges (
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">/users/&lt;uid&gt;/dynamicActivity</code>)
                (such as challenge titles/IDs, domains, difficulties, completion statuses, scores,
                attempt/replay counts, and timestamps—without notes, drafts, or answers), AI
                Assistant thread metadata (challenge title, mode, and message count—without message
                text), public leaderboard records, and aggregate server operational metrics and
                maintenance status. Cloud project or Firebase infrastructure owners with direct
                console or Admin SDK permissions inherently retain infrastructure-level access
                outside normal in-app administrator views.
              </li>
              <li>
                <strong>Administrator Audit Logging &amp; Security Monitoring:</strong> Privileged
                server API requests (such as operational metrics and operator maintenance endpoints)
                and administrator authorization failures (HTTP 401/403) are recorded as
                server-authoritative structured JSON audit events. In-app Administrator Activity
                dashboard views, refreshes, and user-detail inspections also report structured
                client-reported audit events through a verified admin-only endpoint (labeled
                separately from server-authoritative events; direct Firestore SDK/REST reads outside
                the dashboard require Google Cloud Firestore Data Access audit logs in the cloud
                project to be captured independently). Audit logs record keyed HMAC-SHA256{' '}
                <strong>pseudonymized identifiers</strong> (for example,{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">adm_...</code>{' '}
                for administrators and{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">usr_...</code>{' '}
                for target accounts) rather than raw emails or Firebase UIDs, alongside
                sensitive-field redaction. Pseudonymized identifiers are{' '}
                <strong>not completely anonymous</strong>—they remain consistent keyed identifiers
                used for security monitoring and audit correlation.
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
                API endpoints, with recent-authentication verification (within 5 minutes) required
                for self-service account deletion requests.
              </li>
              <li>
                Cloud Firestore security rules restricting private user content (AI Assistant
                messages, saved Dynamic Challenge drafts/answers, and Training Academy
                drafts/attempts) strictly to the matching email-verified account owner, enforcing
                server-authoritative legal acceptance and active-deletion write blocks, and
                blocking direct client access to server-only collections.
              </li>
              <li>
                Separation of account email and display name into a dedicated private subdocument,
                strict UID-based scoping of browser local caches, and automatic sign-out
                write-fencing and cleanup of account-specific browser storage keys.
              </li>
              <li>
                Per-endpoint rate limiting, AI usage quotas, structured administrator audit logging
                using pseudonymized actor and target identifiers, and redaction of common sensitive
                fields and credential patterns (such as emails, JWTs, Bearer tokens, API keys,
                prompts, notes, and drafts) in structured server logs and feedback diagnostics.
              </li>
            </ul>
            <p>
              <strong>Current Limitations:</strong> No web application can guarantee absolute
              security. In the current implementation: Breachroom does not automatically strip
              personal data or secrets from free-text AI Assistant messages before transmitting them
              to Google Gemini (though investigation notes and answer drafts are never automatically
              transmitted) and does not promise zero Gemini retention or guaranteed confidentiality;
              automatic browser{' '}
              <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>{' '}
              cleanup on sign-out or account deletion can fail if browser storage is restricted or
              inaccessible, and browser data remains on your device if not cleared; backend token
              verification validates token signatures and expiration without performing real-time
              token revocation lookups on every request (though account deletion enforces a
              server-side write block); client-reported admin dashboard audit events do not
              independently capture direct Firestore reads unless Google Cloud Firestore Data Access
              audit logs are enabled; and self-service account deletion execution depends on
              production server activation.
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
                <strong>Cloud Hosting &amp; Logging Infrastructure:</strong> Hosts the web
                application, backend server environment, and structured operational/audit logs
                (specific production hosting and log-retention details are subject to owner
                confirmation).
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
            <p>Controls currently implemented inside Breachroom:</p>
            <ul className="list-disc pl-5 space-y-1.5">
              <li>
                <strong>Personal Data Export (Download My Data):</strong> Signed-in users can
                download a JSON copy of their account data using the{' '}
                <strong>Download My Data</strong> button in the Account Profile dialog (also
                available inside the Delete Account dialog). The export is strictly scoped to your
                verified signed-in account, read-only, rate-limited, served with{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">Cache-Control: no-store</code>,
                and excludes internal secrets, grading rubrics, canonical answers, and sealed
                challenge blobs. It reports data coverage honestly—Training Academy progress and AI
                Assistant conversations require server-side Firestore Admin persistence and are marked unavailable in local-storage preview deployments, and
                browser-only storage is excluded.
              </li>
              <li>
                <strong>Account Deletion (Availability Depends on Production Activation):</strong>{' '}
                Self-service account deletion is implemented via the{' '}
                <strong>Delete Account</strong> button in the Account Profile dialog and requires
                explicit typed confirmation (<code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">DELETE</code>)
                plus recent authentication within the last 5 minutes (with in-app re-authentication
                via Google Sign-In or password if needed). Only the verified signed-in account owner
                can delete their own account.{' '}
                <strong>
                  Actual availability in production depends on server deployment activation
                </strong>{' '}
                (requiring both server-side Firebase Admin persistence and explicit server
                enablement, which defaults to disabled until activated by the operator). In
                environments where deletion is not yet enabled or lacks server-side Firebase Admin
                access, deletion requests are safely rejected without modifying any account data,
                and you may email us below for manual assistance. When enabled and completed,
                deletion permanently removes Firestore and server account records, gameplay
                progress, saved challenges, AI Assistant threads and messages, legal acceptance
                records, public leaderboard entries, usage quotas, and your Firebase Authentication
                account, anonymizes your UID in the local guest-migration ledger, and clears
                account-scoped browser storage (external feedback emails already sent and
                redacted/pseudonymized server logs are not retroactively removed).
              </li>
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
                <strong>Sign-Out &amp; Local Browser Data:</strong> Signing out automatically
                clears your account’s explicit UID-scoped{' '}
                <code className="font-mono text-xs bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5 rounded">localStorage</code>{' '}
                keys (including across open tabs) while preserving guest progress and theme/mute
                preferences. If browser storage is restricted or you use a shared device, you
                should also clear site storage through your browser settings.
              </li>
            </ul>
            <p>
              <strong>Remaining Limitations:</strong> Breachroom does not currently offer automated
              PII scrubbing for free-text AI Assistant messages, per-field AI context opt-in
              toggles (beyond automatic exclusion of investigation notes and answer drafts), or
              automated long-term account data expiration schedules, and self-service account
              deletion execution depends on production activation as described above. This draft
              notice describes Breachroom’s technical implementation and does not make claims of
              GDPR, CCPA, or other jurisdiction-specific regulatory compliance. For manual data
              assistance or privacy inquiries, please contact us using the email address below.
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
