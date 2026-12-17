import { useEffect, useRef, useState } from 'react';
import { Network } from 'lucide-react';
import { normalizeOverrideKey } from '../../../shared/campaignNormalization';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { useIsolatedPaneScroll } from '../../utils/useIsolatedPaneScroll';
import { CampaignEvaluationBanner } from './CampaignEvaluationBanner';

interface PacketFrame {
  id: number;
  timestamp: string;
  protocol: string;
  src: string;
  dst: string;
  portsAndFlags: string;
  summary: string;
  layer2: string;
  layer3: string;
  layer4: string;
  layer7Payload: string;
  isMalicious: boolean;
}

const FRAMES: PacketFrame[] = [
  {
    id: 1,
    timestamp: '14:22:01.104',
    protocol: 'DNS',
    src: '10.10.1.42',
    dst: '10.10.2.10',
    portsAndFlags: 'UDP 54112 → 53',
    summary: 'Standard query 0x4b12 A internal-api.acme.internal',
    layer2: 'Ethernet II · Src 00:50:56:aa:12:42 → Dst 00:1a:2b:3c:4d:01 (EtherType 0x0800)',
    layer3: 'IPv4 10.10.1.42 → 10.10.2.10 · TTL 64 · Proto 17 (UDP)',
    layer4: 'UDP SrcPort 54112 → DstPort 53 · Len 52',
    layer7Payload: 'DNS Standard Query (QR=0, RD=1): IN A internal-api.acme.internal (TxID 0x4b12)',
    isMalicious: false,
  },
  {
    id: 2,
    timestamp: '14:22:01.289',
    protocol: 'ARP',
    src: '00:1a:2b:3c:4d:01',
    dst: '00:50:56:aa:12:42',
    portsAndFlags: 'Opcode 2 (Reply)',
    summary: '10.10.1.1 is at 00:1a:2b:3c:4d:01',
    layer2: 'Ethernet II · Src 00:1a:2b:3c:4d:01 → Dst 00:50:56:aa:12:42 (EtherType 0x0806)',
    layer3: 'N/A — ARP Frame (EtherType 0x0806, no IPv4 header) · Sender IP 10.10.1.1 → Target IP 10.10.1.42',
    layer4: 'N/A (ARP has no Transport Layer header)',
    layer7Payload: 'N/A (No Layer 7 payload) — ARP Data: Opcode 2 (Reply), Sender MAC 00:1a:2b:3c:4d:01, Sender IP 10.10.1.1 (matches Core-SW-SVI10 inventory)',
    isMalicious: false,
  },
  {
    id: 3,
    timestamp: '14:22:01.412',
    protocol: 'TCP',
    src: '10.10.1.42',
    dst: '10.10.2.15',
    portsAndFlags: 'TCP 51920 → 443 [SYN]',
    summary: '51920 → 443 [SYN] Seq=0 Win=64240 MSS=1460 SACK_PERM',
    layer2: 'Ethernet II · Src 00:50:56:aa:12:42 → Dst 00:1a:2b:3c:4d:01 (EtherType 0x0800)',
    layer3: 'IPv4 10.10.1.42 → 10.10.2.15 · TTL 64 · DF · Proto 6 (TCP)',
    layer4: 'TCP SrcPort 51920 → DstPort 443 · Flags [SYN] · Seq=0 · Win=64240',
    layer7Payload: '(No application payload — TCP 3-way handshake SYN)',
    isMalicious: false,
  },
  {
    id: 4,
    timestamp: '14:22:01.518',
    protocol: 'TLSv1.3',
    src: '10.10.1.42',
    dst: '10.10.2.15',
    portsAndFlags: 'TCP 51920 → 443 [PSH, ACK]',
    summary: 'Application Data · Len=218',
    layer2: 'Ethernet II · Src 00:50:56:aa:12:42 → Dst 00:1a:2b:3c:4d:01 (EtherType 0x0800)',
    layer3: 'IPv4 10.10.1.42 → 10.10.2.15 · TTL 64 · Proto 6 (TCP)',
    layer4: 'TCP SrcPort 51920 → DstPort 443 · Flags [PSH, ACK] · Seq=518 · Ack=1421',
    layer7Payload: 'TLS 1.3 Record (0x17 0x03 0x03 0x00 0xda): 8e d2 f4 91 b0 44 c9 11 ... (Encrypted Application Data)',
    isMalicious: false,
  },
  {
    id: 5,
    timestamp: '14:22:01.790',
    protocol: 'ARP',
    src: '02:42:ac:11:99:02',
    dst: '00:50:56:aa:12:42',
    portsAndFlags: 'Opcode 2 (Reply)',
    summary: '10.10.1.1 is at 02:42:ac:11:99:02 (unsolicited)',
    layer2: 'Ethernet II · Src 02:42:ac:11:99:02 → Dst 00:50:56:aa:12:42 (EtherType 0x0806)',
    layer3: 'N/A — ARP Frame (EtherType 0x0806, no IPv4 header) · Sender IP 10.10.1.1 → Target IP 10.10.1.42',
    layer4: 'N/A (ARP has no Transport Layer header)',
    layer7Payload: 'N/A (No Layer 7 payload) — ARP Data: Opcode 2 (Reply), Sender MAC 02:42:ac:11:99:02, Sender IP 10.10.1.1 (no preceding ARP Request observed)',
    isMalicious: true,
  },
  {
    id: 6,
    timestamp: '14:22:02.033',
    protocol: 'HTTP',
    src: '10.10.1.42',
    dst: '10.10.2.25',
    portsAndFlags: 'TCP 52008 → 80 [PSH, ACK]',
    summary: 'POST /api/v1/login HTTP/1.1',
    layer2: 'Ethernet II · Src 00:50:56:aa:12:42 → Dst 02:42:ac:11:99:02 (EtherType 0x0800)',
    layer3: 'IPv4 10.10.1.42 → 10.10.2.25 · TTL 64 · Proto 6 (TCP)',
    layer4: 'TCP SrcPort 52008 → DstPort 80 · Flags [PSH, ACK] · Seq=1 · Ack=1',
    layer7Payload: 'POST /api/v1/login HTTP/1.1 | Host: legacy-fin.acme.internal | Body: {"user":"svc_finance","override_key":"GATE-7492"}',
    isMalicious: true,
  },
  {
    id: 7,
    timestamp: '14:22:02.210',
    protocol: 'ICMP',
    src: '10.10.1.42',
    dst: '10.10.1.1',
    portsAndFlags: 'Type 8 Code 0',
    summary: 'Echo (ping) request id=0x0412 seq=1/256 ttl=64',
    layer2: 'Ethernet II · Src 00:50:56:aa:12:42 → Dst 02:42:ac:11:99:02 (EtherType 0x0800)',
    layer3: 'IPv4 10.10.1.42 → 10.10.1.1 · TTL 64 · Proto 1 (ICMP Type 8)',
    layer4: 'ICMP Control Message (No transport port)',
    layer7Payload: 'Echo data: 32 bytes (0x61626364... standard reachability probe)',
    isMalicious: false,
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room04PacketForensics({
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
  const [selectedId, setSelectedId] = useState<number>(() => {
    const raw = Number(initialSavedState?.selectedId);
    return FRAMES.some((f) => f.id === raw) ? raw : 1;
  });
  const [flagged, setFlagged] = useState<number[]>(() => {
    const raw = initialSavedState?.flagged;
    if (!Array.isArray(raw)) return [];
    const validIds = new Set(FRAMES.map((f) => f.id));
    return Array.from(
      new Set(
        raw
          .map((item) => Number(item))
          .filter((n) => Number.isInteger(n) && validIds.has(n))
      )
    );
  });
  const [overrideInput, setOverrideInput] = useState<string>(() =>
    typeof initialSavedState?.overrideInput === 'string' ? initialSavedState.overrideInput : ''
  );
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const flaggedRef = useRef(flagged);
  const mistakesRef = useRef(mistakes);
  const submittingRef = useRef(false);

  useEffect(() => {
    onDraftChange?.({
      selectedId,
      flagged,
      overrideInput,
    });
  }, [selectedId, flagged, overrideInput, onDraftChange]);

  const selectedFrame = FRAMES.find((f) => f.id === selectedId) ?? FRAMES[0];

  const toggleFlag = (id: number) => {
    if (readOnly) return;
    soundFX.click();
    setErrorMsg(null);
    const next = flaggedRef.current.includes(id)
      ? flaggedRef.current.filter((item) => item !== id)
      : [...flaggedRef.current, id];
    flaggedRef.current = next;
    setFlagged(next);
  };

  const handleSubmit = async () => {
    if (readOnly || submittingRef.current || submitting) return;
    const latestFlagged = flaggedRef.current;
    const normalizedKey = normalizeOverrideKey(overrideInput);
    const solution = { flaggedFrameIds: latestFlagged, overrideKey: normalizedKey };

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

    if (latestFlagged.length === 0) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No packet frames have been flagged yet.');
      return;
    }

    const sortedFlagged = [...latestFlagged].sort((a, b) => a - b);
    const isPrimaryOnly = sortedFlagged.length === 2 && sortedFlagged[0] === 5 && sortedFlagged[1] === 6;
    const isPrimaryWithCorroborating =
      sortedFlagged.length === 3 && sortedFlagged[0] === 5 && sortedFlagged[1] === 6 && sortedFlagged[2] === 7;
    const matchesFlags = isPrimaryOnly || isPrimaryWithCorroborating;

    if (!matchesFlags) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The flagged frame selection is incomplete or incorrect.');
      return;
    }

    if (!normalizedKey) {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('No override key has been entered yet.');
      return;
    }

    if (normalizedKey !== 'GATE-7492') {
      soundFX.error();
      mistakesRef.current += 1;
      setMistakes(mistakesRef.current);
      onMistake?.();
      setErrorMsg('The submitted override key is incorrect.');
      return;
    }

    setErrorMsg(null);
    onCaptureSolution?.(solution);
    soundFX.unlock();
    onSolve({ mistakes: mistakesRef.current });
  };

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-sm dark:shadow-none">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200">Captured PCAP Stream (VLAN-Finance · 10.10.1.0/24)</span>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Switch baseline: <code className="text-slate-800 dark:text-slate-300">Core-SW-SVI10 (10.10.1.1) → 00:1a:2b:3c:4d:01</code> · No scheduled HSRP/VRRP failover or gateway maintenance window.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">{flagged.length} frames flagged</span>
        </div>
        <div className="divide-y divide-slate-200 dark:divide-slate-800/70">
          {FRAMES.map((frame) => {
            const isSelected = frame.id === selectedId;
            const isFlagged = flagged.includes(frame.id);
            return (
              <div
                key={frame.id}
                className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors ${
                  isSelected ? 'bg-sky-50 dark:bg-sky-950/35' : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    soundFX.click();
                    setSelectedId(frame.id);
                  }}
                  aria-pressed={isSelected}
                  className="flex-1 flex flex-wrap sm:flex-nowrap items-center gap-x-3 gap-y-1 min-w-0 text-left font-mono text-xs cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-sky-400 rounded"
                >
                  <span className="text-slate-500 tabular-nums shrink-0">#{frame.id}</span>
                  <span className="text-slate-500 dark:text-slate-400 tabular-nums shrink-0">{frame.timestamp}</span>
                  <span className="text-sky-700 dark:text-sky-300 font-semibold w-14 shrink-0">{frame.protocol}</span>
                  <span className="text-slate-600 dark:text-slate-400 shrink-0 hidden md:inline">{frame.src} → {frame.dst}</span>
                  <span className="text-slate-800 dark:text-slate-200 truncate">{frame.summary}</span>
                </button>
                <button
                  type="button"
                  disabled={readOnly}
                  onClick={() => toggleFlag(frame.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 self-start sm:self-auto disabled:cursor-not-allowed ${
                    isFlagged
                      ? 'bg-rose-50 dark:bg-rose-500/20 border-rose-400 dark:border-rose-500/60 text-rose-700 dark:text-rose-300'
                      : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 enabled:hover:text-slate-950 dark:enabled:hover:text-white'
                  }`}
                >
                  {isFlagged ? 'Flagged' : 'Flag Anomaly'}
                </button>
              </div>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div
          ref={leftPaneScrollRef}
          data-testid="room-left-scroll-pane"
          className="lg:col-span-7 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Network className="w-4 h-4 text-sky-600 dark:text-sky-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Frame #{selectedFrame.id} OSI Deep Inspection ({selectedFrame.protocol})
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{selectedFrame.portsAndFlags}</span>
          </div>
          <div className="space-y-2 font-mono text-xs">
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 2 · Data Link</span>
              <span className="text-slate-800 dark:text-slate-200">{selectedFrame.layer2}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 3 · Network</span>
              <span className="text-slate-800 dark:text-slate-200">{selectedFrame.layer3}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 4 · Transport</span>
              <span className="text-slate-800 dark:text-slate-200">{selectedFrame.layer4}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 7 · Observed Payload</span>
              <span className="text-slate-800 dark:text-slate-200 break-all">{selectedFrame.layer7Payload}</span>
            </div>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
            Forensic discipline: An unsolicited ARP reply alone can occur legitimately during VRRP/HSRP failover or interface migration—corroborate it against the switch inventory and subsequent traffic redirection. ARP spoofing operates at Layer 2 (changing only the next-hop Ethernet destination MAC while preserving the Layer 3 destination IP) and does not independently downgrade HTTPS to HTTP. Distinguish <strong className="text-slate-800 dark:text-slate-300">observed wire evidence</strong> (unexpected Layer 2 destination MACs and cleartext payloads) from <strong className="text-slate-800 dark:text-slate-300">inferred attacker activity</strong> (on-path interception or credential harvesting).
          </p>
        </div>

        <div
          ref={rightPaneScrollRef}
          data-testid="room-right-scroll-pane"
          className="lg:col-span-5 bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:overscroll-y-contain shadow-sm dark:shadow-none"
        >
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Submit Forensic Findings</h3>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Flag the primary incident frames (and optionally any subsequent redirected frame corroborating persistent ARP poisoning), then enter the exposed <code className="text-slate-800 dark:text-slate-200">override_key</code>.
            </p>
            <div>
              <label htmlFor="override-key-input" className="block text-xs text-slate-700 dark:text-slate-300 mb-1.5">
                Leaked Override Key
              </label>
              <input
                id="override-key-input"
                type="text"
                value={overrideInput}
                readOnly={readOnly}
                disabled={readOnly}
                onChange={(e) => {
                  if (readOnly) return;
                  setOverrideInput(e.target.value);
                }}
                placeholder="e.g. GATE-0000"
                className="w-full px-3.5 py-2.5 bg-white dark:bg-slate-950 disabled:bg-slate-50 dark:disabled:bg-slate-900/80 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 rounded-lg text-sm font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-sky-500"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {saveProgressControl}
            <button
              type="button"
              onClick={handleSubmit}
              disabled={readOnly || submitting}
              className="inline-flex items-center justify-center min-h-[44px] flex-1 py-2.5 px-4 text-sm font-semibold bg-sky-500 enabled:hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
            >
              {submitting ? 'Verifying...' : 'Seal Wiretap & Unlock Door'}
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
