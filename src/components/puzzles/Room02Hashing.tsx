import { useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, KeyRound, Search } from 'lucide-react';
import { normalizeCampaignPassword } from '../../../shared/campaignNormalization';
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

export function Room02Hashing({
  onSolve,
  onMistake,
  onCaptureSolution,
  onVerifySolution,
  viewSolutionControl,
}: Props) {
  const [crackedUsers, setCrackedUsers] = useState<Record<string, string>>({});
  const [duplicatePasswordInput, setDuplicatePasswordInput] = useState('');
  const [selectedAlgo, setSelectedAlgo] = useState<'md5' | 'sha256' | 'bcrypt' | 'argon2id'>('md5');
  const [perUserSalt, setPerUserSalt] = useState(false);

  // Separate algorithm-specific parameters (never apply bcrypt cost to Argon2id)
  const [bcryptCost, setBcryptCost] = useState(8);
  const [argon2MemoryMiB, setArgon2MemoryMiB] = useState(8);
  const [argon2Iterations, setArgon2Iterations] = useState(1);
  const [argon2Parallelism, setArgon2Parallelism] = useState(1);

  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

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
        text: `${record.user} uses salted bcrypt ($2b$12): unique random salt defeats precomputed rainbow tables.`,
      });
    }
  };

  const handleSubmitPolicy = async () => {
    if (submittingRef.current || submitting) return;
    const cleanInput = normalizeCampaignPassword(duplicatePasswordInput);

    const solutionData =
      selectedAlgo === 'argon2id'
        ? {
            duplicatePassword: cleanInput,
            algorithm: selectedAlgo,
            perUserSalt,
            argon2MemoryMiB,
            argon2Iterations,
            argon2Parallelism,
          }
        : {
            duplicatePassword: cleanInput,
            algorithm: selectedAlgo,
            perUserSalt,
            bcryptCost,
          };

    if (onVerifySolution) {
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const res = await onVerifySolution(solutionData, { mistakes: mistakesRef.current });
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
        onCaptureSolution?.(solutionData);
        soundFX.unlock();
        onSolve({ mistakes: mistakesRef.current });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    if (!cleanInput) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Enter the cracked shared password found in the leaked unsalted MD5 hashes before rotating credentials.',
      });
      return;
    }

    if (cleanInput !== 'password') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Compromised shared password is incorrect. Enter the exact shared plaintext cracked from j.miller and s.patel via the Rainbow Table.',
      });
      return;
    }

    if (selectedAlgo !== 'argon2id' && selectedAlgo !== 'bcrypt') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'MD5 and raw SHA-256 are fast general-purpose hashes vulnerable to GPU cracking. Choose Argon2id or bcrypt.',
      });
      return;
    }

    if (!perUserSalt) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'Unique per-user cryptographic salting must be enabled so identical passwords never produce identical hashes.',
      });
      return;
    }

    if (selectedAlgo === 'bcrypt' && bcryptCost < 12) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setFeedback({
        type: 'error',
        text: 'bcrypt logarithmic cost factor is too low against modern GPUs. Raise bcrypt cost to at least 12 (2^12 iterations).',
      });
      return;
    }

    if (selectedAlgo === 'argon2id') {
      const meetsBaseline =
        (argon2MemoryMiB >= 19 && argon2Iterations >= 2) ||
        (argon2MemoryMiB >= 46 && argon2Iterations >= 1);
      if (!meetsBaseline || argon2Parallelism < 1) {
        soundFX.error();
        mistakesRef.current += 1;
        setMistakes(mistakesRef.current);
        onMistake?.();
        setFeedback({
          type: 'error',
          text: 'Argon2id configuration is below OWASP baseline: configure at least 19 MiB memory with >= 2 iterations (or >= 46 MiB with >= 1 iteration) and parallelism >= 1.',
        });
        return;
      }
    }

    onCaptureSolution?.(solutionData);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm dark:shadow-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Leaked Legacy Auth Table</span>
          <span className="text-xs text-slate-500 dark:text-slate-400">Test Rainbow Table resistance per row</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950/60 text-slate-600 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-4 font-medium">Account</th>
                <th className="py-2.5 px-4 font-medium">Algorithm</th>
                <th className="py-2.5 px-4 font-medium">Salt</th>
                <th className="py-2.5 px-4 font-medium">Stored Digest</th>
                <th className="py-2.5 px-4 font-medium">Lookup Result</th>
                <th className="py-2.5 px-4 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70">
              {RECORDS.map((row) => {
                const cracked = crackedUsers[row.user];
                return (
                  <tr key={row.user} className="hover:bg-slate-50 dark:hover:bg-slate-800/30">
                    <td className="py-3 px-4 font-mono text-slate-800 dark:text-slate-200">{row.user}</td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{row.algorithm}</td>
                    <td className="py-3 px-4 font-mono text-slate-600 dark:text-slate-400">{row.salt}</td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300 max-w-[240px] truncate">{row.digest}</td>
                    <td className="py-3 px-4 font-mono">
                      {cracked ? (
                        <span className="text-rose-600 dark:text-rose-400 font-semibold">{cracked}</span>
                      ) : (
                        <span className="text-slate-500">Unchecked</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => handleRainbowLookup(row)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Search className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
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
        <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-sm dark:shadow-none">
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">1. Compromised Shared Password</h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Notice two accounts share an identical MD5 digest because no per-user salt was applied. Run the rainbow lookup and enter their leaked plaintext password to revoke it.
          </p>
          <input
            type="text"
            value={duplicatePasswordInput}
            onChange={(e) => setDuplicatePasswordInput(e.target.value)}
            placeholder="Enter cracked shared password..."
            className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
          />

          <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <p className="font-semibold text-slate-800 dark:text-slate-200">Hashing vs. Encryption &amp; Algorithm Trade-Offs</p>
            <p>
              <strong className="text-slate-800 dark:text-slate-300">Password hashing</strong> is one-way (irreversible); encryption is two-way and unsuitable for password storage because compromised keys expose every password.
            </p>
            <p>
              <strong className="text-slate-800 dark:text-slate-300">Argon2id</strong> is memory-hard (tunes RAM, iterations, and lanes independently), resisting GPU/ASIC cracking rigs better than CPU-bound hashes at the cost of higher server RAM per login.
            </p>
            <p>
              <strong className="text-slate-800 dark:text-slate-300">bcrypt</strong> is widely supported with a logarithmic cost factor (<code className="text-slate-800 dark:text-slate-300">2^cost</code> rounds) and low RAM overhead, but silently truncates passwords beyond 72 bytes and offers weaker ASIC resistance than Argon2id.
            </p>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 shadow-sm dark:shadow-none">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">2. Configure Hardened Vault Policy</h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['md5', 'sha256', 'bcrypt', 'argon2id'] as const).map((algo) => (
              <button
                key={algo}
                type="button"
                onClick={() => {
                  soundFX.click();
                  setSelectedAlgo(algo);
                  setFeedback(null);
                }}
                className={`px-3 py-2 text-xs font-mono rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                  selectedAlgo === algo
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-500 dark:border-sky-400 text-sky-800 dark:text-sky-200 font-semibold'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {algo}
              </button>
            ))}
          </div>

          <div className="flex items-center justify-between gap-4 pt-1">
            <div>
              <p className="text-xs font-medium text-slate-800 dark:text-slate-200">Unique Per-User Cryptographic Salt</p>
              <p className="text-xs text-slate-600 dark:text-slate-400">128-bit+ CSPRNG salt per account defeats rainbow tables &amp; duplicate hash exposure</p>
            </div>
            <button
              type="button"
              onClick={() => {
                soundFX.click();
                setPerUserSalt((v) => !v);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                perUserSalt
                  ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                  : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
              }`}
            >
              {perUserSalt ? 'Enabled' : 'Disabled'}
            </button>
          </div>

          {selectedAlgo === 'bcrypt' && (
            <div className="space-y-2 p-3.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg">
              <div className="flex items-center justify-between text-xs">
                <label htmlFor="bcrypt-cost-slider" className="text-slate-700 dark:text-slate-300 font-medium">
                  bcrypt Logarithmic Cost Factor (2^cost rounds)
                </label>
                <span className="font-mono text-sky-700 dark:text-sky-300 tabular-nums font-semibold">Cost: {bcryptCost}</span>
              </div>
              <input
                id="bcrypt-cost-slider"
                type="range"
                min={6}
                max={16}
                value={bcryptCost}
                onChange={(e) => setBcryptCost(Number(e.target.value))}
                className="w-full accent-sky-600 dark:accent-sky-400"
              />
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Recommended: cost 12–14 (each +1 doubles CPU work). Note: bcrypt truncates inputs at 72 bytes.
              </p>
            </div>
          )}

          {selectedAlgo === 'argon2id' && (
            <div className="space-y-3 p-3.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg">
              <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                Argon2id Independent Parameters (Memory-Hard KDF)
              </p>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <label htmlFor="argon2-mem-slider" className="text-slate-700 dark:text-slate-300">Memory Cost (m)</label>
                  <span className="font-mono text-sky-700 dark:text-sky-300 tabular-nums font-semibold">{argon2MemoryMiB} MiB</span>
                </div>
                <input
                  id="argon2-mem-slider"
                  type="range"
                  min={8}
                  max={128}
                  step={1}
                  value={argon2MemoryMiB}
                  onChange={(e) => setArgon2MemoryMiB(Number(e.target.value))}
                  className="w-full accent-sky-600 dark:accent-sky-400"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="argon2-iter-slider" className="text-slate-700 dark:text-slate-300">Iterations (t)</label>
                    <span className="font-mono text-sky-700 dark:text-sky-300 tabular-nums font-semibold">{argon2Iterations}</span>
                  </div>
                  <input
                    id="argon2-iter-slider"
                    type="range"
                    min={1}
                    max={6}
                    value={argon2Iterations}
                    onChange={(e) => setArgon2Iterations(Number(e.target.value))}
                    className="w-full accent-sky-600 dark:accent-sky-400"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <label htmlFor="argon2-par-slider" className="text-slate-700 dark:text-slate-300">Parallelism (p)</label>
                    <span className="font-mono text-sky-700 dark:text-sky-300 tabular-nums font-semibold">{argon2Parallelism}</span>
                  </div>
                  <input
                    id="argon2-par-slider"
                    type="range"
                    min={1}
                    max={4}
                    value={argon2Parallelism}
                    onChange={(e) => setArgon2Parallelism(Number(e.target.value))}
                    className="w-full accent-sky-600 dark:accent-sky-400"
                  />
                </div>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-400">
                OWASP baseline: &gt;= 19 MiB with t &gt;= 2 (or &gt;= 46 MiB with t &gt;= 1), p &gt;= 1. Argon2id does not use a bcrypt work factor.
              </p>
            </div>
          )}

          {(selectedAlgo === 'md5' || selectedAlgo === 'sha256') && (
            <div className="p-3.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-600 dark:text-slate-400">
              {selectedAlgo.toUpperCase()} has no tunable work factor or memory hardness—modern GPUs evaluate billions of guesses per second even when salted.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleSubmitPolicy}
              disabled={submitting}
              className="inline-flex items-center justify-center min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              {submitting ? 'Verifying...' : 'Rotate Credentials & Unlock Door'}
            </button>
            {viewSolutionControl}
          </div>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2.5 p-3.5 rounded-lg border text-sm ${
            feedback.type === 'error'
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200'
              : 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800/80 text-sky-800 dark:text-sky-200'
          }`}
        >
          {feedback.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}
    </div>
  );
}
