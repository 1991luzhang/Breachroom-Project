import { useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

function toBase64Url(obj: unknown): string {
  const json = JSON.stringify(obj);
  return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(segment: string): string {
  if (!segment) return '(empty — unsigned)';
  try {
    const padded = segment.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((segment.length + 3) % 4);
    const decoded = atob(padded);
    return JSON.stringify(JSON.parse(decoded), null, 2);
  } catch {
    return '(invalid base64url segment)';
  }
}

interface SessionItem {
  id: string;
  user: string;
  sourceIp: string;
  mfaEvents: string;
  token: string;
  isMalicious: boolean;
}

const SESSIONS: SessionItem[] = [
  {
    id: 'sess-1',
    user: 'm.okafor@acme-corp.com',
    sourceIp: '10.8.0.14 (Corporate VPN)',
    mfaEvents: '1 FIDO2 hardware key pass (08:04 UTC)',
    token: `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ sub: 'm.okafor', role: 'analyst', iat: 1796800000 })}.k8f2Qm9xLp3vR7tW`,
    isMalicious: false,
  },
  {
    id: 'sess-2',
    user: 'd.kim@acme-corp.com',
    sourceIp: '198.51.100.89 (External VPS)',
    mfaEvents: 'Token presented without MFA session log',
    token: `${toBase64Url({ alg: 'none', typ: 'JWT' })}.${toBase64Url({ sub: 'd.kim', role: 'super_admin', iat: 1796811200 })}.`,
    isMalicious: true,
  },
  {
    id: 'sess-3',
    user: 'r.alvarez@acme-corp.com',
    sourceIp: '185.220.44.91 (Foreign Residential Proxy)',
    mfaEvents: '14 denied MFA pushes between 03:09–03:11 UTC -> 1 approved at 03:12 UTC',
    token: `${toBase64Url({ alg: 'HS256', typ: 'JWT' })}.${toBase64Url({ sub: 'r.alvarez', role: 'ops_lead', iat: 1796812320 })}.p9N4vZ2cX1mQ8wL`,
    isMalicious: true,
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room07JwtMfa({ onSolve, onMistake, onVerifySolution }: Props) {
  const [activeId, setActiveId] = useState<string>(SESSIONS[1].id);
  const [decodedIds, setDecodedIds] = useState<string[]>([]);
  const [revokedIds, setRevokedIds] = useState<string[]>([]);
  const [jwtPolicy, setJwtPolicy] = useState<'honor_header' | 'strict_hs256'>('honor_header');
  const [mfaPolicy, setMfaPolicy] = useState<'push_approve' | 'fido2_number'>('push_approve');
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeSession = SESSIONS.find((s) => s.id === activeId) ?? SESSIONS[0];
  const [rawHeader, rawPayload, rawSig] = activeSession.token.split('.');
  const isDecoded = decodedIds.includes(activeSession.id);

  const toggleRevoke = (id: string) => {
    soundFX.click();
    setErrorMsg(null);
    setRevokedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleDecode = (id: string) => {
    soundFX.click();
    if (!decodedIds.includes(id)) {
      setDecodedIds((prev) => [...prev, id]);
    }
  };

  const handleLockdown = async () => {
    if (submitting) return;
    const expectedRevoked = SESSIONS.filter((s) => s.isMalicious).map((s) => s.id);
    const revocationsMatch =
      revokedIds.length === expectedRevoked.length && expectedRevoked.every((id) => revokedIds.includes(id));

    if (!revocationsMatch) {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Revoke ONLY the forged "alg: none" admin session and the MFA-bombed residential proxy session.');
      return;
    }

    if (jwtPolicy !== 'strict_hs256') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('JWT verifier is still trusting the token header algorithm. Enforce Strict HS256 Allowlist.');
      return;
    }

    if (mfaPolicy !== 'fido2_number') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Simple Push Approve leaves staff vulnerable to MFA push bombing. Switch to FIDO2 / Number-Matching.');
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution({ revokedIds, jwtPolicy, mfaPolicy }, payload);
        if (!res.ok) {
          soundFX.error();
          setMistakes((c) => c + 1);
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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-200">Active Identity Sessions</span>
            <span className="text-xs font-mono text-slate-400 tabular-nums">{revokedIds.length} revoked</span>
          </div>
          <div className="divide-y divide-slate-800">
            {SESSIONS.map((sess) => {
              const isSelected = sess.id === activeId;
              const isRevoked = revokedIds.includes(sess.id);
              return (
                <div
                  key={sess.id}
                  onClick={() => {
                    soundFX.click();
                    setActiveId(sess.id);
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setActiveId(sess.id);
                  }}
                  className={`p-4 cursor-pointer transition-colors space-y-2 ${
                    isSelected ? 'bg-sky-950/35' : 'hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100 truncate">{sess.user}</span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleRevoke(sess.id);
                      }}
                      className={`px-2.5 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
                        isRevoked
                          ? 'bg-rose-500/20 border-rose-500/60 text-rose-300'
                          : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
                      }`}
                    >
                      {isRevoked ? 'Revoked' : 'Revoke'}
                    </button>
                  </div>
                  <p className="text-xs font-mono text-slate-400">{sess.sourceIp}</p>
                  <p className="text-xs text-amber-300/90">{sess.mfaEvents}</p>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">JWT Token Inspector ({activeSession.user})</h3>
            </div>
            <button
              type="button"
              onClick={() => handleDecode(activeSession.id)}
              className="px-3.5 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isDecoded ? 'Decoded' : 'Decode Base64URL'}
            </button>
          </div>

          <div className="bg-slate-950 border border-slate-800 rounded-lg p-3 font-mono text-xs break-all leading-relaxed">
            <span className="text-rose-400">{rawHeader}</span>
            <span className="text-slate-600">.</span>
            <span className="text-sky-400">{rawPayload}</span>
            <span className="text-slate-600">.</span>
            <span className="text-emerald-400">{rawSig || '(empty signature!)'}</span>
          </div>

          {isDecoded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3">
                <p className="text-xs font-semibold text-rose-300 mb-1.5">Decoded Header</p>
                <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap">
                  {decodeBase64Url(rawHeader)}
                </pre>
              </div>
              <div className="bg-slate-950/70 border border-slate-800 rounded-lg p-3">
                <p className="text-xs font-semibold text-sky-300 mb-1.5">Decoded Claims Payload</p>
                <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap">
                  {decodeBase64Url(rawPayload)}
                </pre>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400">Click &quot;Decode Base64URL&quot; to inspect the token header algorithm and elevated role claims.</p>
          )}
        </div>
      </div>

      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-100">Identity Plane Hardening</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <p className="text-xs text-slate-400">JWT Signature Verification Policy</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setJwtPolicy('honor_header');
                }}
                className={`px-3 py-2 text-xs font-medium rounded-lg border ${
                  jwtPolicy === 'honor_header'
                    ? 'bg-slate-800 border-slate-600 text-slate-100'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Trust Header &quot;alg&quot;
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setJwtPolicy('strict_hs256');
                }}
                className={`px-3 py-2 text-xs font-medium rounded-lg border ${
                  jwtPolicy === 'strict_hs256'
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Strict HS256 Allowlist
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs text-slate-400">Enterprise MFA Enforcement</p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setMfaPolicy('push_approve');
                }}
                className={`px-3 py-2 text-xs font-medium rounded-lg border ${
                  mfaPolicy === 'push_approve'
                    ? 'bg-slate-800 border-slate-600 text-slate-100'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                Simple Push Approve
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setMfaPolicy('fido2_number');
                }}
                className={`px-3 py-2 text-xs font-medium rounded-lg border ${
                  mfaPolicy === 'fido2_number'
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400'
                }`}
              >
                FIDO2 / Number Match
              </button>
            </div>
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="button"
            onClick={handleLockdown}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting ? 'Verifying...' : 'Apply Identity Lockdown'}
          </button>
        </div>
      </div>

      {errorMsg ? (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : (
        revokedIds.length === 2 && (
          <div className="flex items-center gap-2 text-xs text-sky-300">
            <ShieldAlert className="w-4 h-4" />
            <span>2 suspicious sessions marked for revocation. Verify your hardening policies and apply lockdown.</span>
          </div>
        )
      )}
    </div>
  );
}
