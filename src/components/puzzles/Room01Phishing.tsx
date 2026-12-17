import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Mail, ShieldAlert, ShieldCheck } from 'lucide-react';
import { normalizeCampaignDomain } from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

interface EmailItem {
  id: string;
  senderName: string;
  senderAddress: string;
  replyTo: string;
  returnPath: string;
  sendingIp: string;
  authNote: string;
  subject: string;
  receivedAt: string;
  spf: 'PASS' | 'FAIL' | 'SOFTFAIL';
  dkim: 'PASS' | 'FAIL' | 'NONE';
  dmarc: 'PASS' | 'FAIL';
  body: string;
  linkLabel: string;
  linkHref: string;
  isPhishing: boolean;
  isActiveLure?: boolean;
  spoofedDomain?: string;
}

const EMAILS: EmailItem[] = [
  {
    id: 'mail-1',
    senderName: 'IT Identity Support',
    senderAddress: 'support@rnicrosoft-sso.com',
    replyTo: 'helpdesk-relay@rnicrosoft-sso.com',
    returnPath: '<bounce-841@rnicrosoft-sso.com>',
    sendingIp: '198.51.100.77 (not listed in sender domain SPF record)',
    authNote: 'Observed: sending IP failed SPF for From domain; DKIM absent; From and link domains differ from corporate SSO baseline.',
    subject: 'Action Required: Corporate SSO Password Expiring in 2 Hours',
    receivedAt: '08:14 UTC',
    spf: 'FAIL',
    dkim: 'NONE',
    dmarc: 'FAIL',
    body: 'Your single sign-on credential expires today at 10:00 UTC. Verify your active session immediately to avoid lockout from corporate VPN and email.',
    linkLabel: 'Verify Corporate SSO Session',
    linkHref: 'https://rnicrosoft-sso.com/oauth2/verify',
    isPhishing: true,
    isActiveLure: true,
    spoofedDomain: 'rnicrosoft-sso.com',
  },
  {
    id: 'mail-2',
    senderName: 'Acme Payroll Operations',
    senderAddress: 'payroll@acme-corp.com',
    replyTo: 'payroll@acme-corp.com',
    returnPath: '<bounces+2941@acme-corp.com>',
    sendingIp: '192.0.2.25 (within 192.0.2.0/24 MTA range)',
    authNote: 'Observed: SPF, DKIM (d=acme-corp.com), and DMARC alignment pass; link target matches internal corporate HR portal.',
    subject: 'Q4 Direct Deposit Statement Available',
    receivedAt: '07:50 UTC',
    spf: 'PASS',
    dkim: 'PASS',
    dmarc: 'PASS',
    body: 'Your Q4 compensation and tax withholding statement is ready inside the internal HR portal. No action is required unless updating bank details.',
    linkLabel: 'Open Internal HR Portal',
    linkHref: 'https://portal.acme-corp.com/payroll/q4',
    isPhishing: false,
  },
  {
    id: 'mail-3',
    senderName: 'Cloud Vendor Billing',
    senderAddress: 'billing@acme-invoices.co',
    replyTo: 'urgent-wire@proton-relay.example',
    returnPath: '<mailer@bulk-smtp-49.example>',
    sendingIp: '203.0.113.49 (external bulk relay)',
    authNote: 'Observed: Return-Path and Reply-To domains diverge from From header; DKIM verification failed; link hosts an HTML remittance form.',
    subject: 'OVERDUE: Final Wire Notice Invoice #88412',
    receivedAt: '08:02 UTC',
    spf: 'SOFTFAIL',
    dkim: 'FAIL',
    dmarc: 'FAIL',
    body: 'Failure to settle invoice #88412 within 4 hours will suspend production cluster billing. Review the attached encrypted HTML remittance form.',
    linkLabel: 'Download invoice_88412.html',
    linkHref: 'https://acme-invoices.co/remit/88412.html',
    isPhishing: true,
  },
  {
    id: 'mail-4',
    senderName: 'Wallet Account Protection',
    senderAddress: 'alerts@paypa1-verify.org',
    replyTo: 'alerts@paypa1-verify.org',
    returnPath: '<noreply@vps-192-node.example>',
    sendingIp: '203.0.113.192 (unlisted VPS host)',
    authNote: 'Observed: Return-Path does not align with From header; SPF failed; body requests card and PIN entry on an external domain.',
    subject: 'Unrecognized Login Attempt From Unknown Device',
    receivedAt: '08:19 UTC',
    spf: 'FAIL',
    dkim: 'NONE',
    dmarc: 'FAIL',
    body: 'We noticed a new sign-in to your corporate disbursement wallet. Confirm your card and security PIN to restore account access.',
    linkLabel: 'Confirm Account Activity',
    linkHref: 'https://paypa1-verify.org/session/restore',
    isPhishing: true,
  },
];

const EXPECTED_SSO_DOMAIN = 'rnicrosoft-sso.com';

interface ExtractedDomainEntry {
  mailId: string;
  mailNumber: string;
  domain: string;
}

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room01Phishing({
  onSolve,
  onMistake,
  onCaptureSolution,
  onVerifySolution,
  saveProgressControl,
  viewSolutionControl,
  readOnly = false,
  initialSavedState = null,
  onDraftChange,
  attemptsRemaining,
  maxAttempts = 3,
  isReplay = false,
}: Props) {
  const leftPaneScrollRef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const rightPaneScrollRef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const [selectedId, setSelectedId] = useState<string>(() => {
    const raw = initialSavedState?.selectedId;
    return typeof raw === 'string' && EMAILS.some((m) => m.id === raw) ? raw : EMAILS[0].id;
  });
  const [verdicts, setVerdicts] = useState<Record<string, 'safe' | 'phishing' | null>>(() => {
    const raw =
      initialSavedState?.verdicts && typeof initialSavedState.verdicts === 'object'
        ? (initialSavedState.verdicts as Record<string, unknown>)
        : {};
    return {
      'mail-1': raw['mail-1'] === 'safe' || raw['mail-1'] === 'phishing' ? raw['mail-1'] : null,
      'mail-2': raw['mail-2'] === 'safe' || raw['mail-2'] === 'phishing' ? raw['mail-2'] : null,
      'mail-3': raw['mail-3'] === 'safe' || raw['mail-3'] === 'phishing' ? raw['mail-3'] : null,
      'mail-4': raw['mail-4'] === 'safe' || raw['mail-4'] === 'phishing' ? raw['mail-4'] : null,
    };
  });
  const [isolatedDomain, setIsolatedDomain] = useState<string>(() =>
    typeof initialSavedState?.isolatedDomain === 'string' ? initialSavedState.isolatedDomain : ''
  );
  const [isolatedSourceMailId, setIsolatedSourceMailId] = useState<string | null>(() => {
    const raw = initialSavedState?.isolatedSourceMailId;
    return typeof raw === 'string' && EMAILS.some((m) => m.id === raw) ? raw : null;
  });
  const [extractedByMail, setExtractedByMail] = useState<Record<string, ExtractedDomainEntry>>(() => {
    const raw = initialSavedState?.extractedByMail;
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, ExtractedDomainEntry> = {};
    for (const mail of EMAILS) {
      const candidate = (raw as Record<string, unknown>)[mail.id];
      if (
        candidate &&
        typeof candidate === 'object' &&
        typeof (candidate as ExtractedDomainEntry).domain === 'string' &&
        typeof (candidate as ExtractedDomainEntry).mailNumber === 'string'
      ) {
        out[mail.id] = {
          mailId: mail.id,
          mailNumber: (candidate as ExtractedDomainEntry).mailNumber,
          domain: (candidate as ExtractedDomainEntry).domain,
        };
      }
    }
    return out;
  });
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  // Synchronous refs eliminate stale closure reads & rapid double-submit race conditions
  const verdictsRef = useRef(verdicts);
  const isolatedDomainRef = useRef(isolatedDomain);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      selectedId,
      verdicts,
      isolatedDomain,
      isolatedSourceMailId,
      extractedByMail,
    });
  }, [selectedId, verdicts, isolatedDomain, isolatedSourceMailId, extractedByMail, onDraftChange]);

  const selectedIdx = Math.max(
    0,
    EMAILS.findIndex((m) => m.id === selectedId)
  );
  const selected = EMAILS[selectedIdx] ?? EMAILS[0];

  const handleVerdict = (mailId: string, verdict: 'safe' | 'phishing') => {
    if (readOnly) return;
    soundFX.click();
    const next = { ...verdictsRef.current, [mailId]: verdict };
    verdictsRef.current = next;
    setVerdicts(next);
    setFeedback(null);
  };

  const handleSelectExtractedDomain = (entry: ExtractedDomainEntry) => {
    if (readOnly) return;
    soundFX.click();
    const normalized = normalizeCampaignDomain(entry.domain);
    isolatedDomainRef.current = normalized;
    setIsolatedDomain(normalized);
    setIsolatedSourceMailId(entry.mailId);
    setFeedback({
      type: 'info',
      text: `Active SSO Spoof Domain set to ${normalized} (from Message ${entry.mailNumber}).`,
    });
  };

  const handleInspectDomain = (mail: EmailItem, mailIndex: number) => {
    if (readOnly) return;
    soundFX.click();
    const normalized = normalizeCampaignDomain(mail.linkHref);
    const mailNumber = `0${mailIndex + 1}`;
    const prevDomain = isolatedDomainRef.current;

    const entry: ExtractedDomainEntry = {
      mailId: mail.id,
      mailNumber,
      domain: normalized,
    };

    isolatedDomainRef.current = normalized;
    setIsolatedDomain(normalized);
    setIsolatedSourceMailId(mail.id);
    setExtractedByMail((prev) => ({ ...prev, [mail.id]: entry }));

    if (prevDomain && prevDomain !== normalized) {
      setFeedback({
        type: 'info',
        text: `Active SSO Spoof Domain updated to ${normalized} (from Message ${mailNumber}), replacing ${prevDomain}.`,
      });
    } else {
      setFeedback({
        type: 'info',
        text: `Captured suspicious domain indicator: ${normalized} (from Message ${mailNumber}).`,
      });
    }
  };

  const handleVerify = async () => {
    if (readOnly || submittingRef.current || submitting) return;

    const latestVerdicts = verdictsRef.current;
    const normalizedDomain = normalizeCampaignDomain(isolatedDomainRef.current);

    // Non-penalizing completeness guard: ensure all 4 emails have a verdict before evaluation
    const allClassified = EMAILS.every((m) => latestVerdicts[m.id] !== null);
    if (!allClassified) {
      soundFX.error();
      setFeedback({
        type: 'error',
        text: 'Classify all 4 emails as Safe or Phishing before locking the inbox.',
      });
      return;
    }

    const solution = {
      verdicts: { ...latestVerdicts },
      isolatedDomain: normalizedDomain,
    };

    // Competitive server-authoritative verification when signed in
    if (onVerifySolution) {
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const payload: PuzzleSolvePayload = { mistakes: mistakesRef.current };
        const res = await onVerifySolution(solution, payload);
        if (!res.ok) {
          soundFX.error();
          // Only increment mistake counter when the server actually rejected the solution (HTTP 422),
          // never for network/auth/5xx application errors.
          if (res.penaltyApplied) {
            const nextMistakes =
              typeof res.attemptsUsed === 'number' ? res.attemptsUsed : mistakesRef.current + 1;
            mistakesRef.current = nextMistakes;
            setMistakes(nextMistakes);
          }
          setFeedback({ type: 'error', text: res.error || 'Server verification failed.' });
          return;
        }
        setFeedback((prev) => (prev?.type === 'error' ? null : prev));
        onCaptureSolution?.(solution);
        soundFX.unlock();
        onSolve({ mistakes: mistakesRef.current });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    // Guest/local evaluation matching server/campaignSpecs.ts normalization & feedback
    const correctClassification = EMAILS.every((m) =>
      m.isPhishing ? latestVerdicts[m.id] === 'phishing' : latestVerdicts[m.id] === 'safe'
    );

    if (!correctClassification) {
      soundFX.error();
      const nextMistakes = mistakesRef.current + 1;
      mistakesRef.current = nextMistakes;
      setMistakes(nextMistakes);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'One or more email classifications are incorrect.',
      });
      return;
    }

    if (!normalizedDomain) {
      soundFX.error();
      const nextMistakes = mistakesRef.current + 1;
      mistakesRef.current = nextMistakes;
      setMistakes(nextMistakes);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'No domain IOC has been extracted yet.',
      });
      return;
    }

    if (normalizedDomain !== EXPECTED_SSO_DOMAIN) {
      soundFX.error();
      const nextMistakes = mistakesRef.current + 1;
      mistakesRef.current = nextMistakes;
      setMistakes(nextMistakes);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: `The selected domain "${normalizedDomain}" is incorrect.`,
      });
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes: mistakesRef.current };
    setFeedback((prev) => (prev?.type === 'error' ? null : prev));
    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve(payload);
  };

  const extractedEntries = Object.values(extractedByMail);
  const activeSourceLabel = isolatedSourceMailId
    ? `Message 0${EMAILS.findIndex((m) => m.id === isolatedSourceMailId) + 1}`
    : null;
  const selectedLinkDomain = normalizeCampaignDomain(selected.linkHref);
  const isCurrentEmailExtractedAsActive =
    isolatedDomain !== '' && isolatedDomain === selectedLinkDomain;

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1.5">
        <p className="font-semibold text-slate-800 dark:text-slate-200">
          Corporate Mail &amp; Identity Baseline (Reference Inventory)
        </p>
        <p>
          Primary corporate domain: <code className="font-mono text-slate-900 dark:text-slate-200">acme-corp.com</code> · Authorized outbound MTA subnet: <code className="font-mono text-slate-900 dark:text-slate-200">192.0.2.0/24</code> · Internal HR portal: <code className="font-mono text-slate-900 dark:text-slate-200">portal.acme-corp.com</code> · Corporate SSO portal domain: <code className="font-mono text-slate-900 dark:text-slate-200">microsoft-sso.com</code>.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          ref={leftPaneScrollRef}
          data-testid="room-left-scroll-pane"
          className="lg:col-span-5 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-hidden overflow-y-hidden lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Quarantined Inbox</span>
            <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {Object.values(verdicts).filter(Boolean).length} / 4 reviewed
            </span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800/80">
            {EMAILS.map((mail, idx) => {
              const verdict = verdicts[mail.id];
              const isSelected = mail.id === selectedId;
              return (
                <button
                  key={mail.id}
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setSelectedId(mail.id);
                  }}
                  className={`w-full text-left p-4 transition-colors ${
                    isSelected ? 'bg-sky-50 dark:bg-sky-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400 tabular-nums">
                      Message 0{idx + 1} · {mail.receivedAt}
                    </span>
                    {verdict === 'phishing' && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-600 dark:text-rose-400">
                        <ShieldAlert className="w-3.5 h-3.5" /> Phishing
                      </span>
                    )}
                    {verdict === 'safe' && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5" /> Safe
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{mail.subject}</p>
                  <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">{mail.senderAddress}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div
          ref={rightPaneScrollRef}
          data-testid="room-right-scroll-pane"
          className="lg:col-span-7 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-5 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                  <Mail className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span className="truncate">{selected.senderName}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">{selected.subject}</h3>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleVerdict(selected.id, 'safe')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                    verdicts[selected.id] === 'safe'
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  Mark Safe
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => handleVerdict(selected.id, 'phishing')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                    verdicts[selected.id] === 'phishing'
                      ? 'bg-rose-50 dark:bg-rose-500/20 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  Flag Phishing
                </button>
              </div>
            </div>

            <div className="bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 font-mono text-xs space-y-1.5">
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                <span className="text-slate-500 dark:text-slate-400">
                  From: <span className="text-slate-800 dark:text-slate-200">{selected.senderAddress}</span>
                </span>
                <span className="text-slate-500 dark:text-slate-400">
                  Reply-To: <span className="text-slate-800 dark:text-slate-200">{selected.replyTo}</span>
                </span>
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Return-Path: <span className="text-slate-800 dark:text-slate-200">{selected.returnPath}</span>
              </div>
              <div className="text-slate-500 dark:text-slate-400">
                Received-From: <span className="text-slate-700 dark:text-slate-300">{selected.sendingIp}</span>
              </div>
              <div className="pt-1 flex flex-wrap items-center gap-4">
                <span className={selected.spf === 'PASS' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-rose-700 dark:text-rose-400 font-semibold'}>
                  SPF={selected.spf}
                </span>
                <span className={selected.dkim === 'PASS' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-amber-700 dark:text-amber-400 font-semibold'}>
                  DKIM={selected.dkim}
                </span>
                <span className={selected.dmarc === 'PASS' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-rose-700 dark:text-rose-400 font-semibold'}>
                  DMARC={selected.dmarc}
                </span>
              </div>
            </div>

            <p className="text-sm leading-relaxed text-slate-700 dark:text-slate-300">{selected.body}</p>

            <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">Embedded Link Target (Hover Inspection)</p>
                <p className="font-mono text-xs text-sky-700 dark:text-sky-300 truncate">{selected.linkHref}</p>
              </div>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => handleInspectDomain(selected, selectedIdx)}
                className={`px-3 py-2 text-xs font-medium border rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                  isCurrentEmailExtractedAsActive
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-100 dark:bg-slate-800 enabled:hover:bg-slate-200 dark:enabled:hover:bg-slate-700 text-slate-900 dark:text-slate-100 border-slate-300 dark:border-slate-700'
                }`}
              >
                Extract Domain IOC
              </button>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Analyst note: Passing SPF, DKIM, and DMARC checks proves alignment with the sending domain only—not that a message is benign, since an adversary can authenticate a newly registered lookalike domain or abuse a compromised mailbox. Distinguish <strong className="text-slate-800 dark:text-slate-300">observed facts</strong> (headers, auth results, link destinations) from <strong className="text-slate-800 dark:text-slate-300">inferred attacker intent</strong>, and corroborate multiple signals before classifying.
            </p>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-3">
            {extractedEntries.length > 1 && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="text-slate-600 dark:text-slate-400">Extracted IOCs (select active SSO spoof):</span>
                {extractedEntries.map((entry) => {
                  const active = isolatedDomain === entry.domain;
                  return (
                    <button
                      key={entry.mailId}
                      type="button"
                      disabled={readOnly}
                      onClick={() => handleSelectExtractedDomain(entry)}
                      className={`px-2.5 py-1 rounded-md border font-mono transition-colors disabled:cursor-not-allowed ${
                        active
                          ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                          : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 enabled:hover:text-slate-900 dark:enabled:hover:text-slate-200'
                      }`}
                    >
                      M{entry.mailNumber}: {entry.domain}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-slate-600 dark:text-slate-400">
                Active SSO Spoof Domain:{' '}
                <span className="font-mono text-slate-900 dark:text-slate-200">
                  {isolatedDomain || 'Not extracted yet'}
                </span>
                {activeSourceLabel && (
                  <span className="text-slate-500 ml-1.5">({activeSourceLabel})</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {saveProgressControl}
                <button
                  type="button"
                  onClick={handleVerify}
                  disabled={readOnly || submitting}
                  className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  {submitting ? 'Verifying...' : 'Verify & Unlock Door'}
                </button>
                {viewSolutionControl}
              </div>
            </div>
          </div>
        </div>
      </div>

      {feedback &&
        (feedback.type === 'error' ? (
          <CampaignEvaluationBanner
            message={feedback.text}
            attemptsRemaining={attemptsRemaining ?? Math.max(0, maxAttempts - mistakes)}
            maxAttempts={maxAttempts}
            isReplay={isReplay}
          />
        ) : (
          <div className="flex items-center gap-2.5 p-3.5 rounded-lg border text-sm bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800/80 text-sky-800 dark:text-sky-200">
            <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <span>{feedback.text}</span>
          </div>
        ))}
    </div>
  );
}
