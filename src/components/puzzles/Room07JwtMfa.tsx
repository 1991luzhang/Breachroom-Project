import { useRef, useState } from 'react';
import { AlertTriangle, KeyRound, ShieldAlert, ShieldCheck } from 'lucide-react';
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
    mfaEvents: '1 FIDO2/WebAuthn hardware key assertion (08:04 UTC)',
    token: `${toBase64Url({ alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' })}.${toBase64Url({
      sub: 'm.okafor',
      role: 'analyst',
      iss: 'https://idp.acme-corp.internal',
      aud: 'breachroom-api',
      iat: 1796800000,
      exp: 1796803600,
      jti: 'tok-8f12c9a1',
    })}.k8f2Qm9xLp3vR7tW`,
    isMalicious: false,
  },
  {
    id: 'sess-2',
    user: 'd.kim@acme-corp.com',
    sourceIp: '198.51.100.89 (External VPS)',
    mfaEvents: 'Token presented without IdP MFA authentication event',
    token: `${toBase64Url({ alg: 'none', typ: 'JWT' })}.${toBase64Url({
      sub: 'd.kim',
      role: 'super_admin',
      iss: 'https://idp.acme-corp.internal',
      aud: 'breachroom-api',
      iat: 1796811200,
      exp: 1796897600,
      jti: 'tok-forged-001',
    })}.`,
    isMalicious: true,
  },
  {
    id: 'sess-3',
    user: 'r.alvarez@acme-corp.com',
    sourceIp: '203.0.113.91 (External Residential Proxy)',
    mfaEvents: '14 denied MFA pushes between 03:09–03:11 UTC -> 1 approved at 03:12 UTC',
    token: `${toBase64Url({ alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' })}.${toBase64Url({
      sub: 'r.alvarez',
      role: 'ops_lead',
      iss: 'https://idp.acme-corp.internal',
      aud: 'breachroom-api',
      iat: 1796812320,
      exp: 1796815920,
      jti: 'tok-9e44a7c2',
    })}.p9N4vZ2cX1mQ8wL`,
    isMalicious: true,
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room07JwtMfa({
  onSolve,
  onMistake,
  onCaptureSolution,
  onVerifySolution,
  viewSolutionControl,
}: Props) {
  const [activeId, setActiveId] = useState<string>(SESSIONS[1].id);
  const [decodedIds, setDecodedIds] = useState<string[]>([]);
  const [revokedIds, setRevokedIds] = useState<string[]>([]);
  const [jwtPolicy, setJwtPolicy] = useState<'honor_header' | 'strict_hs256' | 'strict_rs256_es256'>('honor_header');
  const [validateClaims, setValidateClaims] = useState(true);
  const [mfaPolicy, setMfaPolicy] = useState<'push_approve' | 'number_match' | 'fido2_webauthn'>('push_approve');
  const [rotateCredentials, setRotateCredentials] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const revokedIdsRef = useRef(revokedIds);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  const activeSession = SESSIONS.find((s) => s.id === activeId) ?? SESSIONS[0];
  const [rawHeader, rawPayload, rawSig] = activeSession.token.split('.');
  const isDecoded = decodedIds.includes(activeSession.id);

  const toggleRevoke = (id: string) => {
    soundFX.click();
    setErrorMsg(null);
    const next = revokedIdsRef.current.includes(id)
      ? revokedIdsRef.current.filter((item) => item !== id)
      : [...revokedIdsRef.current, id];
    revokedIdsRef.current = next;
    setRevokedIds(next);
  };

  const handleDecode = (id: string) => {
    soundFX.click();
    if (!decodedIds.includes(id)) {
      setDecodedIds((prev) => [...prev, id]);
    }
  };

  const handleLockdown = async () => {
    if (submittingRef.current || submitting) return;
    const latestRevoked = revokedIdsRef.current;
    const solution = {
      revokedIds: latestRevoked,
      jwtPolicy,
      validateClaims,
      mfaPolicy,
      rotateCredentials,
    };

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
        onCaptureSolution?.(solution);
        soundFX.unlock();
        onSolve({ mistakes: mistakesRef.current });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    if (latestRevoked.length === 0) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No active sessions have been revoked yet. Revoke the forged "alg: none" admin session (sess-2) and the push-bombed session (sess-3).');
      return;
    }

    const expectedRevoked = SESSIONS.filter((s) => s.isMalicious).map((s) => s.id);
    const revocationsMatch =
      latestRevoked.length === expectedRevoked.length && expectedRevoked.every((id) => latestRevoked.includes(id));

    if (!revocationsMatch) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('Revoke ONLY the forged "alg: none" admin session (sess-2) and the push-bombed session (sess-3).');
      return;
    }

    if (jwtPolicy === 'honor_header') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('Trusting the token header "alg" permits alg:none and algorithm-confusion attacks. Pin an explicit allowlist (RS256/ES256 JWKS or HS256).');
      return;
    }

    if (!validateClaims) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('Enable strict claim validation (iss, aud, exp, jti) alongside signature verification.');
      return;
    }

    if (mfaPolicy !== 'fido2_webauthn') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg(
        mfaPolicy === 'number_match'
          ? 'Number-matching push mitigates push-fatigue bombing, but remains vulnerable to AiTM reverse-proxy phishing. Enforce phishing-resistant FIDO2/WebAuthn.'
          : 'Simple Push Approve leaves staff vulnerable to MFA fatigue bombing. Enforce phishing-resistant FIDO2/WebAuthn.'
      );
      return;
    }

    if (!rotateCredentials) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('Revoking access tokens alone is insufficient: also invalidate refresh tokens and rotate credentials for compromised accounts.');
      return;
    }

    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm dark:shadow-none">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Active Identity Sessions</span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">{revokedIds.length} revoked</span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {SESSIONS.map((sess) => {
              const isSelected = sess.id === activeId;
              const isRevoked = revokedIds.includes(sess.id);
              return (
                <div
                  key={sess.id}
                  className={`p-4 transition-colors flex items-start justify-between gap-3 ${
                    isSelected ? 'bg-sky-50 dark:bg-sky-950/35' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setActiveId(sess.id);
                    }}
                    aria-pressed={isSelected}
                    className="flex-1 min-w-0 text-left space-y-2 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded"
                  >
                    <span className="block text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{sess.user}</span>
                    <p className="text-xs font-mono text-slate-500 dark:text-slate-400">{sess.sourceIp}</p>
                    <p className="text-xs text-slate-700 dark:text-slate-300">{sess.mfaEvents}</p>
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleRevoke(sess.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 ${
                      isRevoked
                        ? 'bg-rose-50 dark:bg-rose-500/20 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {isRevoked ? 'Revoked' : 'Revoke'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-sm dark:shadow-none">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">JWT Token Inspector ({activeSession.user})</h3>
            </div>
            <button
              type="button"
              onClick={() => handleDecode(activeSession.id)}
              className="px-3.5 py-1.5 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-sky-700 dark:text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {isDecoded ? 'Decoded' : 'Decode Base64URL'}
            </button>
          </div>

          <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3 font-mono text-xs break-all leading-relaxed">
            <span className="text-rose-700 dark:text-rose-400">{rawHeader}</span>
            <span className="text-slate-400 dark:text-slate-600">.</span>
            <span className="text-sky-700 dark:text-sky-400">{rawPayload}</span>
            <span className="text-slate-400 dark:text-slate-600">.</span>
            <span className="text-emerald-700 dark:text-emerald-400">{rawSig || '(empty signature!)'}</span>
          </div>

          {isDecoded ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <p className="text-xs font-semibold text-rose-700 dark:text-rose-300 mb-1.5">Decoded Header</p>
                <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                  {decodeBase64Url(rawHeader)}
                </pre>
              </div>
              <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3">
                <p className="text-xs font-semibold text-sky-700 dark:text-sky-300 mb-1.5">Decoded Claims (iss / aud / exp / jti)</p>
                <pre className="text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap">
                  {decodeBase64Url(rawPayload)}
                </pre>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Click &quot;Decode Base64URL&quot; to inspect the JWT header algorithm, key ID, and claims (<code className="text-slate-800 dark:text-slate-300">iss</code>, <code className="text-slate-800 dark:text-slate-300">aud</code>, <code className="text-slate-800 dark:text-slate-300">exp</code>, <code className="text-slate-800 dark:text-slate-300">jti</code>).
            </p>
          )}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-5 shadow-sm dark:shadow-none">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Identity Plane Hardening &amp; Containment</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
            Architecture context: Distributed microservices verify IdP tokens via JWKS (asymmetric RS256/ES256 preferred; strict HS256 is also valid when confined to a single symmetric trust boundary).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">JWT Signature Verification Policy</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setJwtPolicy('honor_header');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border ${
                  jwtPolicy === 'honor_header'
                    ? 'bg-slate-200 dark:bg-slate-800 border-slate-400 dark:border-slate-600 text-slate-900 dark:text-slate-100'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Trust Header &quot;alg&quot; (Vulnerable)
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setJwtPolicy('strict_rs256_es256');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border ${
                  jwtPolicy === 'strict_rs256_es256'
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Strict RS256 / ES256 JWKS Allowlist (Recommended for distributed services)
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setJwtPolicy('strict_hs256');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border ${
                  jwtPolicy === 'strict_hs256'
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Strict HS256 Allowlist (Valid for single-service symmetric secret)
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Enterprise MFA Enforcement</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setMfaPolicy('push_approve');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border ${
                  mfaPolicy === 'push_approve'
                    ? 'bg-slate-200 dark:bg-slate-800 border-slate-400 dark:border-slate-600 text-slate-900 dark:text-slate-100'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Simple Push Approve (Vulnerable to MFA fatigue bombing)
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setMfaPolicy('number_match');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border ${
                  mfaPolicy === 'number_match'
                    ? 'bg-amber-50 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/60 text-amber-800 dark:text-amber-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Push with Number Matching (Stops fatigue, still phishable via AiTM)
              </button>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setMfaPolicy('fido2_webauthn');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border ${
                  mfaPolicy === 'fido2_webauthn'
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                FIDO2 / WebAuthn Hardware Keys (Phishing-resistant, origin-bound)
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Enforce Claim Validation (iss, aud, exp, jti)</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">Reject expired, wrong-audience, or replayed tokens</p>
            </div>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setValidateClaims((v) => !v);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 ${
                validateClaims
                  ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              {validateClaims ? 'Enforced' : 'Disabled'}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Invalidate Refresh Tokens &amp; Rotate Credentials</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">Contain compromised accounts beyond JWT expiry</p>
            </div>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setRotateCredentials((v) => !v);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 ${
                rotateCredentials
                  ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              {rotateCredentials ? 'Enabled' : 'Disabled'}
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={handleLockdown}
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting ? 'Verifying...' : 'Apply Identity Lockdown'}
          </button>
          {viewSolutionControl}
        </div>
      </div>

      {errorMsg ? (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      ) : (
        revokedIds.length === 2 && (
          <div className="flex items-center gap-2 text-xs text-sky-700 dark:text-sky-300">
            <ShieldAlert className="w-4 h-4" />
            <span>2 suspicious sessions marked for revocation. Verify your JWT, MFA, and rotation controls, then apply lockdown.</span>
          </div>
        )
      )}
    </div>
  );
}
