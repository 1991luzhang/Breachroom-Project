import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Network } from 'lucide-react';
import type { PuzzleSolvePayload, PuzzleVerifyProps } from '../../types/game';
import { soundFX } from '../../utils/sound';

interface PacketFrame {
  id: number;
  timestamp: string;
  protocol: string;
  src: string;
  dst: string;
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
    timestamp: '00:00.104',
    protocol: 'DNS',
    src: '10.10.1.42',
    dst: '10.10.1.10',
    summary: 'Standard query A internal-api.acme.local',
    layer2: 'Src MAC 00:50:56:AA:12:42 → Dst MAC 00:1A:2B:3C:4D:01',
    layer3: 'IPv4 10.10.1.42 → 10.10.1.10 (TTL 64)',
    layer4: 'UDP SrcPort 54112 → DstPort 53',
    layer7Payload: 'Query: IN A internal-api.acme.local | Response: 10.10.1.15',
    isMalicious: false,
  },
  {
    id: 2,
    timestamp: '00:00.289',
    protocol: 'ARP',
    src: '00:1A:2B:3C:4D:01',
    dst: 'Broadcast',
    summary: 'Authentic Gateway 10.10.1.1 is at 00:1A:2B:3C:4D:01',
    layer2: 'Src MAC 00:1A:2B:3C:4D:01 → ff:ff:ff:ff:ff:ff',
    layer3: 'ARP Operation: Reply (2)',
    layer4: 'N/A (Data Link Layer 2)',
    layer7Payload: 'Sender IP 10.10.1.1 | Authentic Core Switch SVI MAC',
    isMalicious: false,
  },
  {
    id: 3,
    timestamp: '00:00.412',
    protocol: 'TCP',
    src: '10.10.1.42',
    dst: '10.10.1.15',
    summary: '51920 → 443 [SYN] Seq=0 Win=64240',
    layer2: 'Src MAC 00:50:56:AA:12:42 → Dst MAC 00:1A:2B:3C:4D:01',
    layer3: 'IPv4 10.10.1.42 → 10.10.1.15',
    layer4: 'TCP SrcPort 51920 → DstPort 443 [SYN]',
    layer7Payload: 'Handshake initiation for encrypted TLS session',
    isMalicious: false,
  },
  {
    id: 4,
    timestamp: '00:00.518',
    protocol: 'TLSv1.3',
    src: '10.10.1.42',
    dst: '10.10.1.15',
    summary: 'Application Data (Encrypted)',
    layer2: 'Src MAC 00:50:56:AA:12:42 → Dst MAC 00:1A:2B:3C:4D:01',
    layer3: 'IPv4 10.10.1.42 → 10.10.1.15',
    layer4: 'TCP 51920 → 443 [PSH, ACK]',
    layer7Payload: 'Ciphertext: 17 03 03 00 4a 8e d2 f4 91 b0 44 ... (TLS 1.3 protected)',
    isMalicious: false,
  },
  {
    id: 5,
    timestamp: '00:00.790',
    protocol: 'ARP',
    src: 'DE:AD:BE:EF:99:02',
    dst: '10.10.1.42',
    summary: 'Gratuitous Reply: 10.10.1.1 is at DE:AD:BE:EF:99:02',
    layer2: 'Src MAC DE:AD:BE:EF:99:02 → Dst MAC 00:50:56:AA:12:42',
    layer3: 'ARP Operation: Unsolicited Spoofed Reply',
    layer4: 'N/A (Data Link Layer 2)',
    layer7Payload: 'ALERT: Conflicting MAC claims Gateway IP 10.10.1.1 (AiTM hijack)',
    isMalicious: true,
  },
  {
    id: 6,
    timestamp: '00:01.033',
    protocol: 'HTTP',
    src: '10.10.1.42',
    dst: '10.10.1.25',
    summary: 'POST /api/v1/login HTTP/1.1 (Cleartext)',
    layer2: 'Src MAC 00:50:56:AA:12:42 → Dst MAC DE:AD:BE:EF:99:02',
    layer3: 'IPv4 10.10.1.42 → 10.10.1.25',
    layer4: 'TCP SrcPort 52008 → DstPort 80 [PSH, ACK]',
    layer7Payload: 'POST /api/v1/login | Body: {"user":"svc_finance","override_key":"GATE-7492"}',
    isMalicious: true,
  },
  {
    id: 7,
    timestamp: '00:01.210',
    protocol: 'ICMP',
    src: '10.10.1.42',
    dst: '10.10.1.1',
    summary: 'Echo (ping) request id=0x0412 seq=1',
    layer2: 'Src MAC 00:50:56:AA:12:42 → Dst MAC DE:AD:BE:EF:99:02',
    layer3: 'IPv4 10.10.1.42 → 10.10.1.1 (ICMP Type 8)',
    layer4: 'Network Layer Control Message',
    layer7Payload: 'Standard reachability check payload (32 bytes)',
    isMalicious: false,
  },
];

interface Props extends PuzzleVerifyProps {
  onSolve: (payload: PuzzleSolvePayload) => void;
}

export function Room04PacketForensics({ onSolve, onMistake, onVerifySolution }: Props) {
  const [selectedId, setSelectedId] = useState<number>(1);
  const [flagged, setFlagged] = useState<number[]>([]);
  const [overrideInput, setOverrideInput] = useState('');
  const [mistakes, setMistakes] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedFrame = FRAMES.find((f) => f.id === selectedId) ?? FRAMES[0];

  const toggleFlag = (id: number) => {
    soundFX.click();
    setErrorMsg(null);
    setFlagged((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const expectedIds = FRAMES.filter((f) => f.isMalicious).map((f) => f.id);
    const matchesFlags =
      flagged.length === expectedIds.length && expectedIds.every((id) => flagged.includes(id));

    if (!matchesFlags) {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Flag exactly the 2 compromised frames (the rogue ARP spoof and the cleartext HTTP leak).');
      return;
    }

    if (overrideInput.trim().toUpperCase() !== 'GATE-7492') {
      soundFX.error();
      setMistakes((c) => c + 1);
      onMistake?.();
      setErrorMsg('Incorrect override key. Inspect the Layer 7 ASCII payload of the cleartext HTTP POST frame.');
      return;
    }

    const payload: PuzzleSolvePayload = { mistakes };
    if (onVerifySolution) {
      setSubmitting(true);
      try {
        const res = await onVerifySolution(
          { flaggedFrameIds: flagged, overrideKey: overrideInput },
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
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
          <span className="text-sm font-semibold text-slate-200">Captured PCAP Stream (VLAN-Finance)</span>
          <span className="text-xs font-mono text-slate-400 tabular-nums">{flagged.length} frames flagged</span>
        </div>
        <div className="divide-y divide-slate-800/70">
          {FRAMES.map((frame) => {
            const isSelected = frame.id === selectedId;
            const isFlagged = flagged.includes(frame.id);
            return (
              <div
                key={frame.id}
                onClick={() => {
                  soundFX.click();
                  setSelectedId(frame.id);
                }}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') setSelectedId(frame.id);
                }}
                className={`p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer transition-colors ${
                  isSelected ? 'bg-sky-950/35' : 'hover:bg-slate-800/40'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0 font-mono text-xs">
                  <span className="text-slate-500 tabular-nums shrink-0">#{frame.id}</span>
                  <span className="text-slate-400 tabular-nums shrink-0">{frame.timestamp}</span>
                  <span className="text-sky-300 font-semibold w-14 shrink-0">{frame.protocol}</span>
                  <span className="text-slate-200 truncate">{frame.summary}</span>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleFlag(frame.id);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                    isFlagged
                      ? 'bg-rose-500/20 border-rose-500/60 text-rose-300'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:text-white'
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
        <div className="lg:col-span-7 bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
            <Network className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-slate-100">
              Frame #{selectedFrame.id} OSI Deep Inspection ({selectedFrame.protocol})
            </h3>
          </div>
          <div className="space-y-2 font-mono text-xs">
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 2 · Data Link</span>
              <span className="text-slate-200">{selectedFrame.layer2}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 3 · Network</span>
              <span className="text-slate-200">{selectedFrame.layer3}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 4 · Transport</span>
              <span className="text-slate-200">{selectedFrame.layer4}</span>
            </div>
            <div className="p-2.5 rounded-lg bg-slate-950/70 border border-slate-800">
              <span className="text-slate-500 block mb-0.5">Layer 7 · Decoded Payload</span>
              <span className="text-amber-300 break-all">{selectedFrame.layer7Payload}</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-slate-900/90 border border-slate-800 rounded-xl p-5 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-100">Submit Forensic Findings</h3>
            <p className="text-xs text-slate-400 leading-relaxed">
              Flag the 2 anomalous frames above and enter the exposed <code className="text-slate-200">override_key</code> leaked in cleartext.
            </p>
            <div>
              <label htmlFor="override-key-input" className="block text-xs text-slate-300 mb-1.5">
                Leaked Override Key
              </label>
              <input
                id="override-key-input"
                type="text"
                value={overrideInput}
                onChange={(e) => setOverrideInput(e.target.value)}
                placeholder="e.g. GATE-0000"
                className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-lg text-sm font-mono text-slate-100 placeholder:text-slate-500 focus:border-sky-500"
              />
            </div>
          </div>

          <button
            type="button"
            onClick={handleSubmit}
            disabled={submitting}
            className="w-full py-2.5 text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap"
          >
            {submitting ? 'Verifying...' : 'Seal Wiretap & Unlock Door'}
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2.5 p-3.5 rounded-lg border bg-rose-950/40 border-rose-800/80 text-rose-200 text-sm">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {!errorMsg && flagged.length === 2 && (
        <div className="flex items-center gap-2 text-xs text-sky-300">
          <CheckCircle2 className="w-4 h-4" />
          <span>2 frames selected. Enter the leaked key and submit to verify.</span>
        </div>
      )}
    </div>
  );
}
