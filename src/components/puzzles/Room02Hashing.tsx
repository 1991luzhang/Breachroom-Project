import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, KeyRound, Search } from 'lucide-react';
import { normalizeCampaignPassword } from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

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
  saveProgressControl,
  viewSolutionControl,
  readOnly = false,
  initialSavedState = null,
  onDraftChange,
  attemptsRemaining,
  maxAttempts = 3,
  isReplay = false,
}: Props) {
  const leftPaneScrollRef = useIsolatedPaneScroll<HTMLDivElement>(768);
  const rightPaneScrollRef = useIsolatedPaneScroll<HTMLDivElement>(768);
  const [crackedUsers, setCrackedUsers] = useState<Record<string, string>>(() => {
    const raw = initialSavedState?.crackedUsers;
    if (!raw || typeof raw !== 'object') return {};
    const out: Record<string, string> = {};
    for (const rec of RECORDS) {
      const val = (raw as Record<string, unknown>)[rec.user];
      if (typeof val === 'string' && val.length > 0) {
        out[rec.user] = val;
      }
    }
    return out;
  });
  const [duplicatePasswordInput, setDuplicatePasswordInput] = useState<string>(() =>
    typeof initialSavedState?.duplicatePasswordInput === 'string'
      ? initialSavedState.duplicatePasswordInput
      : ''
  );
  const [selectedAlgo, setSelectedAlgo] = useState<'md5' | 'sha256' | 'bcrypt' | 'argon2id'>(() => {
    const raw = initialSavedState?.selectedAlgo;
    return raw === 'md5' || raw === 'sha256' || raw === 'bcrypt' || raw === 'argon2id' ? raw : 'md5';
  });
  const [perUserSalt, setPerUserSalt] = useState<boolean>(() =>
    Boolean(initialSavedState?.perUserSalt)
  );

  // Separate algorithm-specific parameters (never apply bcrypt cost to Argon2id)
  const [bcryptCost, setBcryptCost] = useState<number>(() => {
    const raw = Number(initialSavedState?.bcryptCost);
    return Number.isFinite(raw) ? Math.min(16, Math.max(6, Math.round(raw))) : 8;
  });
  const [argon2MemoryMiB, setArgon2MemoryMiB] = useState<number>(() => {
    const raw = Number(initialSavedState?.argon2MemoryMiB);
    return Number.isFinite(raw) ? Math.min(128, Math.max(8, Math.round(raw))) : 8;
  });
  const [argon2Iterations, setArgon2Iterations] = useState<number>(() => {
    const raw = Number(initialSavedState?.argon2Iterations);
    return Number.isFinite(raw) ? Math.min(6, Math.max(1, Math.round(raw))) : 1;
  });
  const [argon2Parallelism, setArgon2Parallelism] = useState<number>(() => {
    const raw = Number(initialSavedState?.argon2Parallelism);
    return Number.isFinite(raw) ? Math.min(4, Math.max(1, Math.round(raw))) : 1;
  });

  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; text: string } | null>(null);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      crackedUsers,
      duplicatePasswordInput,
      selectedAlgo,
      perUserSalt,
      bcryptCost,
      argon2MemoryMiB,
      argon2Iterations,
      argon2Parallelism,
    });
  }, [
    crackedUsers,
    duplicatePasswordInput,
    selectedAlgo,
    perUserSalt,
    bcryptCost,
    argon2MemoryMiB,
    argon2Iterations,
    argon2Parallelism,
    onDraftChange,
  ]);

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
    if (readOnly || submittingRef.current || submitting) return;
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
        setFeedback((prev) => (prev?.type === 'error' ? null : prev));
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
        text: 'No shared password has been entered yet.',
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
        text: 'The submitted shared password is incorrect.',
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
        text: 'The selected password hashing algorithm does not meet policy requirements.',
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
        text: 'The salt configuration does not meet policy requirements.',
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
        text: 'The configured bcrypt cost factor does not meet policy requirements.',
      });
      return;
    }

    if (selectedAlgo === 'argon2id') {
      const meetsBaseline =
        (argon2MemoryMiB >= 46 && argon2Iterations >= 1) ||
        (argon2MemoryMiB >= 19 && argon2Iterations >= 2) ||
        (argon2MemoryMiB >= 12 && argon2Iterations >= 3) ||
        (argon2MemoryMiB >= 9 && argon2Iterations >= 4) ||
        (argon2MemoryMiB >= 7 && argon2Iterations >= 5);
      if (!meetsBaseline || argon2Parallelism < 1) {
        soundFX.error();
        mistakesRef.current += 1;
        setMistakes(mistakesRef.current);
        onMistake?.();
        setFeedback({
          type: 'error',
          text: 'The configured Argon2id parameters do not meet policy requirements.',
        });
        return;
      }
    }

    setFeedback((prev) => (prev?.type === 'error' ? null : prev));
    onCaptureSolution?.(solutionData);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1.5">
        <p className="font-semibold text-slate-800 dark:text-slate-200">
          Policy Evidence · Acme Corp Password Storage Standard (SEC-STD-204)
        </p>
        <p>
          <strong className="text-slate-800 dark:text-slate-300">Universal Security Guidance (OWASP):</strong> Store passwords with a dedicated password KDF and a unique per-user cryptographic salt (≥128-bit CSPRNG). OWASP interactive minimums for Argon2id include <code className="font-mono text-slate-800 dark:text-slate-200">m≥46 MiB, t≥1</code>; <code className="font-mono text-slate-800 dark:text-slate-200">m≥19 MiB, t≥2</code>; <code className="font-mono text-slate-800 dark:text-slate-200">m≥12 MiB, t≥3</code>; <code className="font-mono text-slate-800 dark:text-slate-200">m≥9 MiB, t≥4</code>; or <code className="font-mono text-slate-800 dark:text-slate-200">m≥7 MiB, t≥5</code> (OWASP baseline <code className="font-mono text-slate-800 dark:text-slate-200">p=1</code>; policy permits <code className="font-mono text-slate-800 dark:text-slate-200">p≥1</code>), and a general floor of cost 10 for bcrypt.
        </p>
        <p>
          <strong className="text-slate-800 dark:text-slate-300">Organizational Policy (SEC-STD-204):</strong> Acme Corp requires either an OWASP-compliant Argon2id profile or, for legacy-compatible services, bcrypt with a logarithmic cost factor of at least <code className="font-mono text-slate-800 dark:text-slate-200">12</code> (stricter than OWASP&apos;s general floor). General-purpose fast hashes (MD5, SHA-256) are prohibited.
        </p>
      </div>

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
        <div
          ref={leftPaneScrollRef}
          data-testid="room-left-scroll-pane"
          className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 md:max-h-[calc(100vh-7rem)] md:overflow-y-auto md:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">1. Compromised Shared Password</h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Compare the stored digests across accounts. When two accounts share an identical unsalted digest, those <strong className="text-slate-800 dark:text-slate-200">duplicate digests</strong> strongly suggest password reuse rather than a cryptographic hash collision, and candidate verification confirms the shared plaintext. Run lookup checks and enter the verified reused plaintext password to revoke it.
          </p>
          <input
            type="text"
            value={duplicatePasswordInput}
            readOnly={readOnly}
            disabled={readOnly}
            onChange={(e) => {
              if (readOnly) return;
              setDuplicatePasswordInput(e.target.value);
            }}
            placeholder="Enter cracked shared password..."
            className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-950 disabled:bg-slate-50 dark:disabled:bg-slate-900/80 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
          />

          <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-2 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <p className="font-semibold text-slate-800 dark:text-slate-200">Hashing Concepts &amp; Algorithm Characteristics</p>
            <p>
              <strong className="text-slate-800 dark:text-slate-300">Password hashing vs. encryption:</strong> Password hashing is one-way (irreversible); encryption is two-way and unsuitable for password storage because key compromise exposes every password.
            </p>
            <p>
              <strong className="text-slate-800 dark:text-slate-300">Duplicate digests vs. collisions:</strong> Identical unsalted digests (duplicate digests) strongly suggest password reuse in practice, though because MD5 is broken for collision resistance, candidate verification is what confirms verified password reuse. A cryptographic collision occurs only when two <em>distinct</em> inputs hash to the same digest.
            </p>
            <p>
              <strong className="text-slate-800 dark:text-slate-300">KDF trade-offs:</strong> Argon2id tunes memory, iterations, and lanes independently to resist GPU/ASIC cracking; bcrypt uses a logarithmic CPU work factor (<code className="text-slate-800 dark:text-slate-300">2^cost</code> rounds) with lower RAM cost but silently truncates inputs beyond 72 bytes.
            </p>
          </div>
        </div>

        <div
          ref={rightPaneScrollRef}
          data-testid="room-right-scroll-pane"
          className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 md:max-h-[calc(100vh-7rem)] md:overflow-y-auto md:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">2. Configure Hardened Vault Policy</h3>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {(['md5', 'sha256', 'bcrypt', 'argon2id'] as const).map((algo) => (
              <button
                key={algo}
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setSelectedAlgo(algo);
                  setFeedback(null);
                }}
                className={`px-3 py-2 text-xs font-mono rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                  selectedAlgo === algo
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-500 dark:border-sky-400 text-sky-800 dark:text-sky-200 font-semibold'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400 enabled:hover:text-slate-900 dark:enabled:hover:text-slate-200'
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
              disabled={readOnly}
              onClick={() => {
                if (readOnly) return;
                soundFX.click();
                setPerUserSalt((v) => !v);
              }}
              className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                perUserSalt
                  ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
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
                disabled={readOnly}
                value={bcryptCost}
                onChange={(e) => {
                  if (readOnly) return;
                  setBcryptCost(Number(e.target.value));
                }}
                className="w-full accent-sky-600 dark:accent-sky-400 disabled:cursor-not-allowed"
              />
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Each +1 increases CPU work exponentially (2^cost rounds). Note: bcrypt truncates inputs at 72 bytes.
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
                  disabled={readOnly}
                  value={argon2MemoryMiB}
                  onChange={(e) => {
                    if (readOnly) return;
                    setArgon2MemoryMiB(Number(e.target.value));
                  }}
                  className="w-full accent-sky-600 dark:accent-sky-400 disabled:cursor-not-allowed"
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
                    disabled={readOnly}
                    value={argon2Iterations}
                    onChange={(e) => {
                      if (readOnly) return;
                      setArgon2Iterations(Number(e.target.value));
                    }}
                    className="w-full accent-sky-600 dark:accent-sky-400 disabled:cursor-not-allowed"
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
                    disabled={readOnly}
                    value={argon2Parallelism}
                    onChange={(e) => {
                      if (readOnly) return;
                      setArgon2Parallelism(Number(e.target.value));
                    }}
                    className="w-full accent-sky-600 dark:accent-sky-400 disabled:cursor-not-allowed"
                  />
                </div>
              </div>

              <p className="text-xs text-slate-600 dark:text-slate-400">
                Configure independent memory cost (MiB), time iterations (t), and parallelism lanes (p) for brute-force resistance. Argon2id does not use a bcrypt work factor.
              </p>
            </div>
          )}

          {(selectedAlgo === 'md5' || selectedAlgo === 'sha256') && (
            <div className="p-3.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg text-xs text-slate-600 dark:text-slate-400">
              {selectedAlgo.toUpperCase()} has a fixed digest cost with no tunable work factor or memory-hardness parameters.
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2.5">
            {saveProgressControl}
            <button
              type="button"
              onClick={handleSubmitPolicy}
              disabled={readOnly || submitting}
              className="inline-flex items-center justify-center min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              {submitting ? 'Verifying...' : 'Rotate Credentials & Unlock Door'}
            </button>
            {viewSolutionControl}
          </div>
        </div>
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
