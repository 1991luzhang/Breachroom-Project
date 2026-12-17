import { useEffect, useRef, useState } from 'react';
import { Cpu, ShieldCheck } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

interface NetworkNode {
  id: string;
  hostname: string;
  ip: string;
  role: string;
  telemetrySummary: string;
  impactNote: string;
  processes: string[];
  networkConnections: string[];
  compromised: boolean;
}

const NODES: NetworkNode[] = [
  {
    id: 'ws04',
    hostname: 'Workstation-04',
    ip: '10.20.12.44',
    role: 'Finance Workstation',
    telemetrySummary: '08:14 UTC · 3 process events · 2 outbound connections',
    impactNote: 'Single-user finance endpoint; isolating pauses local workstation tasks.',
    processes: [
      '08:14:02 UTC · OUTLOOK.EXE -> mshta.exe "C:\\Users\\m.lee\\Downloads\\invoice_88412.hta"',
      '08:14:11 UTC · powershell.exe -NoProfile -WindowStyle Hidden -EncodedCommand SQBFAFgAKABOAGUAdwAtAE8AYgBqAGUAYwB0...',
      '08:18:52 UTC · net.exe use \\\\10.20.10.12\\ADMIN$ /user:CORP\\svc_admin',
    ],
    networkConnections: [
      'TCP 10.20.12.44:51822 -> 198.51.100.74:443 (ESTABLISHED)',
      'TCP 10.20.12.44:51845 -> 10.20.10.12:445 (SMB auth as CORP\\svc_admin)',
    ],
    compromised: true,
  },
  {
    id: 'jump02',
    hostname: 'JumpHost-02',
    ip: '10.20.10.12',
    role: 'Admin Bastion Host',
    telemetrySummary: '08:19 UTC · 3 process events · 3 network flows',
    impactNote: 'Administrative bastion host; isolating interrupts interactive remote administration.',
    processes: [
      '08:19:04 UTC · sshd.exe (listening on TCP/22)',
      '08:19:41 UTC · PsExec64.exe \\\\10.20.20.10 -accepteula -s cmd.exe /c "vssadmin.exe delete shadows /all /quiet & C:\\ProgramData\\locker64.exe"',
      '08:21:18 UTC · wmic.exe /node:"10.20.1.5" process call create "cmd.exe /c ntdsutil.exe \\"ac i ntds\\" ifm \\"create full C:\\Temp\\dump\\" q q"',
    ],
    networkConnections: [
      'TCP 10.20.12.44:51845 -> 10.20.10.12:445 (Inbound SMB)',
      'TCP 10.20.10.12:49210 -> 10.20.20.10:445 (Outbound SMB)',
      'TCP 10.20.10.12:49302 -> 10.20.1.5:135 (Outbound WMI/DCOM)',
    ],
    compromised: true,
  },
  {
    id: 'fs01',
    hostname: 'FileShare-01',
    ip: '10.20.20.10',
    role: 'Enterprise SMB Storage',
    telemetrySummary: '08:22 UTC · 2 process events · High disk I/O spike',
    impactNote: 'Departmental SMB file server; isolating interrupts shared finance directory access.',
    processes: [
      '08:22:15 UTC · services.exe -> PSEXESVC.exe -> cmd.exe -> vssadmin.exe delete shadows /all /quiet',
      '08:22:29 UTC · locker64.exe --threads 8 --ext .locked --path D:\\FinanceShares (simulated ransomware binary)',
    ],
    networkConnections: [
      'TCP 10.20.10.12:49210 -> 10.20.20.10:445 (Inbound SMB)',
    ],
    compromised: true,
  },
  {
    id: 'dc01',
    hostname: 'DC-Primary',
    ip: '10.20.1.5',
    role: 'Active Directory Domain Controller',
    telemetrySummary: '08:24 UTC · 2 process events · Directory service activity',
    impactNote: 'Primary Active Directory DC (10.20.1.5); standby partner DC-Secondary (10.20.1.6) preserves Kerberos/LDAP availability during emergency isolation, though replicated AD state must still be audited for integrity.',
    processes: [
      '08:24:03 UTC · WmiPrvSE.exe -> cmd.exe -> ntdsutil.exe "ac i ntds" ifm "create full C:\\Temp\\dump" q q',
      '08:24:11 UTC · rundll32.exe (spawned locally by WmiPrvSE.exe under logon session correlated to 10.20.10.12) opened PROCESS_VM_READ handle to lsass.exe',
    ],
    networkConnections: [
      'TCP 10.20.10.12:49302 -> 10.20.1.5:135 (Inbound WMI/DCOM)',
    ],
    compromised: true,
  },
  {
    id: 'webdmz',
    hostname: 'Web-DMZ',
    ip: '172.16.1.20',
    role: 'Public Customer Portal',
    telemetrySummary: '08:21 UTC · 3 process events · Scheduled reload alert',
    impactNote: 'Public customer web portal; isolating interrupts external customer HTTPS availability.',
    processes: [
      '08:21:00 UTC · cron -> /usr/sbin/logrotate /etc/logrotate.d/nginx',
      '08:21:02 UTC · nginx: master process reload (PID 1042, user www-data)',
      '08:21:05 UTC · node /srv/portal/server.js (worker uptime 14d)',
    ],
    networkConnections: [
      'TCP 172.16.1.20:443 <- 198.51.100.14:52340 (ESTABLISHED · HTTPS)',
      'TCP 172.16.1.20:443 <- 203.0.113.19:54108 (ESTABLISHED · HTTPS)',
    ],
    compromised: false,
  },
  {
    id: 'backup',
    hostname: 'Backup-NAS',
    ip: '10.20.99.5',
    role: 'Immutable WORM Snapshot Vault',
    telemetrySummary: '08:00 UTC · 1 scheduled process · Management VLAN policy',
    impactNote: 'Immutable snapshot appliance; WORM locks prevent post-snapshot alteration, but snapshots must still be validated in clean staging before restoration.',
    processes: [
      '08:00:00 UTC · zfs-immutable-daemon --read-only-lock --verify-checksums (simulated appliance WORM snapshot-lock service)',
    ],
    networkConnections: [
      'TCP 10.20.99.5:443 (Management VLAN pull-only replication; inbound SMB/WMI/SSH blocked by VLAN ACL)',
    ],
    compromised: false,
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room08Ransomware({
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
  const validNodeIds = new Set(NODES.map((n) => n.id));

  const [selectedNodeId, setSelectedNodeId] = useState<string>(() => {
    const raw = initialSavedState?.selectedNodeId;
    return typeof raw === 'string' && validNodeIds.has(raw) ? raw : 'ws04';
  });
  const [isolatedIds, setIsolatedIds] = useState<string[]>(() => {
    const raw = initialSavedState?.isolatedIds;
    if (!Array.isArray(raw)) return [];
    return Array.from(
      new Set(raw.filter((id): id is string => typeof id === 'string' && validNodeIds.has(id)))
    );
  });
  const [shadowCmd, setShadowCmd] = useState<string>(() => {
    const raw = initialSavedState?.shadowCmd;
    return raw === 'certutil' || raw === 'vssadmin' || raw === 'bitsadmin' || raw === 'arp'
      ? raw
      : '';
  });
  const [preserveEvidence, setPreserveEvidence] = useState<boolean>(() =>
    Boolean(initialSavedState?.preserveEvidence)
  );
  const [validateBackups, setValidateBackups] = useState<boolean>(() =>
    Boolean(initialSavedState?.validateBackups)
  );
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isolatedIdsRef = useRef(isolatedIds);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      selectedNodeId,
      isolatedIds,
      shadowCmd,
      preserveEvidence,
      validateBackups,
    });
  }, [selectedNodeId, isolatedIds, shadowCmd, preserveEvidence, validateBackups, onDraftChange]);

  const selectedNode = NODES.find((n) => n.id === selectedNodeId) ?? NODES[0];

  const toggleIsolate = (id: string) => {
    if (readOnly) return;
    soundFX.click();
    setErrorMsg(null);
    const next = isolatedIdsRef.current.includes(id)
      ? isolatedIdsRef.current.filter((item) => item !== id)
      : [...isolatedIdsRef.current, id];
    isolatedIdsRef.current = next;
    setIsolatedIds(next);
  };

  const handleContain = async () => {
    if (readOnly || submittingRef.current || submitting) return;
    const latestIsolated = isolatedIdsRef.current;
    const solution = {
      isolatedIds: latestIsolated,
      shadowCmd,
      preserveEvidence,
      validateBackups,
    };

    if (onVerifySolution) {
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const res = await onVerifySolution(solution, {
          mistakes: mistakesRef.current,
          firstTryBonus: mistakesRef.current === 0,
        });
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
        onSolve({ mistakes: mistakesRef.current, firstTryBonus: mistakesRef.current === 0 });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
      return;
    }

    if (latestIsolated.length === 0) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No hosts have been isolated yet.');
      return;
    }

    const expectedIds = NODES.filter((n) => n.compromised).map((n) => n.id);
    const exactMatch =
      latestIsolated.length === expectedIds.length && expectedIds.every((id) => latestIsolated.includes(id));

    if (!exactMatch) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The host isolation selection is incomplete or incorrect.');
      return;
    }

    if (!shadowCmd) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No shadow-copy deletion utility has been selected yet.');
      return;
    }

    if (shadowCmd !== 'vssadmin') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected shadow-copy deletion utility is incorrect.');
      return;
    }

    if (!preserveEvidence || !validateBackups) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The selected operational response safeguards are incomplete.');
      return;
    }

    setErrorMsg(null);
    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current, firstTryBonus: mistakesRef.current === 0 });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
        {NODES.map((node) => {
          const isSelected = node.id === selectedNodeId;
          const isIsolated = isolatedIds.includes(node.id);
          return (
            <div
              key={node.id}
              className={`p-4 rounded-xl border transition-colors space-y-2 shadow-sm dark:shadow-none ${
                isSelected
                  ? 'bg-sky-50 dark:bg-sky-950/35 border-sky-400 dark:border-sky-500/70'
                  : 'bg-white dark:bg-slate-900/90 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setSelectedNodeId(node.id);
                  }}
                  aria-pressed={isSelected}
                  className="flex-1 min-w-0 text-left space-y-2 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <Cpu className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{node.hostname}</span>
                  </div>
                  <p className="text-xs font-mono text-slate-600 dark:text-slate-400">
                    {node.ip} · {node.role}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">{node.telemetrySummary}</p>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => toggleIsolate(node.id)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-lg border whitespace-nowrap shrink-0 disabled:cursor-not-allowed ${
                    isIsolated
                      ? 'bg-amber-50 dark:bg-amber-500/20 border-amber-400 dark:border-amber-500/70 text-amber-800 dark:text-amber-200'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  {isIsolated ? 'Isolated' : 'Isolate Host'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          ref={leftPaneScrollRef}
          data-testid="room-left-scroll-pane"
          className="lg:col-span-7 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              EDR Process &amp; Network Telemetry — {selectedNode.hostname}
            </h3>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{selectedNode.ip}</span>
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-400">Observed Processes</p>
            {selectedNode.processes.map((proc) => (
              <div key={proc} className="p-2.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-xs text-slate-800 dark:text-slate-200 break-all">
                {proc}
              </div>
            ))}
          </div>
          <div className="space-y-2">
            <p className="text-xs font-medium text-slate-600 dark:text-slate-400">Observed Network Flows</p>
            {selectedNode.networkConnections.map((conn) => (
              <div key={conn} className="p-2.5 bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg font-mono text-xs text-sky-700 dark:text-sky-300 break-all">
                {conn}
              </div>
            ))}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            <strong className="text-slate-800 dark:text-slate-300">Operational Impact Note:</strong> {selectedNode.impactNote}
          </p>
        </div>

        <div
          ref={rightPaneScrollRef}
          data-testid="room-right-scroll-pane"
          className="lg:col-span-5 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Incident Containment &amp; Recovery Controls</h3>
            <div className="space-y-2">
              <p className="text-xs text-slate-600 dark:text-slate-400">
                1. Identify the Windows utility executing shadow-copy deletion in host telemetry:
              </p>
              <div className="grid grid-cols-2 gap-2">
                {['certutil', 'vssadmin', 'bitsadmin', 'arp'].map((tool) => (
                  <button
                    key={tool}
                    type="button"
                    disabled={readOnly}
                    onClick={() => {
                      if (readOnly) return;
                      soundFX.click();
                      setShadowCmd(tool);
                    }}
                    className={`px-3 py-2 text-xs font-mono rounded-lg border disabled:cursor-not-allowed ${
                      shadowCmd === tool
                        ? 'bg-sky-50 dark:bg-sky-500/20 border-sky-500 dark:border-sky-400 text-sky-800 dark:text-sky-200 font-semibold'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-300 dark:border-slate-800 text-slate-600 dark:text-slate-400 enabled:hover:text-slate-900 dark:enabled:hover:text-slate-200'
                    }`}
                  >
                    {tool}.exe
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs text-slate-600 dark:text-slate-400">2. Operational Response Safeguards:</p>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setPreserveEvidence((v) => !v);
                }}
                className={`w-full text-left px-3 py-2.5 text-xs rounded-lg border transition-colors disabled:cursor-not-allowed ${
                  preserveEvidence
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/60 text-emerald-800 dark:text-emerald-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 enabled:hover:border-slate-300 dark:enabled:hover:border-slate-700'
                }`}
              >
                {preserveEvidence ? '✓ ' : ''}Isolate compromised hosts immediately via EDR, preserve volatile memory/logs without delaying containment, and coordinate AD failover before clean rebuild
              </button>
              <button
                type="button"
                disabled={readOnly}
                onClick={() => {
                  if (readOnly) return;
                  soundFX.click();
                  setValidateBackups((v) => !v);
                }}
                className={`w-full text-left px-3 py-2.5 text-xs rounded-lg border transition-colors disabled:cursor-not-allowed ${
                  validateBackups
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 border-emerald-400 dark:border-emerald-500/60 text-emerald-800 dark:text-emerald-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 enabled:hover:border-slate-300 dark:enabled:hover:border-slate-700'
                }`}
              >
                {validateBackups ? '✓ ' : ''}Verify clean immutable snapshots &amp; scan recovery media before restoration
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {saveProgressControl}
            <button
              type="button"
              onClick={handleContain}
              disabled={readOnly || submitting}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'Verifying...' : `Execute Network Containment (${isolatedIds.length} hosts)`}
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
