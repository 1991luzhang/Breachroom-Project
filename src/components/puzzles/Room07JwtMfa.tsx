import { useEffect, useRef, useState } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

function toBase64Url(obj: unknown): string {
  const json = JSON.stringify(obj);
  return btoa(json).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64Url(segment: string): string {
  if (!segment) return '(empty — no segment present)';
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
  authLogCorrelation: string;
  sigVerificationStatus: string;
  token: string;
  isMalicious: boolean;
}

// Synthetic 2048-bit RSA test public JWK for offline RS256 fixture verification (non-production)
export const ROOM7_SYNTHETIC_JWKS_PUBLIC_JWK = {
  kty: 'RSA',
  kid: 'idp-2026-rsa-01',
  use: 'sig',
  alg: 'RS256',
  n: '14QMHe_UNkYkQv9God2An1QHGvO__3w1kSJpTrdKzSjueifBzexlT7cMR9dBqxXW3_0E67MT1mLSkqS7UTjzFo7o776UJ-0lSGahG73vEsmtfYexkdn7xi6qIjh1XiU2KQmvKiFp91ZdjT0kzu35V761kSixgQ3n0Ogy5KcefhNpxi6i_YgM4yRWaAL8LZQ7E56bsdjZ9jV1yBt64HBbscphPA2ue6i9CjTxE8CXJ4-n_fAJC2yEXvy2VDqjACdXh5rbxnA-FB7bMgE0xL9yW-06JD0AkgP_jjxG9oTwwPgpAvONC0-x2IS_ruEjuxkUipJ_03zLLQIyYapzoBV3zw',
  e: 'AQAB',
} as const;

const SESS1_RS256_SIG =
  'rgU7d9ZAuVLeco41KI_6-DLWncaaX04IL12XptzNVb0XMKdC0Qle2IooHl_RMAn9RH7_HJU3naS50DA-LHFbBt9Cudi_RCI1xb96rBV2beHFzr-OVdTjbdyzBZ0Ig0aNdfFviuZfIe168sm7Kew8NoZttsvBzQIS-hlUCNvxpIVRHQ-RR2ZutFszfTzCeIarFx5cfhLpEj6UkPMMM7nFMCiNf4ndq_Jtp_AfbKYKnFDzEit25Ow65tRtdAjeukzAcsbY_MuK_bqWgylJuIAYSoogrP4egv3MOVwvQCeIEzzGcgp7k_KltL314Nt90RebamOMRjR_vh8WFoeCl02KMg';

const SESS3_RS256_SIG =
  'nl8qdKmfB2NCKkpRVLoIwBTep5ibAXNd87oZ7Fo-x8leCWCf3TMe-G2Xx2h69RX-i4271UKXgNJCiRQw55Su_meF2pxsjrjBVq5UGCfTjjUj2q7vlKaIClV5hFjRoVpEiJ8JOxhTQJ2I0x2P3LoOcefLsd5Gs89vj_vyb4dtSUlTB0DYs_x-ijBKYphHOs9Qa5N2GjlloyTJMKy5bPHmd5wBI0rM8_5o_IkOv60P2bgz60K7hCaK_dMiMaqqEI9qNcG5AsbOEmyNROx8WFD9wj97zTgbE77GaTQnuHkEk2-I-KWRTrUS-w5VAMKdT8MQ5_ozLM0nNbp_0_Q_AjI3BA';

// Reference evaluation timestamp: 2026-12-16T08:30:00Z (Unix epoch 1797409800)
export const SESSIONS: SessionItem[] = [
  {
    id: 'sess-1',
    user: 'm.okafor@acme-corp.com',
    sourceIp: '10.8.0.14 (Corporate VPN)',
    mfaEvents: '1 FIDO2/WebAuthn hardware key assertion (08:04 UTC)',
    authLogCorrelation: '08:04:12 UTC · IdP OIDC sign-in succeeded (Password + FIDO2/WebAuthn) from 10.8.0.14; RS256 access token minted.',
    sigVerificationStatus: 'Cryptographically verified via JWKS kid "idp-2026-rsa-01" (RS256)',
    token: `${toBase64Url({ alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' })}.${toBase64Url({
      sub: 'm.okafor',
      role: 'analyst',
      iss: 'https://idp.acme-corp.internal',
      aud: 'breachroom-api',
      iat: 1797408252,
      exp: 1797411852,
      jti: 'tok-8f12c9a1',
    })}.${SESS1_RS256_SIG}`,
    isMalicious: false,
  },
  {
    id: 'sess-2',
    user: 'd.kim@acme-corp.com',
    sourceIp: '198.51.100.89 (External VPS)',
    mfaEvents: 'No IdP MFA challenge recorded for this session',
    authLogCorrelation: '08:15:00 UTC · No matching IdP login or token-issuance event found; API gateway accepted bearer token directly.',
    sigVerificationStatus: 'NOT verified — signature verification bypassed by gateway honoring header alg',
    token: `${toBase64Url({ alg: 'none', typ: 'JWT' })}.${toBase64Url({
      sub: 'd.kim',
      role: 'super_admin',
      iss: 'https://idp.acme-corp.internal',
      aud: 'breachroom-api',
      iat: 1797408900,
      exp: 1797495300,
      jti: 'tok-forged-001',
    })}.`,
    isMalicious: true,
  },
  {
    id: 'sess-3',
    user: 'r.alvarez@acme-corp.com',
    sourceIp: '203.0.113.91 (External Residential Proxy)',
    mfaEvents: '14 denied MFA pushes (03:09–03:11 UTC) -> 1 approved at 03:12 UTC',
    authLogCorrelation: '03:09–03:12 UTC · Valid primary password from 203.0.113.91 triggered 14 denied push requests before 1 approval; IdP issued RS256 access + refresh tokens.',
    sigVerificationStatus: 'Cryptographically verified via JWKS kid "idp-2026-rsa-01" (RS256)',
    token: `${toBase64Url({ alg: 'RS256', typ: 'JWT', kid: 'idp-2026-rsa-01' })}.${toBase64Url({
      sub: 'r.alvarez',
      role: 'ops_lead',
      iss: 'https://idp.acme-corp.internal',
      aud: 'breachroom-api',
      iat: 1797390720,
      exp: 1797412320,
      jti: 'tok-9e44a7c2',
    })}.${SESS3_RS256_SIG}`,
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
  const validSessionIds = new Set(SESSIONS.map((s) => s.id));

  const [activeId, setActiveId] = useState<string>(() => {
    const raw = initialSavedState?.activeId;
    return typeof raw === 'string' && validSessionIds.has(raw) ? raw : SESSIONS[0].id;
  });
  const [decodedIds, setDecodedIds] = useState<string[]>(() => {
    const raw = initialSavedState?.decodedIds;
    if (!Array.isArray(raw)) return [];
    return Array.from(
      new Set(raw.filter((id): id is string => typeof id === 'string' && validSessionIds.has(id)))
    );
  });
  const [revokedIds, setRevokedIds] = useState<string[]>(() => {
    const raw = initialSavedState?.revokedIds;
    if (!Array.isArray(raw)) return [];
    return Array.from(
      new Set(raw.filter((id): id is string => typeof id === 'string' && validSessionIds.has(id)))
    );
  });
  const [jwtPolicy, setJwtPolicy] = useState<'honor_header' | 'strict_hs256' | 'strict_rs256_es256'>(() => {
    const raw = initialSavedState?.jwtPolicy;
    return raw === 'honor_header' || raw === 'strict_hs256' || raw === 'strict_rs256_es256'
      ? raw
      : 'honor_header';
  });
  const [validateClaims, setValidateClaims] = useState<boolean>(() =>
    typeof initialSavedState?.validateClaims === 'boolean' ? initialSavedState.validateClaims : true
  );
  const [mfaPolicy, setMfaPolicy] = useState<'push_approve' | 'number_match' | 'fido2_webauthn'>(() => {
    const raw = initialSavedState?.mfaPolicy;
    return raw === 'push_approve' || raw === 'number_match' || raw === 'fido2_webauthn'
      ? raw
      : 'push_approve';
  });
  const [rotateCredentials, setRotateCredentials] = useState<boolean>(() =>
    Boolean(initialSavedState?.rotateCredentials)
  );
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const revokedIdsRef = useRef(revokedIds);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      activeId,
      decodedIds,
      revokedIds,
      jwtPolicy,
      validateClaims,
      mfaPolicy,
      rotateCredentials,
    });
  }, [
    activeId,
    decodedIds,
    revokedIds,
    jwtPolicy,
    validateClaims,
    mfaPolicy,
    rotateCredentials,
    onDraftChange,
  ]);

  const activeSession = SESSIONS.find((s) => s.id === activeId) ?? SESSIONS[0];
  const [rawHeader, rawPayload, rawSig] = activeSession.token.split('.');
  const isDecoded = decodedIds.includes(activeSession.id);

  const toggleRevoke = (id: string) => {
    if (readOnly) return;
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
    if (readOnly || submittingRef.current || submitting) return;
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

    if (latestRevoked.length === 0) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No active sessions have been revoked yet.');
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
      setErrorMsg('The revoked session selection is incomplete or incorrect.');
      return;
    }

    if (jwtPolicy === 'honor_header') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected JWT signature verification policy is insecure.');
      return;
    }

    if (jwtPolicy === 'strict_hs256') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected JWT signature verification policy is incompatible with this environment.');
      return;
    }

    if (!validateClaims) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The JWT claim validation setting is insufficient.');
      return;
    }

    if (mfaPolicy !== 'fido2_webauthn') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected enterprise MFA policy is insufficient.');
      return;
    }

    if (!rotateCredentials) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The session and credential containment configuration is incomplete.');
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
          Identity Architecture &amp; Token Verification Baseline (Evaluation Time: 2026-12-16T08:30:00Z / Epoch 1797409800)
        </p>
        <p>
          Central IdP (<code className="font-mono text-slate-900 dark:text-slate-200">iss: https://idp.acme-corp.internal</code>) signs tokens with an asymmetric private key and publishes public keys via JWKS (<code className="font-mono text-slate-900 dark:text-slate-200">kid: idp-2026-rsa-01</code>) for multiple independent backend microservices (<code className="font-mono text-slate-900 dark:text-slate-200">aud: breachroom-api</code>). Signature segment presence does not prove cryptographic verification; correlate signature verification status, claims, and IdP auth logs to distinguish token forgery, credential compromise with MFA fatigue, and post-auth session hijacking.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          ref={leftPaneScrollRef}
          data-testid="room-left-scroll-pane"
          className="lg:col-span-5 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-hidden overflow-y-hidden lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Active Identity Sessions (Select all compromised)</span>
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
                    disabled={readOnly}
                    onClick={() => toggleRevoke(sess.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                      isRevoked
                        ? 'bg-rose-50 dark:bg-rose-500/20 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                    }`}
                  >
                    {isRevoked ? 'Revoked' : 'Revoke'}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div
          ref={rightPaneScrollRef}
          data-testid="room-right-scroll-pane"
          className="lg:col-span-7 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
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
            <span className="text-emerald-700 dark:text-emerald-400">{rawSig || '(empty)'}</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block mb-0.5">Signature Segment vs. Cryptographic Check</span>
              <span className="font-mono text-slate-800 dark:text-slate-200 block">
                Segment: {rawSig ? 'Present' : 'Absent'}
              </span>
              <span className="text-slate-600 dark:text-slate-400 block mt-0.5">
                {activeSession.sigVerificationStatus}
              </span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block mb-0.5">IdP Authentication Log Correlation</span>
              <span className="text-slate-700 dark:text-slate-300 leading-snug block">
                {activeSession.authLogCorrelation}
              </span>
            </div>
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
            Configure token signature verification, claim enforcement, enterprise MFA policy, and session credential rotation for the SSO environment (select one policy per group).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">JWT Signature Verification Policy (Select one)</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setJwtPolicy('honor_header');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border disabled:cursor-not-allowed ${
                  jwtPolicy === 'honor_header'
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Verify Using Token Header &quot;alg&quot;
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setJwtPolicy('strict_rs256_es256');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border disabled:cursor-not-allowed ${
                  jwtPolicy === 'strict_rs256_es256'
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Strict RS256 JWKS Allowlist (Matches IdP RSA Key)
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setJwtPolicy('strict_hs256');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border disabled:cursor-not-allowed ${
                  jwtPolicy === 'strict_hs256'
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Strict HS256 Symmetric Allowlist
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-700 dark:text-slate-300">Enterprise MFA Enforcement (Select one)</p>
            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setMfaPolicy('push_approve');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border disabled:cursor-not-allowed ${
                  mfaPolicy === 'push_approve'
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Simple Push Approve
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setMfaPolicy('number_match');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border disabled:cursor-not-allowed ${
                  mfaPolicy === 'number_match'
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                Push with Number Matching
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setMfaPolicy('fido2_webauthn');
                }}
                className={`text-left px-3 py-2 text-xs font-medium rounded-lg border disabled:cursor-not-allowed ${
                  mfaPolicy === 'fido2_webauthn'
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                }`}
              >
                FIDO2 / WebAuthn Hardware Keys
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
          <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
            <div>
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Enforce Claim Validation (iss, aud, exp) &amp; Stateful jti Tracking</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">Reject expired or wrong-audience tokens, and track jti server-side to block replay</p>
            </div>
            <button
              type="button"
              disabled={readOnly}
              onClick={() => {
                if (readOnly) return;
                soundFX.click();
                setValidateClaims((v) => !v);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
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
              disabled={readOnly}
              onClick={() => {
                if (readOnly) return;
                soundFX.click();
                setRotateCredentials((v) => !v);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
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
          {saveProgressControl}
          <button
            type="button"
            onClick={handleLockdown}
            disabled={readOnly || submitting}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting ? 'Verifying...' : 'Apply Identity Lockdown'}
          </button>
          {viewSolutionControl}
        </div>
      </div>

      {errorMsg && (
        <CampaignEvaluationBanner
          message={errorMsg}
          attemptsRemaining={attemptsRemaining ?? Math.max(0, maxAttempts - mistakes)}
          maxAttempts={maxAttempts}
          isReplay={isReplay}
        />
      )}
    </div>
  );
}
