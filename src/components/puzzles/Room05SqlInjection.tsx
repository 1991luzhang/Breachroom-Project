import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Code2, Play, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

const PATCH_OPTIONS = [
  {
    id: 'concat',
    label: 'Template Concatenation (Vulnerable)',
    code: "db.query(`SELECT id, role FROM users WHERE username = '${username}' AND status = 'active'`)",
  },
  {
    id: 'escape-naive',
    label: 'Naive Quote Strip Only (Bypassable)',
    code: "db.query(\"SELECT id, role FROM users WHERE username = '\" + username.replace(\"'\", \"\") + \"'\")",
  },
  {
    id: 'prepared',
    label: 'Parameterized Prepared Statement',
    code: "db.execute('SELECT id, role FROM users WHERE username = ? AND status = ?', [username, 'active'])",
  },
  {
    id: 'named_params',
    label: 'Named Bound Parameters / ORM Query',
    code: "db.query('SELECT id, role FROM users WHERE username = :username AND status = :status', { username, status: 'active' })",
  },
];

const ACTIVE_SANDBOX_USERS = new Set(['admin', 'j.miller', 's.patel', 'svc_audit']);

function evaluateSqlSandbox(rawInput: string): { bypassed: boolean; summary: string } {
  const input = rawInput.slice(0, 200).trim();
  if (!input.includes("'")) {
    return { bypassed: false, summary: 'Input stayed inside the single-quoted SQL string literal.' };
  }
  const quoteIdx = input.indexOf("'");
  const beforeQuote = input.slice(0, quoteIdx).trim().toLowerCase();
  const afterQuote = input.slice(quoteIdx + 1).trim();
  if (!afterQuote) {
    return { bypassed: false, summary: 'Closing quote caused a SQL syntax error without altering query logic.' };
  }

  if (ACTIVE_SANDBOX_USERS.has(beforeQuote) && /^(--|#|\/\*)/.test(afterQuote)) {
    return {
      bypassed: true,
      summary: `Comment truncation bypassed the trailing AND status = 'active' check for account "${beforeQuote}".`,
    };
  }

  const orMatch = /^(?:or|\|\|)\s+(.+)$/i.exec(afterQuote);
  if (orMatch) {
    const expr = orMatch[1].replace(/(--|#|\/\*).*$/, '').trim();
    if (/^true\b/i.test(expr) || (/^1\b/.test(expr) && !/^1\s*=\s*0/i.test(expr)) || /^not\s+false\b/i.test(expr)) {
      return {
        bypassed: true,
        summary: 'Boolean OR tautology forced the WHERE predicate to evaluate TRUE and returned privileged rows.',
      };
    }
    const strEq = /^'([^']*)'\s*=\s*'([^']*)'?/.exec(expr);
    if (strEq && strEq[1] === strEq[2]) {
      return {
        bypassed: true,
        summary: 'String equality tautology forced the WHERE predicate to evaluate TRUE and returned privileged rows.',
      };
    }
    const numCmp = /^(-?\d+)\s*(=|!=|<>|>|<|>=|<=)\s*(-?\d+)/.exec(expr);
    if (numCmp) {
      const a = Number(numCmp[1]);
      const op = numCmp[2];
      const b = Number(numCmp[3]);
      const holds =
        (op === '=' && a === b) ||
        ((op === '!=' || op === '<>') && a !== b) ||
        (op === '>' && a > b) ||
        (op === '<' && a < b) ||
        (op === '>=' && a >= b) ||
        (op === '<=' && a <= b);
      if (holds) {
        return {
          bypassed: true,
          summary: 'Numeric comparison tautology forced the WHERE predicate to evaluate TRUE and returned privileged rows.',
        };
      }
    }
  }

  if (/^union\s+(all\s+)?select\s+/i.test(afterQuote)) {
    return {
      bypassed: true,
      summary: 'UNION SELECT appended a synthetic result row to the authentication query.',
    };
  }

  return { bypassed: false, summary: 'SQL parser rejected or returned zero rows for this input.' };
}

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room05SqlInjection({ onSolve, onMistake, onCaptureSolution, onVerifySolution }: Props) {
  const [stage, setStage] = useState<'exploit' | 'patch'>('exploit');
  const [payloadInput, setPayloadInput] = useState("' OR '1'='1");
  const [exploitConfirmed, setExploitConfirmed] = useState(false);
  const [selectedPatch, setSelectedPatch] = useState<string>('concat');
  const [strictValidation, setStrictValidation] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const evalResult = evaluateSqlSandbox(payloadInput);

  const testVulnerableQuery = () => {
    if (evalResult.bypassed) {
      soundFX.click();
      setExploitConfirmed(true);
      setStage('patch');
      setFeedback({
        type: 'info',
        text: `Injection confirmed: ${evalResult.summary} Now deploy a parameterized fix.`,
      });
    } else {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: `${evalResult.summary} Try a tautology (' OR '1'='1, ' OR TRUE --, ' OR 2>1 --) or comment bypass (admin' --).`,
      });
    }
  };

  const verifyPatch = async () => {
    if (submitting) return;
    if (selectedPatch !== 'prepared' && selectedPatch !== 'named_params') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'That implementation still mixes untrusted input with SQL syntax. Choose Positional Prepared Statements or Named Bound Parameters.',
      });
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    const solution = {
      exploitPayload: payloadInput,
      selectedPatch,
      strictValidation,
    };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution(
          solution,
          payload
        );
        if (!res.ok) {
          soundFX.error();
          setMistakes((c) => c + 1);
          setFeedback({ type: 'error', text: res.error || 'Server verification failed.' });
          return;
        }
      } finally {
        setSubmitting(false);
      }
    }

    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve(payload);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 text-xs">
        <span className={stage === 'exploit' ? 'text-sky-300 font-semibold' : 'text-emerald-400 font-semibold'}>
          Stage 1: Reproduce Injection {exploitConfirmed ? '(Verified)' : ''}
        </span>
        <span className="text-slate-600">/</span>
        <span className={stage === 'patch' ? 'text-sky-300 font-semibold' : 'text-slate-400'}>
          Stage 2: Parameterized Patch
        </span>
      </div>

      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Code2 className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">Fictional Staging SQL Query Sandbox</h3>
          </div>
          <span className="text-xs font-mono text-slate-400">
            {stage === 'exploit' ? 'Mode: Vulnerable Concatenation' : 'Mode: Patch Verification'}
          </span>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-lg p-4 font-mono text-xs leading-relaxed">
          <span className="text-sky-400">SELECT</span> id, role <span className="text-sky-400">FROM</span> users{' '}
          <span className="text-sky-400">WHERE</span> username ={' '}
          <span className={evalResult.bypassed && stage === 'exploit' ? 'text-rose-400 bg-rose-950/50 px-1 rounded' : 'text-emerald-300'}>
            &apos;{payloadInput}&apos;
          </span>{' '}
          <span className="text-sky-400">AND</span> status = &apos;active&apos;;
        </div>

        {stage === 'exploit' ? (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                value={payloadInput}
                onChange={(e) => setPayloadInput(e.target.value)}
                placeholder="Enter SQLi test string..."
                className="flex-1 px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-sm font-mono text-slate-100 focus:border-sky-500"
              />
              <button
                type="button"
                onClick={testVulnerableQuery}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold bg-amber-500 hover:bg-amber-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Execute Sandbox Query
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">Sample test inputs:</span>
              {['j.miller', "' OR '1'='1", "' OR 1=1 --", "admin' --", "' OR TRUE --"].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setPayloadInput(preset);
                  }}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded font-mono text-slate-200"
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4 pt-2">
            <p className="text-xs text-slate-300">
              <strong className="text-slate-100">Primary Control:</strong> Choose a parameterized query implementation so <code className="text-amber-300">{payloadInput}</code> is bound strictly as literal data, never parsed as SQL syntax:
            </p>
            <div className="space-y-2.5">
              {PATCH_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setSelectedPatch(opt.id);
                  }}
                  className={`w-full text-left p-3.5 rounded-lg border transition-colors ${
                    selectedPatch === opt.id
                      ? 'bg-sky-950/40 border-sky-500/70'
                      : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-200 mb-1">{opt.label}</p>
                  <code className="text-xs font-mono text-sky-300 break-all">{opt.code}</code>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between gap-4 pt-1 bg-slate-950/50 border border-slate-800 rounded-lg p-3.5">
              <div>
                <p className="text-xs font-semibold text-slate-200">
                  Defense-in-Depth (Optional): Strict Username Allowlist Regex
                </p>
                <p className="text-xs font-mono text-slate-400">
                  ^[a-zA-Z0-9._-]&#123;3,32&#125;$ · Validates format, but never replaces parameterization
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setStrictValidation((v) => !v);
                }}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  strictValidation
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                {strictValidation ? 'Enforced' : 'Disabled'}
              </button>
            </div>

            <button
              type="button"
              onClick={verifyPatch}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 w-full py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'Verifying...' : 'Deploy Patch & Unlock Door'}
            </button>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2.5 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'error'
              ? 'bg-rose-950/40 border-rose-800/80 text-rose-200'
              : 'bg-sky-950/40 border-sky-800/80 text-sky-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-sky-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
