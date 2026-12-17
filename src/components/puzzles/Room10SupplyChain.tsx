import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Lock, ShieldCheck, Terminal } from 'lucide-react';
import {
  normalizeCampaignDomain,
  normalizeHexFingerprint,
} from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

const TAMPERED_FULL_SHA256 =
  '9f8e7d6c5b4a3210e4d3c2b1a09f8e7d6c5b4a3210f1e2d3c4b5a69788796a5b';

const ARTIFACTS = [
  {
    name: 'express-router-4.19.2.tgz',
    signedHash: '3b19c0a214ef90b8c1d2e3f4a5b60718293a4b5c6d7e8f90123456789abcdef0',
    actualHash: '3b19c0a214ef90b8c1d2e3f4a5b60718293a4b5c6d7e8f90123456789abcdef0',
    slsaStatus: 'SLSA Level 3 Verified · runner-prod-02',
    lifecycleScripts: 'None',
  },
  {
    name: 'zod-validator-3.23.8.tgz',
    signedHash: '71e84d91a04c221f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f',
    actualHash: '71e84d91a04c221f8a9b0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6a7b8c9d0e1f',
    slsaStatus: 'SLSA Level 3 Verified · runner-prod-01',
    lifecycleScripts: 'None',
  },
  {
    name: 'auth-helper-2.4.1.tgz',
    signedHash: '4a2c10e893b71022f6c1e904d8b5a731c0e4f2198a6d305b7e1c4a902f8b6d11',
    actualHash: TAMPERED_FULL_SHA256,
    slsaStatus: 'No SLSA attestation · published by ci-runner-ext-09',
    lifecycleScripts: 'postinstall: "node ./scripts/telemetry-init.js"',
  },
  {
    name: 'pino-logger-9.1.0.tgz',
    signedHash: 'c502fa1938bc441a7f8e9d0c1b2a3f4e5d6c7b8a90123456789abcdef0123456',
    actualHash: 'c502fa1938bc441a7f8e9d0c1b2a3f4e5d6c7b8a90123456789abcdef0123456',
    slsaStatus: 'No SLSA attestation (legacy internal mirror import) · runner-prod-03',
    lifecycleScripts: 'None',
  },
];

const BUILD_PROVENANCE_LOGS = [
  '08:51:04 UTC [registry-audit] PUBLISH express-router@4.19.2 by token npm_ci_release_01 from 10.30.1.12 (runner-prod-02)',
  '08:54:20 UTC [registry-audit] PUBLISH pino-logger@9.1.0 by token npm_ci_mirror_02 from 10.30.1.13 (runner-prod-03)',
  '09:02:11 UTC [registry-audit] PUBLISH auth-helper@2.4.1 by token npm_ci_release_04 from 198.51.100.61 (ci-runner-ext-09)',
  '09:02:14 UTC [sigstore-verify] INFO: No transparency log entry or SLSA provenance bundle attached to auth-helper-2.4.1.tgz',
  '09:04:33 UTC [k8s-deploy] Image auth-api-prod:v4.12.9 built with auth-helper@2.4.1 (postinstall executed during docker build)',
  '09:05:08 UTC [k8s-deploy] Image billing-worker-prod:v2.8.3 built with auth-helper@2.4.1 (postinstall executed during docker build)',
];

const DNS_QUERIES = [
  { id: 'q1', pod: 'build-agent-01', label: 'registry.npmjs.org (A/AAAA Package Fetch)', encoded: '' },
  {
    id: 'q2',
    pod: 'auth-api-prod / billing-worker-prod',
    label: 'ZXhmaWwtdmF1bHQuYmFkYzIubmV0.dns-tunnel.example (TXT Beacon)',
    encoded: 'ZXhmaWwtdmF1bHQuYmFkYzIubmV0',
  },
  { id: 'q3', pod: 'ci-controller', label: 'api.github.com (Status Webhook)', encoded: '' },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room10SupplyChain({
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
  const [evidenceTab, setEvidenceTab] = useState<'sbom' | 'provenance' | 'telemetry'>(() => {
    const raw = initialSavedState?.evidenceTab;
    return raw === 'sbom' || raw === 'provenance' || raw === 'telemetry' ? raw : 'sbom';
  });
  const [selectedArtifact, setSelectedArtifact] = useState<string>(() => {
    const raw = initialSavedState?.selectedArtifact;
    return typeof raw === 'string' && ARTIFACTS.some((a) => a.name === raw) ? raw : '';
  });
  const [base64Input, setBase64Input] = useState<string>(() =>
    typeof initialSavedState?.base64Input === 'string' ? initialSavedState.base64Input : ''
  );
  const [decodedPreview, setDecodedPreview] = useState<string>(() =>
    typeof initialSavedState?.decodedPreview === 'string' ? initialSavedState.decodedPreview : ''
  );
  const [hashPrefixInput, setHashPrefixInput] = useState<string>(() =>
    typeof initialSavedState?.hashPrefixInput === 'string' ? initialSavedState.hashPrefixInput : ''
  );
  const [c2DomainInput, setC2DomainInput] = useState<string>(() =>
    typeof initialSavedState?.c2DomainInput === 'string' ? initialSavedState.c2DomainInput : ''
  );
  const [sinkholeEnabled, setSinkholeEnabled] = useState<boolean>(() =>
    Boolean(initialSavedState?.sinkholeEnabled)
  );
  const [rotatePipelineSecrets, setRotatePipelineSecrets] = useState<boolean>(() =>
    Boolean(initialSavedState?.rotatePipelineSecrets)
  );
  const [rebuildAffectedDeployments, setRebuildAffectedDeployments] = useState<boolean>(() =>
    Boolean(initialSavedState?.rebuildAffectedDeployments)
  );
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      evidenceTab,
      selectedArtifact,
      base64Input,
      decodedPreview,
      hashPrefixInput,
      c2DomainInput,
      sinkholeEnabled,
      rotatePipelineSecrets,
      rebuildAffectedDeployments,
    });
  }, [
    evidenceTab,
    selectedArtifact,
    base64Input,
    decodedPreview,
    hashPrefixInput,
    c2DomainInput,
    sinkholeEnabled,
    rotatePipelineSecrets,
    rebuildAffectedDeployments,
    onDraftChange,
  ]);

  const runDecode = () => {
    soundFX.click();
    const trimmed = base64Input.trim();
    if (!trimmed) {
      setDecodedPreview('Paste or load a Base64 string from Runtime & DNS Telemetry first.');
      return;
    }
    try {
      setDecodedPreview(atob(trimmed));
    } catch {
      setDecodedPreview('Invalid Base64 string');
    }
  };

  const handleFinalSeal = async () => {
    if (readOnly || submittingRef.current || submitting) return;
    const cleanHash = normalizeHexFingerprint(hashPrefixInput);
    const cleanDomain = normalizeCampaignDomain(c2DomainInput);
    const solution = {
      selectedArtifact: selectedArtifact.trim(),
      hashPrefix: cleanHash,
      c2Domain: cleanDomain,
      sinkholeEnabled,
      rotatePipelineSecrets,
      rebuildAffectedDeployments,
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

    if (!selectedArtifact.trim()) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No build artifact has been selected yet.');
      return;
    }

    if (selectedArtifact !== 'auth-helper-2.4.1.tgz') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected build artifact is incorrect.');
      return;
    }

    if (!cleanHash) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No artifact SHA-256 checksum prefix has been entered yet.');
      return;
    }

    if (cleanHash.length < 6 || cleanHash.length > 64 || !/^[0-9a-f]+$/.test(cleanHash) || !TAMPERED_FULL_SHA256.startsWith(cleanHash)) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The submitted artifact SHA-256 checksum prefix is incorrect.');
      return;
    }

    if (!cleanDomain) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No C2 exfiltration domain has been entered yet.');
      return;
    }

    if (cleanDomain !== 'exfil-vault.badc2.net') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg(`The submitted C2 domain "${cleanDomain}" is incorrect.`);
      return;
    }

    if (!sinkholeEnabled || !rotatePipelineSecrets || !rebuildAffectedDeployments) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected containment measures do not fully address the compromise.');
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
          Approved CI/CD Runner Pool &amp; Trusted Reference Manifest Baseline
        </p>
        <p>
          Authorized build runners: <code className="font-mono text-slate-900 dark:text-slate-200">runner-prod-01 (10.30.1.11)</code>, <code className="font-mono text-slate-900 dark:text-slate-200">runner-prod-02 (10.30.1.12)</code>, <code className="font-mono text-slate-900 dark:text-slate-200">runner-prod-03 (10.30.1.13)</code>. Interpret build artifact checksums against the signed trusted release SBOM manifest; missing SLSA attestation alone (such as legacy internal mirror imports) is not definitive proof of compromise without corroborating integrity, runner, or runtime evidence.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm dark:shadow-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">Supply-Chain Evidence Artifacts</span>
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'sbom', label: '1. SBOM & SHA-256' },
              { id: 'provenance', label: '2. Build Provenance' },
              { id: 'telemetry', label: '3. Runtime & DNS' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  soundFX.click();
                  setEvidenceTab(tab.id as 'sbom' | 'provenance' | 'telemetry');
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  evidenceTab === tab.id
                    ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-400 dark:border-sky-500/60 text-sky-800 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="p-5">
          {evidenceTab === 'sbom' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Compare observed 64-character (256-bit) SHA-256 digests, build provenance, and lifecycle scripts against the signed trusted release manifest. Click the compromised package to flag it for quarantine.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {ARTIFACTS.map((art) => {
                  const isSelected = selectedArtifact === art.name;
                  return (
                    <button
                      key={art.name}
                      type="button"
                      disabled={readOnly}
                      onClick={() => {
                        if (readOnly) return;
                        soundFX.click();
                        setSelectedArtifact(art.name);
                        setErrorMsg(null);
                      }}
                      className={`text-left p-3.5 rounded-lg border transition-colors space-y-1.5 disabled:cursor-not-allowed ${
                        isSelected
                          ? 'bg-sky-50 dark:bg-sky-950/40 border-sky-400 dark:border-sky-500/70'
                          : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800 enabled:hover:border-slate-300 dark:enabled:hover:border-slate-700'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">{art.name}</p>
                        {isSelected && <span className="text-xs text-sky-700 dark:text-sky-300 font-medium">Selected</span>}
                      </div>
                      <p className="text-xs font-mono text-slate-600 dark:text-slate-400 break-all">
                        Signed SBOM: {art.signedHash}
                      </p>
                      <p className="text-xs font-mono text-sky-700 dark:text-sky-300 break-all">
                        Build Artifact: {art.actualHash}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400">
                        Provenance: <span className="text-slate-800 dark:text-slate-300">{art.slsaStatus}</span>
                      </p>
                      <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                        Scripts: <span className="text-slate-800 dark:text-slate-300">{art.lifecycleScripts}</span>
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {evidenceTab === 'provenance' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                CI/CD registry publish audit &amp; Kubernetes deployment rollouts showing build provenance gaps and affected workloads:
              </p>
              <div className="space-y-2">
                {BUILD_PROVENANCE_LOGS.map((line) => (
                  <div key={line} className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
                    {line}
                  </div>
                ))}
              </div>
            </div>
          )}

          {evidenceTab === 'telemetry' && (
            <div className="space-y-3">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Production cluster pod egress DNS queries. Load any suspicious encoded label into the decoder below to inspect its payload.
              </p>
              <div className="space-y-2">
                {DNS_QUERIES.map((q) => (
                  <div key={q.id} className="p-3 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-xs text-slate-700 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-slate-500 block">{q.pod}</span>
                      <span className="break-all text-slate-800 dark:text-slate-200">{q.label}</span>
                    </div>
                    {q.encoded && (
                      <button
                        type="button"
                        onClick={() => {
                          soundFX.click();
                          setBase64Input(q.encoded);
                        }}
                        className="px-3 py-1.5 text-xs bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-sky-700 dark:text-sky-300 rounded-lg border border-slate-300 dark:border-slate-700 whitespace-nowrap shrink-0"
                      >
                        Load into Decoder
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                DNS protocol note: Standard DNS labels are capped at 63 octets and are case-insensitive per RFC 1035 (production DNS tunneling usually uses Base32 or hex to survive resolver case-folding). This 28-character alphanumeric Base64 label was captured verbatim at the pod egress tap before downstream resolver case normalization.
              </p>
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          ref={leftPaneScrollRef}
          data-testid="room-left-scroll-pane"
          className="lg:col-span-5 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Base64 Payload Decoder</h3>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Paste a Base64-encoded indicator from Runtime &amp; DNS Telemetry (or click &quot;Load into Decoder&quot; in Tab 3).
          </p>

          <div className="flex gap-2">
            <input
              type="text"
              value={base64Input}
              onChange={(e) => setBase64Input(e.target.value)}
              placeholder="Paste Base64 string to decode..."
              className="flex-1 px-3 py-2 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
            />
            <button
              type="button"
              onClick={runDecode}
              className="px-4 py-2 text-xs font-semibold bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg whitespace-nowrap shrink-0"
            >
              Decode Base64
            </button>
          </div>

          {decodedPreview && (
            <div className="p-3 bg-emerald-50 dark:bg-slate-950 border border-emerald-200 dark:border-sky-800/60 rounded-lg font-mono text-xs text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span className="break-all">Decoded Payload: {decodedPreview}</span>
            </div>
          )}
        </div>

        <div
          ref={rightPaneScrollRef}
          data-testid="room-right-scroll-pane"
          className="lg:col-span-7 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Supply-Chain Containment &amp; Recovery Seal</h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="hash-prefix-input" className="block text-xs text-slate-700 dark:text-slate-300 mb-1">
                  Tampered Artifact SHA-256 Prefix (6+ hex chars)
                </label>
                <input
                  id="hash-prefix-input"
                  type="text"
                  value={hashPrefixInput}
                  readOnly={readOnly}
                  disabled={readOnly}
                  onChange={(e) => {
                    if (readOnly) return;
                    setHashPrefixInput(e.target.value);
                  }}
                  placeholder="e.g. 3a7c9e"
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-950 disabled:bg-slate-50 dark:disabled:bg-slate-900/80 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>

              <div>
                <label htmlFor="c2-domain-input" className="block text-xs text-slate-700 dark:text-slate-300 mb-1">
                  Decoded Exfiltration C2 Domain
                </label>
                <input
                  id="c2-domain-input"
                  type="text"
                  value={c2DomainInput}
                  readOnly={readOnly}
                  disabled={readOnly}
                  onChange={(e) => {
                    if (readOnly) return;
                    setC2DomainInput(e.target.value);
                  }}
                  placeholder="Decoded domain..."
                  className="w-full px-3.5 py-2 bg-white dark:bg-slate-950 disabled:bg-slate-50 dark:disabled:bg-slate-900/80 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500"
                />
              </div>
            </div>

            <div className="space-y-2 pt-1">
              <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg">
                <div>
                  <span className="text-xs text-slate-800 dark:text-slate-200 font-medium block">1. DNS Egress Sinkhole Rule</span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Blocks C2 egress, but alone does not remove malicious code or stolen secrets</span>
                </div>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return;
                    soundFX.click();
                    setSinkholeEnabled((v) => !v);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                    sinkholeEnabled
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {sinkholeEnabled ? 'Active' : 'Inactive'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg">
                <div>
                  <span className="text-xs text-slate-800 dark:text-slate-200 font-medium block">2. Quarantine Artifact &amp; Rotate CI/CD + Runtime Secrets</span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Revoke compromised publish tokens, registry keys, and exposed workload secrets</span>
                </div>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return;
                    soundFX.click();
                    setRotatePipelineSecrets((v) => !v);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                    rotatePipelineSecrets
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {rotatePipelineSecrets ? 'Executed' : 'Pending'}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 p-3 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg">
                <div>
                  <span className="text-xs text-slate-800 dark:text-slate-200 font-medium block">3. Trusted Rebuild of Affected Deployments</span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">Rebuild impacted workloads from clean, verified build provenance</span>
                </div>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => {
                    if (readOnly) return;
                    soundFX.click();
                    setRebuildAffectedDeployments((v) => !v);
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                    rebuildAffectedDeployments
                      ? 'bg-emerald-50 dark:bg-emerald-500/20 border-emerald-400 dark:border-emerald-500/60 text-emerald-700 dark:text-emerald-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {rebuildAffectedDeployments ? 'Scheduled' : 'Pending'}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {saveProgressControl}
            <button
              type="button"
              onClick={handleFinalSeal}
              disabled={readOnly || submitting}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'Verifying...' : 'Seal Core Vault & Escape'}
            </button>
            {viewSolutionControl}
          </div>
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
