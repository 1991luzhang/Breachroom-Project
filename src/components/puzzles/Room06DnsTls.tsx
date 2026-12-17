import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, GlobeLock, ShieldCheck } from 'lucide-react';
import { normalizeHexFingerprint } from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

type TunnelAction = 'quarantine_dns' | 'reject_cert' | 'pin_trust' | null;

interface TunnelCapture {
  id: 'A' | 'B' | 'C';
  name: string;
  dnsRecord: string;
  resolverNote: string;
  asn: string;
  dnssec: string;
  tlsVersion: string;
  issuer: string;
  san: string;
  validity: string;
  sha256Fingerprint: string;
  expectedAction: Exclude<TunnelAction, null>;
}

const TRUSTED_LEAF_SHA256 =
  '7c4a8d09ca3762af61e59520943dc264e3b81f04d2a79c5601b4e8f239a6d0c1';

const CAPTURES: TunnelCapture[] = [
  {
    id: 'A',
    name: 'Capture A · Gateway Sample 01',
    dnsRecord: '10.20.4.15 (Internal RFC 1918)',
    resolverNote: 'Resolved by internal authoritative split-horizon zone (TTL 3600s)',
    asn: 'AS64512 · Corp Internal',
    dnssec: 'RRSIG Present · AD=1 Validated',
    tlsVersion: 'TLS 1.2 (TLS_RSA_WITH_AES_128_CBC_SHA)',
    issuer: 'Self-Signed Local Proxy CA (not in internal trust store)',
    san: '*.evil-proxy.example',
    validity: 'Expired 2025-11-04',
    sha256Fingerprint: 'd41d8cd98f00b204e9800998ecf8427e91a4c0b872f61d5e3a8c904b7e2f11a0',
    expectedAction: 'reject_cert',
  },
  {
    id: 'B',
    name: 'Capture B · Gateway Sample 02',
    dnsRecord: '198.51.100.44 (External RFC 5737)',
    resolverNote: 'Cache entry injected via unauthorized forwarder 198.51.100.53 (TTL 30s vs 3600s zone policy) for internal-only .internal zone',
    asn: 'AS64496 · External Transit',
    dnssec: 'Unsigned · No RRSIG (AD=0 Unvalidated)',
    tlsVersion: 'TLS 1.3',
    issuer: 'External Demo CA (not in internal trust store)',
    san: 'vault.corp.internal',
    validity: 'Issued 2 hours ago',
    sha256Fingerprint: '8b1a9953c4611296a827abf8c47804d7e204b19c63f8a5417d9e02c4b6a18f35',
    expectedAction: 'quarantine_dns',
  },
  {
    id: 'C',
    name: 'Capture C · Gateway Sample 03',
    dnsRecord: '10.20.4.15 (Internal RFC 1918)',
    resolverNote: 'Resolved by internal authoritative split-horizon zone (TTL 3600s)',
    asn: 'AS64512 · Corp Internal',
    dnssec: 'RRSIG Present · AD=1 Validated',
    tlsVersion: 'TLS 1.3 (TLS_AES_256_GCM_SHA384 · ECDHE/X25519)',
    issuer: 'Acme Corp Internal Root CA v3',
    san: 'vault.corp.internal',
    validity: 'Valid through 2027-08-19',
    sha256Fingerprint: TRUSTED_LEAF_SHA256,
    expectedAction: 'pin_trust',
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room06DnsTls({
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
  const captureARef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const captureBRef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const captureCRef = useIsolatedPaneScroll<HTMLDivElement>(1024);
  const [actions, setActions] = useState<Record<'A' | 'B' | 'C', TunnelAction>>(() => {
    const raw =
      initialSavedState?.actions && typeof initialSavedState.actions === 'object'
        ? (initialSavedState.actions as Record<string, unknown>)
        : {};
    const parseAction = (val: unknown): TunnelAction =>
      val === 'quarantine_dns' || val === 'reject_cert' || val === 'pin_trust' ? val : null;
    return {
      A: parseAction(raw.A),
      B: parseAction(raw.B),
      C: parseAction(raw.C),
    };
  });
  const [pinPrefix, setPinPrefix] = useState<string>(() =>
    typeof initialSavedState?.pinPrefix === 'string' ? initialSavedState.pinPrefix : ''
  );
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const actionsRef = useRef(actions);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      actions,
      pinPrefix,
    });
  }, [actions, pinPrefix, onDraftChange]);

  const setAction = (id: 'A' | 'B' | 'C', action: Exclude<TunnelAction, null>) => {
    if (readOnly) return;
    soundFX.click();
    setErrorMsg(null);
    const next = { ...actionsRef.current, [id]: action };
    actionsRef.current = next;
    setActions(next);
  };

  const handleVerify = async () => {
    if (readOnly || submittingRef.current || submitting) return;
    const latestActions = actionsRef.current;

    // Non-penalizing completeness guard: all 3 captures must have an action assigned
    const allAssigned = CAPTURES.every((c) => latestActions[c.id] !== null);
    if (!allAssigned) {
      soundFX.error();
      setErrorMsg('Assign a response action to all 3 captures before verifying.');
      return;
    }

    const cleanPin = normalizeHexFingerprint(pinPrefix);
    const solution = { actions: { ...latestActions }, pinPrefix: cleanPin };

    if (onVerifySolution) {
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const res = await onVerifySolution(solution, { mistakes: mistakesRef.current });
        if (!res.ok) {
          soundFX.error();
          if (res.penaltyApplied) {
            const nextMistakes =
              typeof res.attemptsUsed === 'number' ? res.attemptsUsed : mistakesRef.current + 1;
            mistakesRef.current = nextMistakes;
            setMistakes(nextMistakes);
          }
          setErrorMsg(res.error || 'Server verification failed.');
          return;
        }
        setErrorMsg(null);
        onCaptureSolution?.(solution);
        soundFX.unlock();
        onSolve({ mistakes: mistakesRef.current });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    const allCorrect = CAPTURES.every((c) => latestActions[c.id] === c.expectedAction);
    if (!allCorrect) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('One or more capture response actions are incorrect.');
      return;
    }

    if (!cleanPin) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No SHA-256 certificate fingerprint prefix has been entered yet.');
      return;
    }

    if (cleanPin.length < 8) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The submitted SHA-256 certificate fingerprint prefix is too short.');
      return;
    }

    if (cleanPin.length > 64 || !/^[0-9a-f]+$/.test(cleanPin) || !TRUSTED_LEAF_SHA256.startsWith(cleanPin)) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The submitted SHA-256 certificate fingerprint prefix is incorrect.');
      return;
    }

    setErrorMsg(null);
    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1.5">
        <p className="font-semibold text-slate-800 dark:text-slate-200">
          Split-Horizon DNS &amp; Internal PKI Baseline (Evaluation Date: 2026-12-16)
        </p>
        <p>
          Target service: <code className="font-mono text-slate-900 dark:text-slate-200">vault.corp.internal</code> · Authoritative split-horizon A record: <code className="font-mono text-slate-900 dark:text-slate-200">10.20.4.15</code> (<code className="font-mono text-slate-900 dark:text-slate-200">AS64512</code>, policy TTL <code className="font-mono text-slate-900 dark:text-slate-200">3600s</code>) · Authorized enterprise root CA: <code className="font-mono text-slate-900 dark:text-slate-200">Acme Corp Internal Root CA v3</code>.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {CAPTURES.map((cap) => {
          const current = actions[cap.id];
          const paneRef = cap.id === 'A' ? captureARef : cap.id === 'B' ? captureBRef : captureCRef;
          return (
            <div
              key={cap.id}
              ref={paneRef}
              data-testid={`room-capture-${cap.id.toLowerCase()}-scroll-pane`}
              className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
            >
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <GlobeLock className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{cap.name}</h3>
                  </div>
                </div>

                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-slate-500">DNS Resolution &amp; Resolver Context</dt>
                    <dd className="font-mono text-slate-800 dark:text-slate-200">{cap.dnsRecord}</dd>
                    <dd className="text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">{cap.resolverNote}</dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-slate-500">Origin ASN</dt>
                      <dd className="font-mono text-slate-700 dark:text-slate-300 truncate">{cap.asn}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">DNSSEC</dt>
                      <dd className="font-mono text-slate-700 dark:text-slate-300">{cap.dnssec}</dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-slate-500">TLS &amp; Issuer</dt>
                    <dd className="text-slate-800 dark:text-slate-200">{cap.tlsVersion}</dd>
                    <dd className="text-slate-600 dark:text-slate-400">{cap.issuer}</dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-slate-500">SAN</dt>
                      <dd className="font-mono text-slate-800 dark:text-slate-200 truncate">{cap.san}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Validity</dt>
                      <dd className="text-slate-700 dark:text-slate-300">{cap.validity}</dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-slate-500">Leaf SHA-256 (64-hex / 256-bit)</dt>
                    <dd className="font-mono text-sky-700 dark:text-sky-300 break-all">{cap.sha256Fingerprint}</dd>
                  </div>
                </dl>
              </div>

              <div className="grid grid-cols-1 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => setAction(cap.id, 'quarantine_dns')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                    current === 'quarantine_dns'
                      ? 'bg-amber-50 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/70 text-amber-800 dark:text-amber-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  Quarantine Poisoned DNS
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => setAction(cap.id, 'reject_cert')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                    current === 'reject_cert'
                      ? 'bg-rose-50 dark:bg-rose-500/20 border-rose-400 dark:border-rose-500/70 text-rose-800 dark:text-rose-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  Reject Rogue Certificate
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => setAction(cap.id, 'pin_trust')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap disabled:cursor-not-allowed ${
                    current === 'pin_trust'
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/70 text-emerald-800 dark:text-emerald-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  Pin &amp; Trust Tunnel
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1">
        <p className="font-semibold text-slate-800 dark:text-slate-200">DNSSEC Validation, PKI Chain Verification &amp; Primary Classification</p>
        <p>
          Standard TLS trust relies on <strong className="text-slate-800 dark:text-slate-300">certificate chain validation</strong>, exact <strong className="text-slate-800 dark:text-slate-300">SAN/hostname verification</strong>, and <strong className="text-slate-800 dark:text-slate-300">validity period checks</strong>. Unsigned DNS or an external IP address alone is not proof of DNS poisoning—corroborate split-horizon DNS policy, forwarder/cache provenance, and DNSSEC validation status (<code className="font-mono text-slate-800 dark:text-slate-200">RRSIG</code> signing vs. resolver <code className="font-mono text-slate-800 dark:text-slate-200">AD=1</code> validation). Where multiple defensive responses could apply (such as rejecting an untrusted external certificate that resulted from a poisoned DNS redirect), select the <strong className="text-slate-800 dark:text-slate-300">primary incident classification</strong> for each capture. Entering a SHA-256 prefix below (&quot;Pin &amp; Trust&quot;) is an <strong className="text-slate-800 dark:text-slate-300">evidence-identification exercise</strong> to confirm which certificate you validated, not a production certificate-pinning mechanism.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-end justify-between gap-4 shadow-sm dark:shadow-none">
        <div className="flex-1 space-y-1.5">
          <label htmlFor="cert-pin-input" className="block text-xs font-semibold text-slate-800 dark:text-slate-200">
            Trusted Certificate SHA-256 Evidence Prefix (8+ hex chars or full 64-hex digest — identification check)
          </label>
          <input
            id="cert-pin-input"
            type="text"
            value={pinPrefix}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) => {
              if (readOnly) return;
              setPinPrefix(e.target.value);
            }}
            placeholder="e.g. a1b2c3d4..."
            className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-950 disabled:bg-slate-50 dark:disabled:bg-slate-900/80 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
          />
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {saveProgressControl}
          <button
            type="button"
            onClick={handleVerify}
            disabled={readOnly || submitting}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting ? 'Verifying...' : 'Establish Trusted Tunnel'}
          </button>
          {viewSolutionControl}
        </div>
      </div>

      {errorMsg ? (
        <CampaignEvaluationBanner
          message={errorMsg}
          attemptsRemaining={attemptsRemaining ?? Math.max(0, maxAttempts - mistakes)}
          maxAttempts={maxAttempts}
          isReplay={isReplay}
        />
      ) : (
        !readOnly &&
        Object.values(actions).every(Boolean) && (
          <div className="flex items-center gap-2 text-xs text-sky-700 dark:text-sky-300">
            <CheckCircle2 className="w-4 h-4" />
            <span>All 3 captures classified. Enter at least the first 8 hex chars of the trusted certificate&apos;s 64-hex SHA-256 digest to confirm your selection.</span>
          </div>
        )
      )}
    </div>
  );
}
