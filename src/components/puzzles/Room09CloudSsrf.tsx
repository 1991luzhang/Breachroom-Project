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
      setErrorMsg('Outbound URL fetcher still lacks SSRF egress filtering (private/link-local CIDRs, redirect validation, and post-DNS IP checks).');
      return;
    }

    if (imdsVersion !== 'v2') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('IMDSv1 accepts unauthenticated GET requests from SSRF payloads. Require IMDSv2 session tokens.');
      return;
    }

    if (!revokeCompromisedCreds) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg(
        'Enabling IMDSv2 prevents future metadata theft, but ASIA...LEAKED is already compromised! Revoke active role sessions (aws:TokenIssueTime) and audit CloudTrail.'
      );
      return;
    }

    if (iamAction !== 's3_get' || iamResource !== 'specific_bucket') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('IAM role still contains wildcard permissions ("*"). Enforce least-privilege Action and Resource.');
      return;
    }

    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-sm dark:shadow-none">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <Cloud className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">SSRF Trace, Metadata Defense &amp; Active Containment</h3>
          </div>

          <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 font-mono text-xs space-y-1.5">
            <p className="text-rose-700 dark:text-rose-400 break-all">
              GET /api/preview?url=http://169.254.169.254/latest/meta-data/iam/security-credentials/web-role
            </p>
            <p className="text-slate-600 dark:text-slate-400 break-all">
              Response 200 OK (IMDSv1): &#123; &quot;AccessKeyId&quot;: &quot;ASIA...LEAKED&quot;, &quot;Expiration&quot;: &quot;+6h&quot;, &quot;Token&quot;: &quot;IQoJb3JpZ2lu...&quot; &#125;
            </p>
          </div>

          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">SSRF Egress Hardening (Allowlist + Post-DNS IP &amp; Redirect Checks)</p>
                <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                  Block 169.254.0.0/16, RFC 1918, loopback &amp; revalidate after DNS resolution and HTTP redirects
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
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {blockLinkLocal ? 'Blocked' : 'Permitted'}
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-medium text-slate-700 dark:text-slate-300">EC2 / Compute Instance Metadata Mode</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setImdsVersion('v1');
                  }}
                  className={`px-3 py-2 text-xs font-mono rounded-lg border ${
                    imdsVersion === 'v1'
                      ? 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-200'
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
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  IMDSv2 (HttpTokens: required)
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                Note: IMDSv2 protects EC2 metadata from headerless GET SSRF, but does <strong className="text-slate-800 dark:text-slate-300">not</strong> stop general SSRF to internal VPC services or header-injection SSRF.
              </p>
            </div>

            <div className="flex items-center justify-between gap-4 p-3.5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Revoke Already-Stolen STS Sessions &amp; Audit CloudTrail</p>
                <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                  Attach aws:TokenIssueTime deny policy for ASIA...LEAKED &amp; scope S3 access logs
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
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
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
        "DateLessThan": { "aws:TokenIssueTime": "2026-12-11T08:30:00Z" }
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
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-200'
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
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-200'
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
