import { useState } from 'react';
import { AlertTriangle, CheckCircle2, GlobeLock, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

type TunnelAction = 'quarantine_dns' | 'reject_cert' | 'pin_trust' | null;

interface TunnelCapture {
  id: 'A' | 'B' | 'C';
  name: string;
  dnsRecord: string;
  asn: string;
  dnssec: 'SIGNED (Valid)' | 'UNSIGNED';
  tlsVersion: string;
  issuer: string;
  san: string;
  validity: string;
  sha256Fingerprint: string;
  expectedAction: Exclude<TunnelAction, null>;
}

const CAPTURES: TunnelCapture[] = [
  {
    id: 'A',
    name: 'Capture A · Edge Proxy Intercept',
    dnsRecord: '10.20.4.15 (Internal RFC1918)',
    asn: 'AS64512 · Corp Internal',
    dnssec: 'SIGNED (Valid)',
    tlsVersion: 'TLS 1.2 (RSA-CBC)',
    issuer: 'Self-Signed Untrusted Proxy CA',
    san: '*.evil-proxy.net',
    validity: 'Expired 2025-11-04',
    sha256Fingerprint: 'd41d8cd98f00b204e9800998ecf8427e',
    expectedAction: 'reject_cert',
  },
  {
    id: 'B',
    name: 'Capture B · Recursive Resolver Anomaly',
    dnsRecord: '185.220.101.4 (External IP)',
    asn: 'AS205100 · Unknown Transit',
    dnssec: 'UNSIGNED',
    tlsVersion: 'TLS 1.3',
    issuer: 'ZeroSSL Automated DV',
    san: 'vault.corp.internal',
    validity: 'Valid (Issued 2 hours ago)',
    sha256Fingerprint: '8b1a9953c4611296a827abf8c47804d7',
    expectedAction: 'quarantine_dns',
  },
  {
    id: 'C',
    name: 'Capture C · Authoritative Vault Endpoint',
    dnsRecord: '10.20.4.15 (Internal RFC1918)',
    asn: 'AS64512 · Corp Internal',
    dnssec: 'SIGNED (Valid)',
    tlsVersion: 'TLS 1.3 (ECDHE-AES256-GCM)',
    issuer: 'Acme Corp Internal Root CA v3',
    san: 'vault.corp.internal',
    validity: 'Valid through 2027-08-19',
    sha256Fingerprint: '7c4a8d09ca3762af61e59520943dc264',
    expectedAction: 'pin_trust',
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room06DnsTls({ onSolve, onMistake, onVerifySolution }: Props) {
  const [actions, setActions] = useState<Record<'A' | 'B' | 'C', TunnelAction>>({
    A: null,
    B: null,
    C: null,
  });
  const [pinPrefix, setPinPrefix] = useState('');
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const setAction = (id: 'A' | 'B' | 'C', action: Exclude<TunnelAction, null>) => {
    soundFX.click();
    setErrorMsg(null);
    setActions((prev) => ({ ...prev, [id]: action }));
  };

  const handleVerify = async () => {
    if (submitting) return;
    const allAssigned = CAPTURES.every((c) => actions[c.id] !== null);
    if (!allAssigned) {
      soundFX.error();
      setErrorMsg('Assign a response action (Quarantine DNS, Reject Cert, or Pin & Trust) to all 3 captures.');
      return;
    }

    const allCorrect = CAPTURES.every((c) => actions[c.id] === c.expectedAction);
    if (!allCorrect) {
      soundFX.error();
      setMistakes((m) => m + 1);
      onMistake?.();
      setErrorMsg('Review DNSSEC, ASN ownership, SAN matching, and Issuer trust for each capture.');
      return;
    }

    const cleanPin = pinPrefix.trim().toLowerCase();
    if (!cleanPin || !'7c4a8d09ca3762af61e59520943dc264'.startsWith(cleanPin) || cleanPin.length < 8) {
      soundFX.error();
      setMistakes((m) => m + 1);
      onMistake?.();
      setErrorMsg('Enter at least the first 8 hex characters of Capture C’s SHA-256 certificate fingerprint to pin it.');
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution({ actions, pinPrefix }, payload);
        if (!res.ok) {
          soundFX.error();
          setMistakes((m) => m + 1);
          setErrorMsg(res.error || 'Server verification failed.');
          return;
        }
      } finally {
        setSubmitting(false);
      }
    }

    soundFX.unlock();
    onSolve(payload);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {CAPTURES.map((cap) => {
          const current = actions[cap.id];
          return (
            <div key={cap.id} className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 flex flex-col justify-between gap-4">
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-800">
                  <div className="flex items-center gap-2 min-w-0">
                    <GlobeLock className="w-4 h-4 text-sky-400 shrink-0" />
                    <h3 className="text-sm font-semibold text-slate-100 truncate">{cap.name}</h3>
                  </div>
                </div>

                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-slate-500">DNS Resolution</dt>
                    <dd className="font-mono text-slate-200">{cap.dnsRecord}</dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-slate-500">Origin ASN</dt>
                      <dd className="font-mono text-slate-300 truncate">{cap.asn}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">DNSSEC</dt>
                      <dd className={`font-mono ${cap.dnssec.startsWith('SIGNED') ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {cap.dnssec}
                      </dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-slate-500">TLS & Issuer</dt>
                    <dd className="text-slate-200">{cap.tlsVersion}</dd>
                    <dd className="text-slate-400">{cap.issuer}</dd>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <dt className="text-slate-500">SAN</dt>
                      <dd className="font-mono text-slate-200 truncate">{cap.san}</dd>
                    </div>
                    <div>
                      <dt className="text-slate-500">Validity</dt>
                      <dd className="text-slate-300">{cap.validity}</dd>
                    </div>
                  </div>
                  <div>
                    <dt className="text-slate-500">Leaf SHA-256</dt>
                    <dd className="font-mono text-sky-300 break-all">{cap.sha256Fingerprint}</dd>
                  </div>
                </dl>
              </div>

              <div className="grid grid-cols-1 gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setAction(cap.id, 'quarantine_dns')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    current === 'quarantine_dns'
                      ? 'bg-amber-500/20 border-amber-500/70 text-amber-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Quarantine Poisoned DNS
                </button>
                <button
                  type="button"
                  onClick={() => setAction(cap.id, 'reject_cert')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    current === 'reject_cert'
                      ? 'bg-rose-500/20 border-rose-500/70 text-rose-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Reject Rogue Certificate
                </button>
                <button
                  type="button"
                  onClick={() => setAction(cap.id, 'pin_trust')}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    current === 'pin_trust'
                      ? 'bg-emerald-500/20 border-emerald-500/70 text-emerald-200'
                      : 'bg-slate-950 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Pin &amp; Trust Tunnel
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div className="flex-1 space-y-1.5">
          <label htmlFor="cert-pin-input" className="block text-xs font-semibold text-slate-200">
            Certificate Pinning Verification (First 8+ hex chars of Trusted Leaf SHA-256)
          </label>
          <input
            id="cert-pin-input"
            type="text"
            value={pinPrefix}
            onChange={(e) => setPinPrefix(e.target.value)}
            placeholder="e.g. 7c4a8d09..."
            className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
          />
        </div>
        <button
          type="button"
          onClick={handleVerify}
          disabled={submitting}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <ShieldCheck className="w-4 h-4" />
          {submitting ? 'Verifying...' : 'Establish Trusted Tunnel'}
        </button>
      </div>

      {errorMsg ? (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : (
        Object.values(actions).every(Boolean) && (
          <div className="flex items-center gap-2 text-xs text-sky-300">
            <CheckCircle2 className="w-4 h-4" />
            <span>All 3 captures classified. Enter the trusted SHA-256 prefix to lock the tunnel.</span>
          </div>
        )
      )}
    </div>
  );
}
