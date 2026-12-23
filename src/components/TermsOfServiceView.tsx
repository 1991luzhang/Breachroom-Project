import { useEffect, type MouseEvent } from 'react';
import { ArrowLeft, FileText, Mail } from 'lucide-react';
import { FEEDBACK_CONTACT_EMAIL } from '../../shared/feedback';

export interface TermsOfServiceViewProps {
  onBack: () => void;
  returnLabel?: string;
  onOpenPrivacyPolicy?: () => void;
}

const SECTIONS = [
  { id: 'terms-of-service-overview', label: '1. Scope, Purpose & Draft Status' },
  { id: 'terms-of-service-access', label: '2. Guest Access & Registered Accounts' },
  { id: 'terms-of-service-accounts', label: '3. Account Responsibilities & Security' },
  { id: 'terms-of-service-permitted-use', label: '4. Permitted Use & Authorization Boundary' },
  { id: 'terms-of-service-prohibited', label: '5. Prohibited Conduct & Misuse' },
  { id: 'terms-of-service-modes', label: '6. Campaign, Academy & Dynamic Modes' },
  { id: 'terms-of-service-ai', label: '7. AI-Generated Content & Limitations' },
  { id: 'terms-of-service-user-content', label: '8. User Notes, Answers & Feedback' },
  { id: 'terms-of-service-ip', label: '9. Intellectual Property & Platform Content' },
  { id: 'terms-of-service-leaderboard', label: '10. Leaderboard & Fair Play' },
  { id: 'terms-of-service-availability', label: '11. Service Availability & Limitations' },
  { id: 'terms-of-service-enforcement', label: '12. Proposed Restrictions & Enforcement' },
  { id: 'terms-of-service-privacy', label: '13. Privacy Policy' },
  { id: 'terms-of-service-contact', label: '14. Contact Information' },
] as const;

export function TermsOfServiceView({
  onBack,
  returnLabel = 'Previous View',
  onOpenPrivacyPolicy,
}: TermsOfServiceViewProps) {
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

  const handlePrivacyLinkClick = (event: MouseEvent<HTMLAnchorElement>) => {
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
  };

  return (
    <article
      data-testid="terms-of-service-page"
      aria-labelledby="terms-of-service-heading"
      className="max-w-4xl mx-auto pb-8 sm:pb-12"
    >
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          data-testid="terms-of-service-back-btn"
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
            <FileText className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span className="text-sm font-medium">Breachroom Legal Notice</span>
          </div>
          <h1
            id="terms-of-service-heading"
            className="text-2xl sm:text-3xl font-bold font-display tracking-tight text-slate-900 dark:text-slate-100 text-balance"
          >
            Terms of Service
          </h1>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed max-w-3xl">
            These draft Terms of Service describe the proposed rules, responsibilities, and
            limitations for using Breachroom based on the application’s current technical
            implementation. This document is a draft pending owner review, legal review, and
            formal approval before public adoption.
          </p>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400 pt-1">
            <span>Status: Draft pending owner approval</span>
            <span aria-hidden="true">·</span>
            <span>Educational cybersecurity simulation platform</span>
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
          aria-label="Terms of Service sections"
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
          <section id="terms-of-service-overview" className="space-y-3 scroll-mt-20">
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              1. Scope, Purpose &amp; Draft Status
            </h2>
            <p>
              Breachroom is an interactive educational cybersecurity and network defense training
              platform. It provides simulated incident-response scenarios, defensive analysis
              exercises, structured learning challenges, and optional AI-assisted guidance so users
              can practice security investigation skills in a controlled environment.
            </p>
            <p>
              <strong>Simulated Training Only:</strong> All incidents, logs, alerts, network
              artifacts, domains, and scenarios inside Breachroom are simulated educational
              exercises. Using Breachroom does not authorize you to perform security testing,
              scanning, intrusion attempts, or defensive interventions against any real-world
              system, network, or account.
            </p>
            <p>
              <strong>Draft Pending Owner Approval:</strong> Certain formal legal provisions—such
              as operator or legal entity identification, physical notice address, effective date,
              governing law and dispute venue, and formal liability caps—have not yet been
              finalized and remain subject to owner decision and professional legal review.
            </p>
          </section>

          <section
            id="terms-of-service-access"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              2. Eligibility (18+), Guest Access &amp; Registered Accounts
            </h2>
            <p>
              Breachroom is intended only for individuals who are at least{' '}
              <strong>18 years old</strong> and supports both unauthenticated guest sessions and
              registered user accounts:
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Minimum Age (18+) &amp; Mandatory Acceptance:</strong> Before accessing
                interactive gameplay modes or AI Assistant services, both guests and signed-in
                users must complete an in-app eligibility confirmation stating that they are at
                least 18 years old, agreeing to these Terms of Use (Terms of Service), and
                acknowledging the Privacy Policy. Signed-in accounts save versioned acceptance
                persistently on the server (requiring re-acceptance if either policy version is
                updated), while guest acceptance is verified by the server for the current browser
                session (up to 24 hours). Personal data export and account deletion controls remain
                accessible to signed-in users even if policy acceptance is missing or outdated.
              </li>
              <li>
                <strong>Guest Access:</strong> Visitors who complete the session eligibility check
                may explore a limited portion of the platform without signing in, including
                Campaign Rooms 01 and 02, the first challenge in each of the 10 Training Academy
                topics (10 of 100 challenges), one built-in sample Dynamic Challenge, and limited
                guest AI Assistant usage subject to server quotas. Guest progress is stored locally
                in your browser and is not synced across devices.
              </li>
              <li>
                <strong>Registered Accounts:</strong> Creating or signing in to an account via
                Firebase Authentication (Google Sign-In or email and password) unlocks access to
                all Campaign rooms, the full Training Academy catalog, live Dynamic Challenge
                generation subject to current usage quotas, saved challenge history, cloud progress
                synchronization (for email-verified accounts), Campaign Leaderboard participation,
                and AI Assistant features.
              </li>
              <li>
                <strong>Account Management, Data Export &amp; Account Deletion:</strong> Signed-in
                users can manage their account display name, delete individual saved Dynamic
                Challenges, clear AI Assistant conversations, and download a JSON copy of their
                personal account and gameplay data using the <strong>Download My Data</strong>{' '}
                button in the Account Profile dialog. Self-service account deletion is implemented
                through the <strong>Delete Account</strong> control in the Account Profile dialog
                (requiring explicit typed confirmation and recent authentication within the last 5
                minutes), <strong>subject to production server activation</strong> (both
                server-side Firebase Admin access and explicit enablement). Where account deletion
                is not yet enabled in a deployment, deletion requests are safely declined without
                modifying data and you may contact{' '}
                <a
                  href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                  className="text-sky-700 dark:text-sky-400 hover:underline font-medium"
                >
                  {FEEDBACK_CONTACT_EMAIL}
                </a>{' '}
                for manual assistance. Breachroom does not currently offer paid subscriptions,
                checkout, or billing services.
              </li>
            </ul>
          </section>

          <section
            id="terms-of-service-accounts"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              3. Account Responsibilities &amp; Security
            </h2>
            <p>If you create or sign in to a Breachroom account, you are expected to:</p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                Meet the minimum eligibility age of 18 years old and provide accurate
                authentication credentials while keeping your password, sign-in provider account,
                and signed-in devices secure.
              </li>
              <li>
                Avoid sharing account credentials or allowing unauthorized individuals to access
                your account. Signing out automatically removes account-specific browser storage
                caches (subject to browser storage access), and users on shared devices should also
                clear site storage in browser settings.
              </li>
              <li>
                Choose account display names and Campaign callsigns that do not impersonate other
                people or organizations and do not contain unlawful, abusive, or offensive
                language.
              </li>
              <li>
                Notify us promptly at{' '}
                <a
                  href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                  className="text-sky-700 dark:text-sky-400 hover:underline font-medium"
                >
                  {FEEDBACK_CONTACT_EMAIL}
                </a>{' '}
                if you suspect unauthorized use of your account.
              </li>
            </ul>
          </section>

          <section
            id="terms-of-service-permitted-use"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              4. Permitted Educational Use &amp; Authorization Boundary
            </h2>
            <p>
              You may use Breachroom for personal cybersecurity study, defensive skill
              development, and authorized classroom or team training within the simulated
              environment provided by the application.
            </p>
            <p>
              <strong>Clear Distinction From Real-World Authorization:</strong> Skills,
              investigation workflows, indicators, or concepts discussed in Breachroom are strictly
              for educational training and authorized defensive work. Breachroom grants no
              authority, license, or legal permission to scan, probe, test, access, monitor, or
              modify any external computer system, network, cloud environment, or user account
              without explicit prior authorization from the rightful owner.
            </p>
          </section>

          <section
            id="terms-of-service-prohibited"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              5. Prohibited Conduct &amp; Misuse
            </h2>
            <p>When using Breachroom, you must not:</p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                Use the platform, its scenarios, or its AI features to plan, facilitate, or carry
                out any unlawful activity or unauthorized access to real-world systems or data.
              </li>
              <li>
                Attempt to gain unauthorized access to Breachroom servers, APIs, databases,
                administrative views, or another user’s account or records.
              </li>
              <li>
                Probe, attack, disrupt, overload, or exploit vulnerabilities in the Breachroom
                application or its hosting infrastructure. If you discover a bug or potential
                security issue, please report it responsibly through the in-app{' '}
                <strong>Report a Bug</strong> form or by emailing{' '}
                <a
                  href={`mailto:${FEEDBACK_CONTACT_EMAIL}`}
                  className="text-sky-700 dark:text-sky-400 hover:underline font-medium"
                >
                  {FEEDBACK_CONTACT_EMAIL}
                </a>
                .
              </li>
              <li>
                Circumvent or bypass eligibility confirmations, usage quotas, rate limits, guest
                access boundaries, authentication checks, or scoring logic—including by creating
                multiple accounts to evade limits.
              </li>
              <li>
                Cheat, automate challenge solving, scrape challenge content in bulk, or manipulate
                Campaign Leaderboard rankings.
              </li>
              <li>
                Submit abusive, harassing, defamatory, malicious, or spam content through callsigns,
                AI prompts, or feedback forms.
              </li>
            </ul>
          </section>

          <section
            id="terms-of-service-modes"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              6. Campaign, Training Academy &amp; Dynamic Challenge Modes
            </h2>
            <p>Breachroom currently provides three core training modes:</p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Campaign Mode:</strong> Guided narrative incident-response rooms with
                simulated evidence, deterministic scoring, achievements, and optional public
                Campaign Leaderboard participation for signed-in accounts.
              </li>
              <li>
                <strong>Training Academy:</strong> A structured catalog of 100 defensive
                cybersecurity challenges organized across 10 topics, supporting guided practice,
                progress tracking, and post-submission review.
              </li>
              <li>
                <strong>Dynamic Challenge Mode:</strong> On-demand simulated cybersecurity
                scenarios generated for signed-in accounts (subject to daily and monthly usage
                quotas), paired with deterministic grading, a saved challenge library, review and
                replay workflows, and a built-in sample scenario available to guests.
              </li>
            </ul>
            <p>
              Challenge content, scoring formulas, difficulty balancing, and usage quotas may be
              updated or adjusted over time as the platform evolves.
            </p>
          </section>

          <section
            id="terms-of-service-ai"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              7. AI-Generated Content &amp; Potential Inaccuracies
            </h2>
            <p>
              Breachroom uses Google Gemini models to power the AI Assistant (including{' '}
              <strong>Ask Gemini</strong> and <strong>Hint</strong> features) and live Dynamic
              Challenge generation.
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>No Guarantee of Accuracy:</strong> AI-generated explanations, hints, and
                scenarios are probabilistic outputs and may occasionally contain errors, omissions,
                outdated security guidance, or inconsistencies.
              </li>
              <li>
                <strong>Educational Reference Only:</strong> AI outputs are intended solely to
                support learning inside Breachroom’s simulated exercises. They do not constitute
                professional cybersecurity, incident-response, legal, or compliance advice and
                should not be relied upon to make decisions on live production systems without
                independent verification.
              </li>
              <li>
                <strong>Responsible Input &amp; External Processing:</strong> Although investigation
                notes and answer drafts are never automatically transmitted to Google Gemini, any
                text you enter directly into AI Assistant messages is sent to Google Gemini. Do not
                paste real credentials, private keys, personal information, or confidential
                organizational incident data into AI prompts, investigation notes, or answer
                drafts. Breachroom does not promise zero Gemini data retention or guaranteed
                confidentiality for AI inputs or outputs.
              </li>
            </ul>
          </section>

          <section
            id="terms-of-service-user-content"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              8. User-Submitted Notes, Answers &amp; Feedback
            </h2>
            <p>
              While using Breachroom, you may create investigation notes, answer drafts, saved
              challenge submissions, AI Assistant messages, and feedback submissions (including{' '}
              <strong>Share Feedback</strong>, <strong>Report a Bug</strong>, and{' '}
              <strong>Request a Feature</strong>).
            </p>
            <ul className="list-disc pl-5 space-y-2">
              <li>
                <strong>Your Content (Proposed Term):</strong> As between you and Breachroom, you
                retain ownership of original notes and text you write. To operate the service, you
                grant Breachroom permission to store, process, display back to you, and—when you
                invoke AI features—transmit your AI Assistant messages and relevant fictional
                challenge context (excluding investigation notes and answer drafts) to Google Gemini
                as described in the Privacy Policy.
              </li>
              <li>
                <strong>Feedback &amp; Suggestions (Proposed Term):</strong> If you submit bug
                reports, feature requests, or general feedback, Breachroom may use those
                suggestions to maintain and improve the platform without obligation or compensation
                to you.
              </li>
            </ul>
          </section>

          <section
            id="terms-of-service-ip"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              9. Intellectual Property &amp; Permitted Use of Platform Content
            </h2>
            <p>
              Except for user-authored content and third-party open-source or service components,
              the Breachroom interface, application software, Campaign storylines, Training Academy
              challenges, simulated evidence sets, scoring logic, and visual design are proprietary
              to Breachroom and its licensors.
            </p>
            <p>
              Subject to these Terms, you are permitted to access and use platform content solely
              for lawful personal or authorized educational training within Breachroom. You may not
              reproduce, scrape, resell, redistribute, or commercially republish substantial
              portions of Breachroom’s challenge catalog, scenario materials, or software without
              prior written permission.
            </p>
          </section>

          <section
            id="terms-of-service-leaderboard"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              10. Leaderboard Participation &amp; Fair Play
            </h2>
            <p>
              Signed-in accounts that complete Campaign rooms may appear on the public Campaign
              Leaderboard under their chosen callsign along with completion metrics and scores. You
              can withdraw your entry from the public leaderboard at any time using the removal
              control on the Leaderboard page.
            </p>
            <p>
              Fair play is required for leaderboard participation. Submitting artificially inflated
              scores, automating completions, exploiting application bugs to gain points, or using
              misleading or offensive callsigns violates these Terms.
            </p>
          </section>

          <section
            id="terms-of-service-availability"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              11. Service Availability &amp; Limitations
            </h2>
            <p>
              Breachroom is an evolving educational platform provided on an “as is” and “as
              available” basis (proposed term pending legal review). We do not guarantee
              uninterrupted availability, error-free operation, permanent preservation of browser
              local storage, or continuous access to third-party services such as Firebase
              Authentication, Cloud Firestore, or the Google Gemini API.
            </p>
            <p>
              Features, AI model availability, daily or monthly generation quotas, and training
              scenarios may be modified, temporarily unavailable during maintenance or outages, or
              discontinued at any time.
            </p>
          </section>

          <section
            id="terms-of-service-enforcement"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              12. Proposed Account Restrictions &amp; Suspension for Abuse
            </h2>
            <p>
              <strong>Proposed Terms (Pending Owner Review):</strong> To protect the platform and
              its users, these draft Terms propose that Breachroom reserves the right to restrict
              feature access, adjust usage quotas, remove or reset abusive callsigns or manipulated
              leaderboard entries, or suspend or terminate accounts involved in illegal activity,
              unauthorized access attempts, vulnerability exploitation, quota circumvention,
              cheating, or other abuse.
            </p>
            <p>
              Please note that this section describes proposed operator enforcement rights rather
              than a claim that automated moderation or administrator-initiated account suspension
              workflows are currently implemented in the application. User-initiated personal data
              export and account deletion controls (subject to production server activation) are
              described in Section 2 and the Privacy Policy.
            </p>
          </section>

          <section
            id="terms-of-service-privacy"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              13. Privacy Policy
            </h2>
            <p>
              Information about how Breachroom currently collects, stores, uses, and transmits data
              —including Firebase Authentication data, local storage, Cloud Firestore records,
              public leaderboard fields, and data sent to Google Gemini—is detailed in our{' '}
              <a
                href="/privacy-policy"
                data-testid="terms-privacy-policy-link"
                onClick={handlePrivacyLinkClick}
                className="text-sky-700 dark:text-sky-400 hover:text-sky-600 dark:hover:text-sky-300 font-medium underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded px-0.5 transition-colors"
              >
                Privacy Policy
              </a>
              .
            </p>
          </section>

          <section
            id="terms-of-service-contact"
            className="space-y-3 border-t border-slate-200 dark:border-slate-800 pt-6 scroll-mt-20"
          >
            <h2 className="text-lg sm:text-xl font-semibold font-display text-slate-900 dark:text-slate-100">
              14. Contact Information
            </h2>
            <p>
              If you have questions about these draft Terms of Service, need to report abuse or a
              suspected security issue, or wish to contact the Breachroom operator, please email:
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
            data-testid="terms-of-service-back-btn-bottom"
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
