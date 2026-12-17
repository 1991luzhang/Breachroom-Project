import { useRef, useState } from 'react';
import { AlertTriangle, Cloud, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room09CloudSsrf({
  onSolve,
  onMistake,
  onCaptureSolution,
  onVerifySolution,
  viewSolutionControl,
}: Props) {
  const [blockLinkLocal, setBlockLinkLocal] = useState(false);
  const [imdsVersion, setImdsVersion] = useState<'v1' | 'v2'>('v1');
  const [revokeCompromisedCreds, setRevokeCompromisedCreds] = useState(false);
  const [iamAction, setIamAction] = useState<'wildcard' | 's3_get'>('wildcard');
  const [iamResource, setIamResource] = useState<'wildcard' | 'specific_bucket'>('wildcard');
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  const handleDeploy = async () => {
    if (submittingRef.current || submitting) return;
    const solution = { blockLinkLocal, imdsVersion, revokeCompromisedCreds, iamAction, iamResource };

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

    if (!blockLinkLocal) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('Outbound URL fetching still lacks comprehensive egress validation against internal, loopback, link-local, redirect, and DNS-rebinding targets.');
      return;
    }

    if (imdsVersion !== 'v2') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The compute instance metadata endpoint still permits unauthenticated headerless GET requests. Harden the instance metadata configuration.');
      return;
    }

    if (!revokeCompromisedCreds) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg(
        'Preventive metadata hardening stops future credential theft, but previously issued temporary role credentials remain valid until expiration unless active sessions are revoked.'
      );
      return;
    }

    if (iamAction !== 's3_get' || iamResource !== 'specific_bucket') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The IAM role policy remains overly permissive relative to the application’s documented S3 access requirements. Apply least privilege to both Action and Resource.');
      return;
    }

    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1.5">
        <p className="font-semibold text-slate-800 dark:text-slate-200">
          Application &amp; Cloud Environment Baseline (Simulated AWS Policy Sandbox)
        </p>
        <p>
          <strong className="text-slate-800 dark:text-slate-300">Required Functionality:</strong> <code className="font-mono text-slate-900 dark:text-slate-200">/api/preview</code> must continue fetching public user-supplied web URLs for link previews and reading static media objects from <code className="font-mono text-slate-900 dark:text-slate-200">arn:aws:s3:::corp-public-assets/*</code> via <code className="font-mono text-slate-900 dark:text-slate-200">s3:GetObject</code> only.
        </p>
        <p>
          <strong className="text-slate-800 dark:text-slate-300">Observed CloudTrail Alert (08:19:05 UTC):</strong> Temporary role key <code className="font-mono text-slate-900 dark:text-slate-200">ASIA...LEAKED</code> (issued at <code className="font-mono text-slate-900 dark:text-slate-200">08:17:42 UTC</code> to <code className="font-mono text-slate-900 dark:text-slate-200">web-app-role</code>) invoked <code className="font-mono text-slate-900 dark:text-slate-200">s3:ListAllMyBuckets</code> from external IP <code className="font-mono text-slate-900 dark:text-slate-200">198.51.100.92</code>. All controls below are evaluated in a simulated policy sandbox—no live AWS changes are made.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-sm dark:shadow-none">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <Cloud className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">SSRF Trace, Metadata Defense &amp; Active Containment</h3>
          </div>

          <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 font-mono text-xs space-y-1.5">
            <p className="text-rose-700 dark:text-rose-400 break-all">
              GET /api/preview?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/web-app-role
            </p>
            <p className="text-slate-600 dark:text-slate-400 break-all">
              Response 200 OK (IMDSv1): &#123; &quot;Code&quot;: &quot;Success&quot;, &quot;Type&quot;: &quot;AWS-HMAC&quot;, &quot;AccessKeyId&quot;: &quot;ASIA...LEAKED&quot;, &quot;SecretAccessKey&quot;: &quot;wJalrXUtnFEMI/...&quot;, &quot;Token&quot;: &quot;IQoJb3JpZ2lu...&quot;, &quot;Expiration&quot;: &quot;2026-12-16T14:17:42Z&quot; &#125;
            </p>
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">SSRF Egress Hardening (Connected-Socket IP &amp; Redirect Validation)</p>
                <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                  Block RFC 1918, loopback (127.0.0.0/8, ::1), IPv4/IPv6 link-local (169.254.0.0/16, fe80::/10), IPv6 IMDS ([fd00:ec2::254], ::ffff:169.254.169.254), alternate IP encodings, HTTP redirects &amp; DNS rebinding by validating the connected socket IP
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setBlockLinkLocal((v) => !v);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 ${
                  blockLinkLocal
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {blockLinkLocal ? 'Blocked' : 'Permitted'}
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">EC2 / Compute Instance Metadata Mode (Select one)</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setImdsVersion('v1');
                  }}
                  className={`px-3 py-2 text-xs font-mono rounded-lg border ${
                    imdsVersion === 'v1'
                      ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  IMDSv1 (Optional Tokens)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setImdsVersion('v2');
                  }}
                  className={`px-3 py-2 text-xs font-mono rounded-lg border ${
                    imdsVersion === 'v2'
                      ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  IMDSv2 (HttpTokens: required)
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                IMDSv2 requires a session-token <code className="font-mono text-slate-800 dark:text-slate-200">PUT /latest/api/token</code> handshake to mitigate unauthenticated GET metadata SSRF, but does not by itself block SSRF to other internal VPC services.
              </p>
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Revoke Active Temporary STS Sessions &amp; Audit CloudTrail</p>
                <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                  Temporary STS credentials cannot be individually deleted; attach an inline Deny with DateLessThan on aws:TokenIssueTime to invalidate active role sessions &amp; review S3 CloudTrail logs
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setRevokeCompromisedCreds((v) => !v);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 ${
                  revokeCompromisedCreds
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {revokeCompromisedCreds ? 'Revoked' : 'Active'}
              </button>
            </div>
          </div>
        </div>

        <div className="lg:col-span-6 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 shadow-sm dark:shadow-none">
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-2 border-b border-slate-200 dark:border-slate-800">
              IAM Role Policy Editor (web-app-role)
            </h3>

            <pre className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 font-mono text-xs text-sky-800 dark:text-sky-300 overflow-x-auto leading-relaxed">
{`{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": "${iamAction === 'wildcard' ? '*' : 's3:GetObject'}",
      "Resource": "${iamResource === 'wildcard' ? '*' : 'arn:aws:s3:::corp-public-assets/*'}"
    }${
      revokeCompromisedCreds
        ? `,
    {
      "Sid": "RevokeCompromisedSessions",
      "Effect": "Deny",
      "Action": "*",
      "Resource": "*",
      "Condition": {
        "DateLessThan": { "aws:TokenIssueTime": "2026-12-16T08:30:00Z" }
      }
    }`
        : ''
    }
  ]
}`}
            </pre>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <span className="text-xs text-slate-600 dark:text-slate-400 block">Action Scope</span>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setIamAction((prev) => (prev === 'wildcard' ? 's3_get' : 'wildcard'));
                  }}
                  className={`w-full px-3 py-2 text-xs font-mono rounded-lg border ${
                    iamAction === 's3_get'
                      ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {iamAction === 'wildcard' ? '"*" (Admin Wildcard)' : '"s3:GetObject"'}
                </button>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs text-slate-600 dark:text-slate-400 block">Resource Scope</span>
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setIamResource((prev) => (prev === 'wildcard' ? 'specific_bucket' : 'wildcard'));
                  }}
                  className={`w-full px-3 py-2 text-xs font-mono rounded-lg border ${
                    iamResource === 'specific_bucket'
                      ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {iamResource === 'wildcard' ? '"*" (All Buckets)' : 'corp-public-assets/*'}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleDeploy}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'Verifying...' : 'Deploy Cloud Hardening & Unlock'}
            </button>
            {viewSolutionControl}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
