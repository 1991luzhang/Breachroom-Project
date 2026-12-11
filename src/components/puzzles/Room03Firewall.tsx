import { useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

interface FirewallRule {
  id: string;
  label: string;
  src: string;
  dst: string;
  port: string;
  action: 'ALLOW' | 'DENY';
}

interface PacketProbe {
  id: string;
  label: string;
  srcIp: string;
  dstTarget: string;
  port: number;
  expectedAction: 'ALLOW' | 'DENY';
}

const INITIAL_RULES: FirewallRule[] = [
  { id: 'r-any', label: 'Legacy Troubleshoot Rule', src: '0.0.0.0/0', dst: 'Any', port: '22,23,3389', action: 'ALLOW' },
  { id: 'r-https', label: 'Public Web HTTPS', src: '0.0.0.0/0', dst: 'Web-DMZ', port: '443', action: 'ALLOW' },
  { id: 'r-ssh-vpn', label: 'Admin VPN SSH', src: '10.8.0.0/24', dst: 'Bastion', port: '22', action: 'ALLOW' },
  { id: 'r-smb', label: 'Block Lateral SMB', src: '0.0.0.0/0', dst: 'Internal', port: '445', action: 'ALLOW' },
  { id: 'r-catchall', label: 'Default Catch-All', src: '0.0.0.0/0', dst: 'Any', port: 'ANY', action: 'DENY' },
];

const PROBES: PacketProbe[] = [
  { id: 'p1', label: 'Customer HTTPS Request', srcIp: '198.51.100.14', dstTarget: 'Web-DMZ', port: 443, expectedAction: 'ALLOW' },
  { id: 'p2', label: 'On-Call Admin VPN SSH', srcIp: '10.8.0.42', dstTarget: 'Bastion', port: 22, expectedAction: 'ALLOW' },
  { id: 'p3', label: 'External Brute-Force SSH', srcIp: '45.155.205.9', dstTarget: 'Bastion', port: 22, expectedAction: 'DENY' },
  { id: 'p4', label: 'Mirai Telnet Scanner', srcIp: '185.220.101.8', dstTarget: 'Any', port: 23, expectedAction: 'DENY' },
  { id: 'p5', label: 'External SMB Exploit Probe', srcIp: '91.199.212.5', dstTarget: 'Internal', port: 445, expectedAction: 'DENY' },
  { id: 'p6', label: 'Shodan RDP Sweep', srcIp: '203.0.113.77', dstTarget: 'Any', port: 3389, expectedAction: 'DENY' },
];

function matchesRule(rule: FirewallRule, probe: PacketProbe): boolean {
  const srcMatch = rule.src === '0.0.0.0/0' || (rule.src === '10.8.0.0/24' && probe.srcIp.startsWith('10.8.0.'));
  const dstMatch = rule.dst === 'Any' || rule.dst === probe.dstTarget;
  const ports = rule.port === 'ANY' ? null : rule.port.split(',').map((p) => Number(p.trim()));
  const portMatch = ports === null || ports.includes(probe.port);
  return srcMatch && dstMatch && portMatch;
}

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room03Firewall({ onSolve, onMistake, onVerifySolution }: Props) {
  const [rules, setRules] = useState<FirewallRule[]>(INITIAL_RULES);
  const [results, setResults] = useState<{ probe: PacketProbe; actual: 'ALLOW' | 'DENY'; matchedRule: string; pass: boolean }[] | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const moveRule = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= rules.length) return;
    soundFX.click();
    const copy = [...rules];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    setRules(copy);
    setResults(null);
    setServerError(null);
  };

  const toggleAction = (id: string) => {
    soundFX.click();
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, action: r.action === 'ALLOW' ? 'DENY' : 'ALLOW' } : r)));
    setResults(null);
    setServerError(null);
  };

  const runSimulation = async () => {
    if (submitting) return;
    setServerError(null);
    const evaluated = PROBES.map((probe) => {
      const matched = rules.find((rule) => matchesRule(rule, probe));
      const actual = matched ? matched.action : 'DENY';
      return {
        probe,
        actual,
        matchedRule: matched ? matched.label : 'Implicit Deny',
        pass: actual === probe.expectedAction,
      };
    });

    setResults(evaluated);
    const allPass = evaluated.every((item) => item.pass);
    if (!allPass) {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution(
          { rules: rules.map(({ id, action }) => ({ id, action })) },
          payload
        );
        if (!res.ok) {
          soundFX.error();
          setMistakes((c) => c + 1);
          setServerError(res.error || 'Server verification failed.');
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
        <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Edge Firewall ACL (Top-Down First Match)</h3>
            <p className="text-xs text-slate-400">Reorder priority and toggle ALLOW / DENY before running the packet simulation.</p>
          </div>
          <button
            type="button"
            onClick={runSimulation}
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="w-3.5 h-3.5" />
            {submitting ? 'Verifying...' : 'Test Traffic Flow'}
          </button>
        </div>

        <div className="divide-y divide-slate-800">
          {rules.map((rule, idx) => (
            <div key={rule.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-7 h-7 rounded-md bg-slate-950 border border-slate-800 flex items-center justify-center text-xs font-mono text-slate-400 tabular-nums shrink-0">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-100 truncate">{rule.label}</p>
                  <p className="text-xs font-mono text-slate-400 truncate">
                    Src {rule.src} → Dst {rule.dst} · Port {rule.port}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleAction(rule.id)}
                  className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    rule.action === 'ALLOW'
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                      : 'bg-rose-500/15 border-rose-500/50 text-rose-300'
                  }`}
                >
                  {rule.action}
                </button>
                <button
                  type="button"
                  onClick={() => moveRule(idx, -1)}
                  disabled={idx === 0}
                  aria-label="Move rule up"
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 border border-slate-700"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveRule(idx, 1)}
                  disabled={idx === rules.length - 1}
                  aria-label="Move rule down"
                  className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-30 text-slate-200 border border-slate-700"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>

      {results && (
        <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-200">Packet Simulation Trace</span>
            <span className="text-xs font-mono text-slate-400 tabular-nums">
              {results.filter((r) => r.pass).length} / {results.length} compliant
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {results.map(({ probe, actual, matchedRule, pass }) => (
              <div
                key={probe.id}
                className={`p-3 rounded-lg border flex items-start justify-between gap-3 ${
                  pass ? 'bg-emerald-950/20 border-emerald-800/60' : 'bg-rose-950/30 border-rose-800/70'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-100">{probe.label}</p>
                  <p className="text-xs font-mono text-slate-400 truncate">
                    {probe.srcIp} → {probe.dstTarget}:{probe.port}
                  </p>
                  <p className="text-xs text-slate-400 mt-1">
                    Matched: <span className="text-slate-200">{matchedRule}</span> ({actual})
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${pass ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {pass ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                  {pass ? 'Pass' : `Need ${probe.expectedAction}`}
                </span>
              </div>
            ))}
          </div>
          {results.every((r) => r.pass) && (
            <div className="flex items-center gap-2 text-xs text-emerald-300 pt-1">
              <CheckCircle2 className="w-4 h-4" />
              <span>All 6 packet flows enforced accurately. Perimeter locked.</span>
            </div>
          )}
        </div>
      )}

      {serverError && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{serverError}</span>
        </div>
      )}
    </div>
  );
}
