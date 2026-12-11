import { useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Search } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

interface HashRecord {
  user: string;
  algorithm: string;
  salt: string;
  digest: string;
  crackedPlaintext: string | null;
}

const RECORDS: HashRecord[] = [
  {
    user: 'j.miller',
    algorithm: 'MD5 (Unsalted)',
    salt: 'None',
    digest: '5f4dcc3b5aa765d61d8327deb882cf99',
    crackedPlaintext: 'password',
  },
  {
    user: 'a.chen',
    algorithm: 'bcrypt ($2b$12)',
    salt: 'R9h/cIPz0gi.URNNX3kh2O',
    digest: '$2b$12$R9h/cIPz0gi.URNNX3kh2OPST9/PgBkqquzi.Ss7KIUgO2t0jWMUW',
    crackedPlaintext: null,
  },
  {
    user: 's.patel',
    algorithm: 'MD5 (Unsalted)',
    salt: 'None',
    digest: '5f4dcc3b5aa765d61d8327deb882cf99',
    crackedPlaintext: 'password',
  },
  {
    user: 'svc_backup',
    algorithm: 'MD5 (Unsalted)',
    salt: 'None',
    digest: 'e10adc3949ba59abbe56e057f20f883e',
    crackedPlaintext: '123456',
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room02Hashing({ onSolve, onMistake, onVerifySolution }: Props) {
  const [crackedUsers, setCrackedUsers] = useState<Record<string, string>>({});
  const [duplicatePasswordInput, setDuplicatePasswordInput] = useState('');
  const [selectedAlgo, setSelectedAlgo] = useState<'md5' | 'sha256' | 'bcrypt' | 'argon2id'>('md5');
  const [perUserSalt, setPerUserSalt] = useState(false);
  const [workFactor, setWorkFactor] = useState(6);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);

  const handleRainbowLookup = (record: HashRecord) => {
    soundFX.click();
    if (record.crackedPlaintext) {
      setCrackedUsers((prev) => ({ ...prev, [record.user]: record.crackedPlaintext! }));
      setFeedback({
        type: 'info',
        text: `Rainbow table match for ${record.user}: plaintext "${record.crackedPlaintext}" resolved in <1ms.`,
      });
    } else {
      setFeedback({
        type: 'info',
        text: `${record.user} uses salted bcrypt (cost 12): rainbow table lookup failed—precomputation defeated.`,
      });
    }
  };

  const handleSubmitPolicy = async () => {
    if (submitting) return;
    const cleanInput = duplicatePasswordInput.trim().toLowerCase();
    if (cleanInput !== 'password') {
      soundFX.error();
      setMistakes((m) => m + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Enter the exact shared plaintext password cracked from j.miller and s.patel via the Rainbow Table.',
      });
      return;
    }

    if (selectedAlgo !== 'argon2id' && selectedAlgo !== 'bcrypt') {
      soundFX.error();
      setMistakes((m) => m + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Legacy MD5 and raw SHA-256 are too fast on GPUs. Choose Argon2id or bcrypt.',
      });
      return;
    }

    if (!perUserSalt) {
      soundFX.error();
      setMistakes((m) => m + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Per-user cryptographic salting must be enabled so identical passwords never produce identical hashes.',
      });
      return;
    }

    if (workFactor < 12) {
      soundFX.error();
      setMistakes((m) => m + 1);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Work factor is too weak against modern GPU rigs. Raise work factor to at least 12.',
      });
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution(
          {
            duplicatePassword: duplicatePasswordInput,
            algorithm: selectedAlgo,
            perUserSalt,
            workFactor,
          },
          payload
        );
        if (!res.ok) {
          soundFX.error();
          setMistakes((m) => m + 1);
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
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-200">Leaked Legacy Auth Table</span>
          <span className="text-xs text-slate-400">Test Rainbow Table resistance per row</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/60 text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Account</th>
                <th className="py-2.5 px-4 font-medium">Algorithm</th>
                <th className="py-2.5 px-4 font-medium">Salt</th>
                <th className="py-2.5 px-4 font-medium">Stored Digest</th>
                <th className="py-2.5 px-4 font-medium">Lookup Result</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {RECORDS.map((row) => {
                const cracked = crackedUsers[row.user];
                return (
                  <tr key={row.user} className="hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono text-slate-200">{row.user}</td>
                    <td className="py-3 px-4 text-slate-300">{row.algorithm}</td>
                    <td className="py-3 px-4 font-mono text-slate-400">{row.salt}</td>
                    <td className="py-3 px-4 font-mono text-slate-300 max-w-[240px] truncate">{row.digest}</td>
                    <td className="py-3 px-4 font-mono">
                      {cracked ? (
                        <span className="text-rose-400 font-semibold">{cracked}</span>
                      ) : (
                        <span className="text-slate-500">Unchecked</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleRainbowLookup(row)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Search className="w-3.5 h-3.5 text-sky-400" />
                        Run Lookup
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">1. Compromised Shared Password</h3>
          </div>
          <p className="text-xs text-slate-400 leading-relaxed">
            Notice two accounts share an identical MD5 digest. Run the rainbow lookup and enter their leaked plaintext password to revoke it.
          </p>
          <input
            type="text"
            value={duplicatePasswordInput}
            onChange={(e) => setDuplicatePasswordInput(e.target.value)}
            placeholder="Enter cracked shared password..."
            className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
          />
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-slate-100">2. Configure Hardened Vault Policy</h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['md5', 'sha256', 'bcrypt', 'argon2id'] as const).map((algo) => (
              <button
                key={algo}
                type="button"
                onClick={() => {
                  soundFX.click();
                  setSelectedAlgo(algo);
                }}
                className={`px-3 py-2 text-xs font-mono rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  selectedAlgo === algo
                    ? 'bg-sky-500/20 border-sky-400 text-sky-200'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {algo}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div>
              <p className="text-xs font-medium text-slate-200">Per-User Cryptographic Salt</p>
              <p className="text-xs text-slate-400">Prevents rainbow tables & duplicate digest leaks</p>
            </div>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setPerUserSalt((v) => !v);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                perUserSalt
                  ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {perUserSalt ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-300">Work Factor / Cost Parameter</span>
              <span className="font-mono text-sky-300 tabular-nums">Cost: {workFactor}</span>
            </div>
            <input
              type="range"
              min={4}
              max={16}
              value={workFactor}
              onChange={(e) => setWorkFactor(Number(e.target.value))}
              className="w-full accent-sky-400"
            />
          </div>

          <button
            type="button"
            onClick={handleSubmitPolicy}
            disabled={submitting}
            className="w-full py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
          >
            {submitting ? 'Verifying...' : 'Rotate Credentials & Unlock Door'}
          </button>
        </div>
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
