import { useRef, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, CheckCircle2, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import { ipInCidr } from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

interface FirewallRule {
  id: string;
  label: string;
  srcCidr: string;
  dstCidr: string;
  dstLabel: string;
  protocol: 'TCP' | 'UDP' | 'ANY';
  port: string;
  action: 'ALLOW' | 'DENY';
}

interface PacketProbe {
  id: string;
  label: string;
  srcIp: string;
  dstIp: string;
  dstLabel: string;
  protocol: 'TCP' | 'UDP';
  port: number;
  expectedAction: 'ALLOW' | 'DENY';
}

const INITIAL_RULES: FirewallRule[] = [
  { id: 'r-any', label: 'Legacy Troubleshoot Rule', srcCidr: '0.0.0.0/0', dstCidr: '0.0.0.0/0', dstLabel: 'Any', protocol: 'TCP', port: '22,23,3389', action: 'ALLOW' },
  { id: 'r-https', label: 'Public Web HTTPS', srcCidr: '0.0.0.0/0', dstCidr: '10.20.10.0/24', dstLabel: 'Web-DMZ', protocol: 'TCP', port: '443', action: 'ALLOW' },
  { id: 'r-ssh-vpn', label: 'Admin VPN SSH', srcCidr: '10.8.0.0/24', dstCidr: '10.20.30.10/32', dstLabel: 'Bastion', protocol: 'TCP', port: '22', action: 'ALLOW' },
  { id: 'r-smb', label: 'Block Lateral SMB', srcCidr: '0.0.0.0/0', dstCidr: '10.20.40.0/24', dstLabel: 'Internal', protocol: 'TCP', port: '445', action: 'ALLOW' },
  { id: 'r-catchall', label: 'Default Catch-All', srcCidr: '0.0.0.0/0', dstCidr: '0.0.0.0/0', dstLabel: 'Any', protocol: 'ANY', port: 'ANY', action: 'DENY' },
];

const PROBES: PacketProbe[] = [
  { id: 'p1', label: 'Customer HTTPS Request', srcIp: '198.51.100.14', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'TCP', port: 443, expectedAction: 'ALLOW' },
  { id: 'p2', label: 'On-Call Admin VPN SSH', srcIp: '10.8.0.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'ALLOW' },
  { id: 'p3', label: 'External Brute-Force SSH', srcIp: '192.0.2.49', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p4', label: 'Adjacent Subnet SSH (Outside /24)', srcIp: '10.8.1.42', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 22, expectedAction: 'DENY' },
  { id: 'p5', label: 'External Telnet Scanner', srcIp: '198.51.100.88', dstIp: '10.20.30.10', dstLabel: 'Bastion', protocol: 'TCP', port: 23, expectedAction: 'DENY' },
  { id: 'p6', label: 'External SMB Probe', srcIp: '203.0.113.55', dstIp: '10.20.40.15', dstLabel: 'Internal', protocol: 'TCP', port: 445, expectedAction: 'DENY' },
  { id: 'p7', label: 'External RDP Sweep', srcIp: '203.0.113.77', dstIp: '10.20.40.15', dstLabel: 'Internal', protocol: 'TCP', port: 3389, expectedAction: 'DENY' },
  { id: 'p8', label: 'Unauthorized UDP/443 Probe', srcIp: '192.0.2.90', dstIp: '10.20.10.20', dstLabel: 'Web-DMZ', protocol: 'UDP', port: 443, expectedAction: 'DENY' },
];

function matchesRule(rule: FirewallRule, probe: PacketProbe): boolean {
  const srcMatch = ipInCidr(probe.srcIp, rule.srcCidr);
  const dstMatch = ipInCidr(probe.dstIp, rule.dstCidr);
  const protoMatch = rule.protocol === 'ANY' || rule.protocol === probe.protocol;
  const ports = rule.port === 'ANY' ? null : rule.port.split(',').map((p) => Number(p.trim()));
  const portMatch = ports === null || ports.includes(probe.port);
  return srcMatch && dstMatch && protoMatch && portMatch;
}

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room03Firewall({
  onSolve,
  onMistake,
  onCaptureSolution,
  onVerifySolution,
  viewSolutionControl,
}: Props) {
  const [rules, setRules] = useState<FirewallRule[]>(INITIAL_RULES);
  const [results, setResults] = useState<{ probe: PacketProbe; actual: 'ALLOW' | 'DENY'; matchedRule: string; pass: boolean }[] | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const rulesRef = useRef(rules);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  const moveRule = (index: number, delta: -1 | 1) => {
    const current = rulesRef.current;
    const target = index + delta;
    if (target < 0 || target >= current.length) return;
    soundFX.click();
    const copy = [...current];
    const [removed] = copy.splice(index, 1);
    copy.splice(target, 0, removed);
    rulesRef.current = copy;
    setRules(copy);
    setResults(null);
    setServerError(null);
  };

  const toggleAction = (id: string) => {
    soundFX.click();
    const next = rulesRef.current.map((r) =>
      r.id === id ? { ...r, action: r.action === 'ALLOW' ? ('DENY' as const) : ('ALLOW' as const) } : r
    );
    rulesRef.current = next;
    setRules(next);
    setResults(null);
    setServerError(null);
  };

  const runSimulation = async () => {
    if (submittingRef.current || submitting) return;
    setServerError(null);
    const latestRules = rulesRef.current;
    const evaluated = PROBES.map((probe) => {
      const matched = latestRules.find((rule) => matchesRule(rule, probe));
      const actual = matched ? matched.action : 'DENY';
      return {
        probe,
        actual,
        matchedRule: matched ? matched.label : 'Implicit Deny (Default)',
        pass: actual === probe.expectedAction,
      };
    });

    setResults(evaluated);
    const solution = { rules: latestRules.map(({ id, action }) => ({ id, action })) };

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
          setServerError(res.error || 'Server verification failed.');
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

    const allPass = evaluated.every((item) => item.pass);
    if (!allPass) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      return;
    }

    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm dark:shadow-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Edge Stateful Firewall Policy (Top-Down First Match)</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Reorder specificity and toggle ALLOW / DENY. Any valid policy passing all legitimate &amp; unauthorized traffic checks is accepted.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={runSimulation}
              disabled={submitting}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-4 h-4" />
              {submitting ? 'Verifying...' : 'Test Traffic Flow'}
            </button>
            {viewSolutionControl}
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {rules.map((rule, idx) => (
            <div key={rule.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <span className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                  {idx + 1}
                </span>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">{rule.label}</p>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">
                    {rule.srcCidr} → {rule.dstCidr} ({rule.dstLabel}) · {rule.protocol}/{rule.port}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleAction(rule.id)}
                  className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    rule.action === 'ALLOW'
                      ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-50 dark:bg-rose-500/15 border-rose-400 dark:border-rose-500/50 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {rule.action}
                </button>
                <button
                  type="button"
                  onClick={() => moveRule(idx, -1)}
                  disabled={idx === 0}
                  aria-label="Move rule up"
                  className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveRule(idx, 1)}
                  disabled={idx === rules.length - 1}
                  aria-label="Move rule down"
                  className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-30 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"
                >
                  <ArrowDown className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}

          <div className="p-3.5 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-7 h-7 rounded-md bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center text-xs font-mono text-slate-500 shrink-0">
                ∞
              </span>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">Implicit Deny (Unmatched Traffic)</p>
                <p className="text-xs font-mono text-slate-500">
                  0.0.0.0/0 → 0.0.0.0/0 · ANY/ANY · Applied automatically if no rule above matches
                </p>
              </div>
            </div>
            <span className="text-xs font-mono font-semibold text-rose-600 dark:text-rose-400 shrink-0">DENY</span>
          </div>
        </div>
      </div>

      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1">
        <p className="font-semibold text-slate-800 dark:text-slate-200">Stateless ACL vs. Stateful Firewall Architecture</p>
        <p>
          This perimeter appliance is <strong className="text-slate-800 dark:text-slate-300">stateful</strong>: once an inbound TCP/443 or TCP/22 session is allowed, return packets to the client&apos;s ephemeral port are permitted automatically via the session state table. On a <strong className="text-slate-800 dark:text-slate-300">stateless router ACL</strong> (e.g., Cisco IOS extended ACL or AWS NACL), you would also need an explicit outbound/return rule matching ephemeral TCP ports (1024–65535) or the <code className="text-slate-800 dark:text-slate-300">established</code> flag.
        </p>
      </div>

      {results && (
        <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3 shadow-sm dark:shadow-none">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Packet Simulation Trace</span>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
              {results.filter((r) => r.pass).length} / {results.length} compliant
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {results.map(({ probe, actual, matchedRule, pass }) => (
              <div
                key={probe.id}
                className={`p-3 rounded-lg border flex items-start justify-between gap-3 ${
                  pass
                    ? 'bg-emerald-50 dark:bg-emerald-950/20 border-emerald-200 dark:border-emerald-800/60'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-900 dark:text-slate-100">{probe.label}</p>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400 truncate">
                    {probe.srcIp} → {probe.dstIp} ({probe.dstLabel}) · {probe.protocol}/{probe.port}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                    Matched: <span className="text-slate-900 dark:text-slate-200">{matchedRule}</span> ({actual})
                  </p>
                </div>
                <span className={`inline-flex items-center gap-1 text-xs font-medium shrink-0 ${pass ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                  {pass ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                  {pass ? 'Pass' : `Need ${probe.expectedAction}`}
                </span>
              </div>
            ))}
          </div>
          {results.every((r) => r.pass) && (
            <div className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 pt-1">
              <CheckCircle2 className="w-4 h-4" />
              <span>All {results.length} legitimate and unauthorized flows enforced accurately. Perimeter locked.</span>
            </div>
          )}
        </div>
      )}

      {serverError && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/80 text-rose-800 dark:text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          <span>{serverError}</span>
        </div>
      )}
    </div>
  );
}
