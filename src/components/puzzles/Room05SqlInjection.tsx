import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Code2, Database, Play, ShieldCheck } from 'lucide-react';
import {
  evaluateSimulatedSqlSandbox,
  ROOM5_SANDBOX_USERS,
  type Room5SandboxEvaluation,
} from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

const PATCH_OPTIONS = [
  {
    id: 'concat',
    label: 'Implementation A',
    code: "db.query(`SELECT id, role FROM users WHERE username = '${username}' AND status = 'active'`)",
  },
  {
    id: 'escape-naive',
    label: 'Implementation B',
    code: "db.query(\"SELECT id, role FROM users WHERE username = '\" + username.replace(\"'\", \"\") + \"'\")",
  },
  {
    id: 'prepared',
    label: 'Implementation C',
    code: "db.execute('SELECT id, role FROM users WHERE username = ? AND status = ?', [username, 'active'])",
  },
  {
    id: 'named_params',
    label: 'Implementation D',
    code: "db.query('SELECT id, role FROM users WHERE username = :username AND status = :status', { username, status: 'active' })",
  },
  {
    id: 'prepared_missing_status',
    label: 'Implementation E',
    code: "db.execute('SELECT id, role FROM users WHERE username = ?', [username])",
  },
];

const ORDINARY_TEST_INPUTS = ['j.miller', 's.patel', 'admin', 'guest'] as const;

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room05SqlInjection({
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
  const initialPayload =
    typeof initialSavedState?.payloadInput === 'string'
      ? initialSavedState.payloadInput
      : "' AND '1'='1";
  const initialExploitConfirmed = Boolean(initialSavedState?.exploitConfirmed);

  const [stage, setStage] = useState<'exploit' | 'patch'>(() =>
    initialSavedState?.stage === 'patch' && initialExploitConfirmed ? 'patch' : 'exploit'
  );
  const [payloadInput, setPayloadInput] = useState<string>(initialPayload);
  const [lastRunResult, setLastRunResult] = useState<Room5SandboxEvaluation | null>(() =>
    initialExploitConfirmed || initialSavedState?.hasRunQuery === true
      ? evaluateSimulatedSqlSandbox(initialPayload)
      : null
  );
  const [exploitConfirmed, setExploitConfirmed] = useState<boolean>(initialExploitConfirmed);
  const [selectedPatch, setSelectedPatch] = useState<string>(() => {
    const raw = initialSavedState?.selectedPatch;
    return typeof raw === 'string' && PATCH_OPTIONS.some((opt) => opt.id === raw) ? raw : 'concat';
  });
  const [strictValidation, setStrictValidation] = useState<boolean>(() =>
    Boolean(initialSavedState?.strictValidation)
  );
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      stage,
      payloadInput,
      exploitConfirmed,
      hasRunQuery: Boolean(lastRunResult),
      selectedPatch,
      strictValidation,
    });
  }, [stage, payloadInput, exploitConfirmed, lastRunResult, selectedPatch, strictValidation, onDraftChange]);

  const testVulnerableQuery = () => {
    if (readOnly) return;
    const result = evaluateSimulatedSqlSandbox(payloadInput);
    setLastRunResult(result);

    if (result.bypassed) {
      soundFX.click();
      setExploitConfirmed(true);
      setStage('patch');
      setFeedback({
        type: 'info',
        text: `Authentication bypass confirmed: ${result.summary} Now select and deploy a safe query implementation that preserves active-account authentication.`,
      });
    } else {
      soundFX.error();
      setFeedback({
        type: 'error',
        text: result.summary,
      });
    }
  };

  const verifyPatch = async () => {
    if (readOnly || submittingRef.current || submitting) return;

    const solution = {
      exploitPayload: payloadInput.trim(),
      selectedPatch,
      strictValidation,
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

    if (selectedPatch === 'prepared_missing_status') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'The selected query implementation does not satisfy the required authentication behavior.',
      });
      return;
    }

    if (selectedPatch !== 'prepared' && selectedPatch !== 'named_params') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'The selected query implementation does not adequately remediate the vulnerability.',
      });
      return;
    }

    setFeedback((prev) => (prev?.type === 'error' ? null : prev));
    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  const isHighlightedBypass = Boolean(lastRunResult?.bypassed && lastRunResult.interpolatedSql === `SELECT id, role FROM users WHERE username = '${payloadInput}' AND status = 'active';`);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button
          type="button"
          onClick={() => {
            soundFX.click();
            setStage('exploit');
          }}
          className={`${
            stage === 'exploit'
              ? 'text-sky-700 dark:text-sky-300 font-semibold'
              : 'text-emerald-700 dark:text-emerald-400 font-semibold hover:underline'
          }`}
        >
          Stage 1: Reproduce Auth Bypass {exploitConfirmed ? '(Verified)' : ''}
        </button>
        <span className="text-slate-400 dark:text-slate-600">/</span>
        <button
          type="button"
          disabled={!exploitConfirmed && !readOnly}
          onClick={() => {
            if (!exploitConfirmed && !readOnly) return;
            soundFX.click();
            setStage('patch');
          }}
          className={`${
            stage === 'patch'
              ? 'text-sky-700 dark:text-sky-300 font-semibold'
              : exploitConfirmed || readOnly
                ? 'text-slate-600 dark:text-slate-300 hover:underline'
                : 'text-slate-500 dark:text-slate-400 disabled:cursor-not-allowed'
          }`}
        >
          Stage 2: Query Implementation
        </button>
      </div>

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-sm dark:shadow-none">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Fictional Staging SQL Query Sandbox</h3>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            {stage === 'exploit' ? 'Mode: Vulnerable Concatenation' : 'Mode: Implementation Verification'}
          </span>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3.5">
          <div
            ref={leftPaneScrollRef}
            data-testid="room-left-scroll-pane"
            className="lg:col-span-7 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-1.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain"
          >
            <p className="font-semibold text-slate-800 dark:text-slate-200">
              Isolated Staging Login Handler (Simulated Assumptions)
            </p>
            <p>
              The server hardcodes the SQL query below and interpolates only your <code className="font-mono text-slate-900 dark:text-slate-200">username</code> form input inside single quotes. You cannot edit the SQL template directly. (Username lookup alone is not secure production authentication; password verification is omitted here solely to isolate the SQL injection mechanism.)
            </p>
            <p>
              <strong className="text-slate-800 dark:text-slate-200">Auth Decision &amp; Ordering:</strong> If the query returns at least one row, the handler mints a session for the <strong className="text-slate-800 dark:text-slate-200">first returned <code className="font-mono">(id, role)</code> row</strong>; 0 rows denies login. Standard SQL does not guarantee row order without <code className="font-mono">ORDER BY</code>; for reproducibility, this isolated simulator scans <code className="font-mono">users</code> in ascending <code className="font-mono">id</code> order unless <code className="font-mono">ORDER BY</code> is specified. Returning extra rows while still authenticating as the active user you typed is <strong className="text-slate-800 dark:text-slate-200">unauthorized record retrieval</strong>, not an authentication bypass.
            </p>
            <p>
              <strong className="text-slate-800 dark:text-slate-200">Simulated SQL Dialect Subset:</strong> Models a SQLite-like single-statement <code className="font-mono">SELECT</code> subset with standard three-valued <code className="font-mono">NULL</code>/<code className="font-mono">UNKNOWN</code> logic, <code className="font-mono">AND</code>/<code className="font-mono">OR</code>/<code className="font-mono">NOT</code> precedence, <code className="font-mono">IS [NOT] NULL/TRUE/FALSE</code>, <code className="font-mono">UNION [ALL] SELECT</code>, <code className="font-mono">ORDER BY</code>, <code className="font-mono">LIMIT</code>, and <code className="font-mono">--</code> / <code className="font-mono">#</code> / <code className="font-mono">/* */</code> comments.
            </p>
          </div>

          <div
            ref={rightPaneScrollRef}
            data-testid="room-right-scroll-pane"
            className="lg:col-span-5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain"
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Database className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              <span>Staging <code className="font-mono">users</code> Table</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-1 pr-2">id</th>
                    <th className="py-1 pr-2">username</th>
                    <th className="py-1 pr-2">role</th>
                    <th className="py-1">status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-slate-800 dark:text-slate-200">
                  {ROOM5_SANDBOX_USERS.map((u) => (
                    <tr key={u.id}>
                      <td className="py-1 pr-2 text-slate-500">{u.id}</td>
                      <td className="py-1 pr-2">{u.username}</td>
                      <td className="py-1 pr-2">{u.role}</td>
                      <td className="py-1">
                        <span
                          className={
                            u.status === 'active'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-rose-700 dark:text-rose-400 font-semibold'
                          }
                        >
                          {u.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
            <span>Server-Side Query Preview (read-only template · highlighted value = username input)</span>
          </div>
          <div className="bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg p-4 font-mono text-xs leading-relaxed text-slate-800 dark:text-slate-200 break-all">
            <span className="text-sky-700 dark:text-sky-400 font-semibold">SELECT</span> id, role <span className="text-sky-700 dark:text-sky-400 font-semibold">FROM</span> users{' '}
            <span className="text-sky-700 dark:text-sky-400 font-semibold">WHERE</span> username = &apos;
            <span
              className={
                isHighlightedBypass && stage === 'exploit'
                  ? 'text-rose-700 dark:text-rose-400 bg-rose-100 dark:bg-rose-950/50 px-1 rounded'
                  : 'text-amber-800 dark:text-amber-300 bg-amber-100/80 dark:bg-amber-950/50 px-1 rounded'
              }
            >
              {payloadInput}
            </span>
            &apos; <span className="text-sky-700 dark:text-sky-400 font-semibold">AND</span> status = &apos;active&apos;;
          </div>
        </div>

        {stage === 'exploit' ? (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label
                htmlFor="sqli-username-input"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300"
              >
                Login Form Input: <code className="font-mono text-sky-700 dark:text-sky-300">username</code>
              </label>
              <div className="flex flex-col sm:flex-row flex-wrap gap-2.5">
                <input
                  id="sqli-username-input"
                  type="text"
                  value={payloadInput}
                  readOnly={readOnly}
                  disabled={readOnly}
                  onChange={(e) => {
                    if (readOnly) return;
                    setPayloadInput(e.target.value);
                  }}
                  placeholder="Enter username input..."
                  className="flex-1 min-w-[200px] px-3.5 py-2.5 bg-white dark:bg-slate-950 disabled:bg-slate-50 dark:disabled:bg-slate-900/80 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
                />
                {saveProgressControl}
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={testVulnerableQuery}
                  className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2.5 text-sm font-semibold bg-amber-500 enabled:hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Play className="w-4 h-4" />
                  Execute Sandbox Query
                </button>
                {viewSolutionControl}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-600 dark:text-slate-400">Baseline test usernames:</span>
              {ORDINARY_TEST_INPUTS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return;
                    soundFX.click();
                    setPayloadInput(preset);
                  }}
                  className="px-2.5 py-1 bg-slate-100 dark:bg-slate-800 enabled:hover:bg-slate-200 dark:enabled:hover:bg-slate-700 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded font-mono text-slate-800 dark:text-slate-200"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 pt-2">
            <p className="text-xs text-slate-700 dark:text-slate-300">
              <strong className="text-slate-900 dark:text-slate-100">Primary Control &amp; Functional Integrity:</strong> The staging database driver supports both positional (<code className="font-mono">?</code>) and named (<code className="font-mono">:param</code>) parameter bindings. Select a query implementation below that binds <code className="text-amber-700 dark:text-amber-300 font-semibold">{payloadInput}</code> strictly as data and preserves the intended active-account authentication logic:
            </p>
            <div className="space-y-2.5">
              {PATCH_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return;
                    soundFX.click();
                    setSelectedPatch(opt.id);
                  }}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors disabled:cursor-not-allowed ${
                    selectedPatch === opt.id
                      ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-400 dark:border-sky-500/70'
                      : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 enabled:hover:border-slate-300 dark:enabled:hover:border-slate-700'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-200 mb-1">{opt.label}</p>
                  <code className="text-xs font-mono text-sky-700 dark:text-sky-300 break-all">{opt.code}</code>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-4 pt-1 bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Defense-in-Depth (Optional): Strict Username Allowlist Regex
                </p>
                <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                  ^[a-zA-Z0-9._-]&#123;3,32&#125;$ · Validates format, but never replaces parameterization
                </p>
              </div>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setStrictValidation((v) => !v);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                  strictValidation
                    ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                    : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                {strictValidation ? 'Enforced' : 'Disabled'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {saveProgressControl}
              <button
                type="button"
                onClick={verifyPatch}
                disabled={readOnly || submitting}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4" />
                {submitting ? 'Verifying...' : 'Deploy Patch & Unlock Door'}
              </button>
              {viewSolutionControl}
            </div>
          </div>
        )}

        {lastRunResult && (
          <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Simulated Query Execution Result
              </span>
              <span
                className={`text-xs font-mono font-semibold ${
                  lastRunResult.outcome === 'bypassed'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : lastRunResult.outcome === 'unauthorized_retrieval'
                      ? 'text-amber-700 dark:text-amber-300'
                      : lastRunResult.outcome === 'normal_login'
                        ? 'text-sky-700 dark:text-sky-300'
                        : 'text-rose-700 dark:text-rose-400'
                }`}
              >
                {lastRunResult.outcome === 'bypassed'
                  ? `Auth Bypass · Session Issued (id=${lastRunResult.authenticatedAs?.id}, role=${lastRunResult.authenticatedAs?.role})`
                  : lastRunResult.outcome === 'unauthorized_retrieval'
                    ? `Unauthorized Record Retrieval (No Auth Bypass) · First Row Remains ${lastRunResult.authenticatedAs?.username}`
                    : lastRunResult.outcome === 'normal_login'
                      ? `Normal Login (No Bypass) · ${lastRunResult.authenticatedAs?.username}`
                      : lastRunResult.outcome === 'syntax_error'
                        ? 'SQL Parser Error · Login Denied'
                        : '0 Rows Returned · Login Denied'}
              </span>
            </div>

            {lastRunResult.rows.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                      <th className="py-1 pr-3">id</th>
                      <th className="py-1 pr-3">role</th>
                      <th className="py-1">record context</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 text-slate-800 dark:text-slate-200">
                    {lastRunResult.rows.map((row, idx) => (
                      <tr key={`${String(row.id)}-${row.role}-${idx}`}>
                        <td className="py-1 pr-3">{String(row.id)}</td>
                        <td className="py-1 pr-3">{row.role}</td>
                        <td className="py-1 text-slate-500 dark:text-slate-400">
                          {row.synthetic
                            ? 'synthetic UNION row'
                            : `${row.username ?? 'unknown'} (${row.status ?? 'unknown'})${idx === 0 ? ' ← session issued' : ''}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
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
