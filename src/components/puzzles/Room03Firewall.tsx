import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, CheckCircle2, Play, ShieldAlert, ShieldCheck } from 'lucide-react';
import {
  matchesFirewallRule,
  ROOM3_PROBES,
  ROOM3_RULE_DEFS,
  type Room3Probe,
} from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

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

const INITIAL_RULES: FirewallRule[] = [
  { id: 'r-any', label: 'Legacy Troubleshoot Rule', srcCidr: '0.0.0.0/0', dstCidr: '0.0.0.0/0', dstLabel: 'Any', protocol: 'TCP', port: '22,23,3389', action: 'ALLOW' },
  { id: 'r-https', label: 'Public Web HTTPS', srcCidr: '0.0.0.0/0', dstCidr: '10.20.10.0/24', dstLabel: 'Web-DMZ', protocol: 'TCP', port: '443', action: 'ALLOW' },
  { id: 'r-ssh-vpn', label: 'Admin VPN SSH', srcCidr: '10.8.0.0/24', dstCidr: '10.20.30.10/32', dstLabel: 'Bastion', protocol: 'TCP', port: '22', action: 'ALLOW' },
  { id: 'r-smb', label: 'Inbound SMB', srcCidr: '0.0.0.0/0', dstCidr: '10.20.40.0/24', dstLabel: 'Internal', protocol: 'TCP', port: '445', action: 'ALLOW' },
  { id: 'r-catchall', label: 'Default Catch-All', srcCidr: '0.0.0.0/0', dstCidr: '0.0.0.0/0', dstLabel: 'Any', protocol: 'ANY', port: 'ANY', action: 'DENY' },
];

function matchesRule(rule: FirewallRule, probe: Room3Probe): boolean {
  const def = ROOM3_RULE_DEFS[rule.id];
  if (!def) return false;
  return matchesFirewallRule(def, probe);
}

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room03Firewall({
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
  const [rules, setRules] = useState<FirewallRule[]>(() => {
    const rawRules = initialSavedState?.rules;
    if (!Array.isArray(rawRules)) return INITIAL_RULES;
    const byId = new Map(INITIAL_RULES.map((r) => [r.id, r]));
    const seen = new Set<string>();
    const restored: FirewallRule[] = [];
    for (const item of rawRules) {
      if (!item || typeof item !== 'object') continue;
      const id = (item as { id?: unknown }).id;
      const action = (item as { action?: unknown }).action;
      if (typeof id !== 'string' || seen.has(id)) continue;
      const base = byId.get(id);
      if (!base) continue;
      seen.add(id);
      restored.push({
        ...base,
        action: action === 'ALLOW' || action === 'DENY' ? action : base.action,
      });
    }
    for (const base of INITIAL_RULES) {
      if (!seen.has(base.id)) {
        restored.push(base);
      }
    }
    return restored.length === INITIAL_RULES.length ? restored : INITIAL_RULES;
  });
  const [results, setResults] = useState<{ probe: Room3Probe; actual: 'ALLOW' | 'DENY'; matchedRule: string; pass: boolean }[] | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);

  const rulesRef = useRef(rules);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      rules: rules.map(({ id, action }) => ({ id, action })),
    });
  }, [rules, onDraftChange]);

  const moveRule = (index: number, delta: -1 | 1) => {
    if (readOnly) return;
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
    if (readOnly) return;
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
    if (readOnly || submittingRef.current || submitting) return;
    setServerError(null);
    const latestRules = rulesRef.current;
    const evaluated = ROOM3_PROBES.map((probe) => {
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
      setServerError('The firewall policy failed one or more traffic simulation checks.');
      return;
    }

    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 rounded-xl p-4 text-xs text-slate-600 dark:text-slate-400 leading-relaxed space-y-1.5">
        <p className="font-semibold text-slate-800 dark:text-slate-200">
          Network Segments &amp; Required Perimeter Policy
        </p>
        <p>
          <strong className="text-slate-800 dark:text-slate-300">Required Flows:</strong> Permit public <code className="font-mono text-slate-800 dark:text-slate-200">TCP/443</code> to <code className="font-mono text-slate-800 dark:text-slate-200">Web-DMZ (10.20.10.0/24)</code> and permit <code className="font-mono text-slate-800 dark:text-slate-200">TCP/22</code> from <code className="font-mono text-slate-800 dark:text-slate-200">Admin VPN (10.8.0.0/24)</code> exclusively to <code className="font-mono text-slate-800 dark:text-slate-200">Bastion (10.20.30.10/32)</code>.
        </p>
        <p>
          <strong className="text-slate-800 dark:text-slate-300">Prohibited Flows:</strong> Deny external SSH, Telnet (<code className="font-mono text-slate-800 dark:text-slate-200">TCP/23</code>), SMB (<code className="font-mono text-slate-800 dark:text-slate-200">TCP/445</code>), RDP (<code className="font-mono text-slate-800 dark:text-slate-200">TCP/3389</code>), unencrypted HTTP (<code className="font-mono text-slate-800 dark:text-slate-200">TCP/80</code>), UDP protocol mismatches, and any traffic targeting adjacent subnets or non-bastion hosts.
        </p>
      </div>

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm dark:shadow-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Edge Stateful Firewall Policy (Top-Down First Match)</h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Reorder specificity and toggle ALLOW / DENY. Any valid policy passing all legitimate &amp; unauthorized traffic checks is accepted.
          </p>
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
                  disabled={readOnly}
                  onClick={() => toggleAction(rule.id)}
                  className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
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
                  disabled={readOnly || idx === 0}
                  aria-label="Move rule up"
                  className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 enabled:hover:bg-slate-200 dark:enabled:hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"
                >
                  <ArrowUp className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => moveRule(idx, 1)}
                  disabled={readOnly || idx === rules.length - 1}
                  aria-label="Move rule down"
                  className="p-2 rounded-lg bg-slate-100 dark:bg-slate-800 enabled:hover:bg-slate-200 dark:enabled:hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700"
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

      <div className="flex flex-wrap items-center justify-end gap-2.5">
        {saveProgressControl}
        <button
          type="button"
          onClick={runSimulation}
          disabled={readOnly || submitting}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <Play className="w-4 h-4" />
          {submitting ? 'Verifying...' : 'Test Traffic Flow'}
        </button>
        {viewSolutionControl}
      </div>

      {serverError && (
        <CampaignEvaluationBanner
          message={serverError}
          attemptsRemaining={attemptsRemaining ?? Math.max(0, maxAttempts - mistakes)}
          maxAttempts={maxAttempts}
          isReplay={isReplay}
        />
      )}
    </div>
  );
}
