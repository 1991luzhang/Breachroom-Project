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
    label: 'Naive Quote Strip Only',
    code: "db.query(\"SELECT id, role FROM users WHERE username = '\" + username.replace(\"'\", \"\") + \"'\")",
  },
  {
    id: 'prepared',
    label: 'Parameterized Prepared Statement',
    code: "db.execute('SELECT id, role FROM users WHERE username = ? AND status = ?', [username, 'active'])",
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room05SqlInjection({ onSolve, onMistake, onVerifySolution }: Props) {
  const [stage, setStage] = useState<'exploit' | 'patch'>('exploit');
  const [payloadInput, setPayloadInput] = useState("' OR '1'='1");
  const [exploitConfirmed, setExploitConfirmed] = useState(false);
  const [selectedPatch, setSelectedPatch] = useState<string>('concat');
  const [strictValidation, setStrictValidation] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const isTautology = /'\s*or\s*('1'\s*=\s*'1'?|1\s*=\s*1)/i.test(payloadInput);

  const testVulnerableQuery = () => {
    if (isTautology) {
      soundFX.click();
      setExploitConfirmed(true);
      setStage('patch');
      setFeedback({
        type: 'info',
        text: 'Injection confirmed: WHERE clause evaluated to TRUE and leaked admin session row. Now ship the parameterized fix.',
      });
    } else {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: "Payload didn't break out of the single-quoted SQL string. Try closing the quote and adding an OR tautology (e.g. ' OR '1'='1).",
      });
    }
  };

  const verifyPatch = async () => {
    if (submitting) return;
    if (selectedPatch !== 'prepared') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'That implementation still mixes untrusted input with SQL syntax. Use parameterized placeholders (?).',
      });
      return;
    }
    if (!strictValidation) {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Enable strict input allowlist validation alongside prepared statements for defense-in-depth.',
      });
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution(
          {
            exploitPayload: payloadInput,
            selectedPatch,
            strictValidation,
          },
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
            <h3 className="text-sm font-semibold text-slate-100">Live SQL Query Parser Sandbox</h3>
          </div>
          <span className="text-xs font-mono text-slate-400">
            {stage === 'exploit' ? 'Mode: Vulnerable Concatenation' : 'Mode: Patch Verification'}
          </span>
        </div>

        <div className="bg-slate-950 border border-slate-800 rounded-lg p-4 font-mono text-xs leading-relaxed">
          <span className="text-sky-400">SELECT</span> id, role <span className="text-sky-400">FROM</span> users{' '}
          <span className="text-sky-400">WHERE</span> username ={' '}
          <span className={isTautology && stage === 'exploit' ? 'text-rose-400 bg-rose-950/50 px-1 rounded' : 'text-emerald-300'}>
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
            <div className="flex flex-wrap gap-2 text-xs">
              <span className="text-slate-400">Quick test payloads:</span>
              {['j.miller', "' OR '1'='1", "' OR 1=1 --"].map((preset) => (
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
              Select the secure query implementation so the input <code className="text-amber-300">{payloadInput}</code> is treated strictly as literal data, never SQL code:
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
                <p className="text-xs font-semibold text-slate-200">Strict Username Allowlist Regex</p>
                <p className="text-xs font-mono text-slate-400">^[a-zA-Z0-9._-]&#123;3,32&#125;$</p>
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
