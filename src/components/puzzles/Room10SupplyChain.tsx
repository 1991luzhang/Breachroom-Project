import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Lock, ShieldCheck, Terminal } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

const ARTIFACTS = [
  { name: 'express-router-4.19.2.tgz', signedHash: '3b19c0a214ef90b8...', actualHash: '3b19c0a214ef90b8...' },
  { name: 'zod-validator-3.23.8.tgz', signedHash: '71e84d91a04c221f...', actualHash: '71e84d91a04c221f...' },
  { name: 'auth-helper-2.4.1.tgz', signedHash: '4a2c10e893b71022...', actualHash: '9f8e7d6c5b4a3210...' },
  { name: 'pino-logger-9.1.0.tgz', signedHash: 'c502fa1938bc441a...', actualHash: 'c502fa1938bc441a...' },
];

const DNS_QUERIES = [
  { id: 'q1', label: 'registry.npmjs.org (HTTPS Package Fetch)', encoded: '' },
  { id: 'q2', label: 'ZXhmaWwtdmF1bHQuYmFkYzIubmV0.dns-tunnel.io (TXT High-Entropy Beacon)', encoded: 'ZXhmaWwtdmF1bHQuYmFkYzIubmV0' },
  { id: 'q3', label: 'api.github.com (CI Status Webhook)', encoded: '' },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room10SupplyChain({ onSolve, onMistake, onVerifySolution }: Props) {
  const [selectedArtifact, setSelectedArtifact] = useState<string>('');
  const [base64Input, setBase64Input] = useState('ZXhmaWwtdmF1bHQuYmFkYzIubmV0');
  const [decodedPreview, setDecodedPreview] = useState('');
  const [hashPrefixInput, setHashPrefixInput] = useState('');
  const [c2DomainInput, setC2DomainInput] = useState('');
  const [sinkholeEnabled, setSinkholeEnabled] = useState(false);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const runDecode = () => {
    soundFX.click();
    try {
      setDecodedPreview(atob(base64Input.trim()));
    } catch {
      setDecodedPreview('Invalid Base64 string');
    }
  };

  const handleFinalSeal = async () => {
    if (submitting) return;
    if (selectedArtifact !== 'auth-helper-2.4.1.tgz') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Stage 1 failed: Select the CI/CD artifact whose actual SHA-256 differs from the signed SBOM manifest.');
      return;
    }

    if (hashPrefixInput.trim().toLowerCase() !== '9f8e7d') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Enter the 6-character tampered SHA-256 hash prefix of auth-helper-2.4.1.tgz (9f8e7d).');
      return;
    }

    if (c2DomainInput.trim().toLowerCase() !== 'exfil-vault.badc2.net') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Stage 2 failed: Decode the suspicious Base64 DNS beacon label and enter the resulting C2 domain.');
      return;
    }

    if (!sinkholeEnabled) {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Enable DNS Egress Sinkhole to sever the APT exfiltration channel before sealing the final vault.');
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution(
          {
            selectedArtifact,
            hashPrefix: hashPrefixInput,
            c2Domain: c2DomainInput,
            sinkholeEnabled,
          },
          payload
        );
        if (!res.ok) {
          soundFX.error();
          setMistakes((c) => c + 1);
          setErrorMsg(res.error || 'Server verification failed.');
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
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-100">Stage 1 · SBOM Artifact Checksum Audit</h3>
          <span className="text-xs text-slate-400">Flag the tampered dependency</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {ARTIFACTS.map((art) => {
            const isSelected = selectedArtifact === art.name;
            return (
              <button
                key={art.name}
                type="button"
                onClick={() => {
                  soundFX.click();
                  setSelectedArtifact(art.name);
                  setErrorMsg(null);
                }}
                className={`text-left p-3.5 rounded-lg border transition-colors space-y-1 ${
                  isSelected
                    ? 'bg-sky-950/40 border-sky-500/70'
                    : 'bg-slate-950/60 border-slate-800 hover:border-slate-700'
                }`}
              >
                <p className="text-xs font-mono font-semibold text-slate-100">{art.name}</p>
                <p className="text-xs font-mono text-slate-400">Signed SBOM: {art.signedHash}</p>
                <p className="text-xs font-mono text-sky-300">Build Runner: {art.actualHash}</p>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-6 bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">Stage 2 · DNS Tunnel Beacon Decoder</h3>
          </div>

          <div className="space-y-2">
            {DNS_QUERIES.map((q) => (
              <div key={q.id} className="p-2.5 bg-slate-950 border border-slate-800 rounded-lg font-mono text-xs text-slate-300 flex items-center justify-between gap-2">
                <span className="truncate">{q.label}</span>
                {q.encoded && (
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      setBase64Input(q.encoded);
                    }}
                    className="px-2 py-1 text-xs bg-slate-800 hover:bg-slate-700 text-sky-300 rounded shrink-0"
                  >
                    Load
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={base64Input}
              onChange={(e) => setBase64Input(e.target.value)}
              className="flex-1 px-3 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
            />
            <button
              type="button"
              onClick={runDecode}
              className="px-4 py-2 text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 rounded-lg whitespace-nowrap shrink-0"
            >
              Decode Base64
            </button>
          </div>

          {decodedPreview && (
            <div className="p-3 bg-slate-950 border border-sky-800/60 rounded-lg font-mono text-xs text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Decoded Payload: {decodedPreview}</span>
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-100">Stage 3 · Core Vault Containment Seal</h3>
            </div>

            <div>
              <label htmlFor="hash-prefix-input" className="block text-xs text-slate-300 mb-1">
                Tampered Artifact SHA-256 Prefix (First 6 hex chars)
              </label>
              <input
                id="hash-prefix-input"
                type="text"
                value={hashPrefixInput}
                onChange={(e) => setHashPrefixInput(e.target.value)}
                placeholder="e.g. 9f8e7d"
                className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
              />
            </div>

            <div>
              <label htmlFor="c2-domain-input" className="block text-xs text-slate-300 mb-1">
                Decoded Exfiltration C2 Domain
              </label>
              <input
                id="c2-domain-input"
                type="text"
                value={c2DomainInput}
                onChange={(e) => setC2DomainInput(e.target.value)}
                placeholder="Decoded domain..."
                className="w-full px-3.5 py-2 bg-slate-950 border border-slate-700 rounded-lg text-xs font-mono text-slate-100"
              />
            </div>

            <div className="flex items-center justify-between p-3 bg-slate-950/70 border border-slate-800 rounded-lg">
              <span className="text-xs text-slate-200 font-medium">DNS Egress Sinkhole Rule</span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setSinkholeEnabled((v) => !v);
                }}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 ${
                  sinkholeEnabled
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
                    : 'bg-slate-800 border-slate-700 text-slate-400'
                }`}
              >
                {sinkholeEnabled ? 'Active' : 'Inactive'}
              </button>
            </div>
          </div>

          <button
            type="button"
            onClick={handleFinalSeal}
            disabled={submitting}
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
          >
            <ShieldCheck className="w-4 h-4" />
            {submitting ? 'Verifying...' : 'Seal Core Vault & Escape'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}
    </div>
  );
}
