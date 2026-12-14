import { useMemo, useState } from 'react';
import {
  Cloud,
  FileText,
  Globe,
  Laptop,
  Network,
  Router,
  Server,
  Shield,
} from 'lucide-react';
import type {
  DynamicEvidenceItem,
  NetworkTopologyData,
  NetworkTopologyNode,
  TopologyNodeType,
} from '../types/game';
import { useUiSettings } from '../contexts/UiSettingsContext';
import { soundFX } from '../utils/sound';

interface NetworkTopologyViewerProps {
  topology: NetworkTopologyData;
  evidence: DynamicEvidenceItem[];
  onInspectEvidence: (evidenceId: string) => void;
}

function NodeIcon({ type }: { type: TopologyNodeType }) {
  const cls = 'w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0';
  switch (type) {
    case 'router':
      return <Router className={cls} />;
    case 'switch':
      return <Network className={cls} />;
    case 'firewall':
      return <Shield className={cls} />;
    case 'server':
      return <Server className={cls} />;
    case 'endpoint':
      return <Laptop className={cls} />;
    case 'cloud':
      return <Cloud className={cls} />;
    case 'segment':
    default:
      return <Globe className={cls} />;
  }
}

export function NetworkTopologyViewer({
  topology,
  evidence,
  onInspectEvidence,
}: NetworkTopologyViewerProps) {
  const { isDark } = useUiSettings();
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(
    topology.nodes[0]?.id ?? null
  );

  const evidenceMap = useMemo(
    () => new Map(evidence.map((ev) => [ev.id, ev])),
    [evidence]
  );

  const nodeMap = useMemo(
    () => new Map(topology.nodes.map((node) => [node.id, node])),
    [topology.nodes]
  );

  const selectedNode: NetworkTopologyNode | null =
    (selectedNodeId ? nodeMap.get(selectedNodeId) : null) ?? topology.nodes[0] ?? null;

  const selectedNodeLinks = useMemo(() => {
    if (!selectedNode) return [];
    return topology.links.filter(
      (link) => link.from === selectedNode.id || link.to === selectedNode.id
    );
  }, [topology.links, selectedNode]);

  // Compute deterministic neutral SVG node coordinates across clean horizontal columns
  const layout = useMemo(() => {
    const nodes = topology.nodes;
    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(nodes.length))));
    const colGap = 210;
    const rowGap = 104;
    const padX = 110;
    const padY = 58;
    const positions = new Map<string, { x: number; y: number }>();

    nodes.forEach((node, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      positions.set(node.id, {
        x: padX + col * colGap,
        y: padY + row * rowGap,
      });
    });

    const totalRows = Math.ceil(nodes.length / cols);
    return {
      width: padX * 2 + (cols - 1) * colGap,
      height: padY * 2 + Math.max(0, totalRows - 1) * rowGap,
      positions,
    };
  }, [topology.nodes]);

  if (topology.nodes.length < 2) return null;

  return (
    <section
      aria-label="Network Topology"
      className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden shadow-xs dark:shadow-none"
    >
      <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">Network Topology</h2>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
              {topology.nodes.length} nodes · {topology.links.length} links
            </span>
          </div>
          {topology.summary && (
            <p className="text-xs text-slate-600 dark:text-slate-400">{topology.summary}</p>
          )}
        </div>
        <span className="text-[11px] text-slate-500">
          Select any node to inspect metadata and linked evidence
        </span>
      </div>

      {/* Interactive SVG diagram */}
      <div className="p-4 bg-slate-100/70 dark:bg-slate-950/70 overflow-x-auto">
        <svg
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          className="w-full min-w-[440px] max-h-[300px]"
          role="img"
          aria-label="Logical network topology diagram"
        >
          {/* Connection links */}
          {topology.links.map((link, idx) => {
            const fromPos = layout.positions.get(link.from);
            const toPos = layout.positions.get(link.to);
            if (!fromPos || !toPos) return null;
            const isConnected =
              selectedNode &&
              (link.from === selectedNode.id || link.to === selectedNode.id);
            const midX = (fromPos.x + toPos.x) / 2;
            const midY = (fromPos.y + toPos.y) / 2;
            const linkCaption = [link.protocol, link.label].filter(Boolean).join(' · ');

            return (
              <g key={`link-${link.from}-${link.to}-${idx}`}>
                <line
                  x1={fromPos.x}
                  y1={fromPos.y}
                  x2={toPos.x}
                  y2={toPos.y}
                  stroke={
                    isConnected
                      ? isDark
                        ? '#38bdf8'
                        : '#0284c7'
                      : isDark
                        ? '#334155'
                        : '#94a3b8'
                  }
                  strokeWidth={isConnected ? 2 : 1.5}
                  strokeDasharray={isConnected ? undefined : '4 3'}
                />
                {linkCaption && (
                  <text
                    x={midX}
                    y={midY - 6}
                    textAnchor="middle"
                    className="fill-slate-600 dark:fill-slate-400 text-[10px] font-mono select-none"
                  >
                    {linkCaption.slice(0, 26)}
                  </text>
                )}
              </g>
            );
          })}

          {/* Neutral interactive nodes */}
          {topology.nodes.map((node) => {
            const pos = layout.positions.get(node.id);
            if (!pos) return null;
            const isSelected = selectedNode?.id === node.id;

            return (
              <g
                key={node.id}
                transform={`translate(${pos.x - 82}, ${pos.y - 28})`}
                onClick={() => {
                  soundFX.click();
                  setSelectedNodeId(node.id);
                }}
                className="cursor-pointer"
                role="button"
                tabIndex={0}
                aria-label={`Inspect topology node ${node.label}`}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    soundFX.click();
                    setSelectedNodeId(node.id);
                  }
                }}
              >
                <rect
                  width={164}
                  height={56}
                  rx={10}
                  fill={
                    isDark
                      ? isSelected
                        ? '#0f172a'
                        : '#0b1324'
                      : isSelected
                        ? '#f0f9ff'
                        : '#ffffff'
                  }
                  stroke={
                    isSelected
                      ? isDark
                        ? '#38bdf8'
                        : '#0284c7'
                      : isDark
                        ? '#334155'
                        : '#cbd5e1'
                  }
                  strokeWidth={isSelected ? 2 : 1.2}
                />
                <text
                  x={12}
                  y={22}
                  className="fill-slate-900 dark:fill-slate-100 text-[11px] font-semibold select-none"
                >
                  {node.label.slice(0, 20)}
                </text>
                <text
                  x={12}
                  y={38}
                  className="fill-slate-600 dark:fill-slate-400 text-[10px] font-mono select-none"
                >
                  {(node.ipOrCidr || node.zone || node.type).slice(0, 22)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Accessible node selector buttons + Selected node inspector */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
        <div className="flex flex-wrap gap-2">
          {topology.nodes.map((node) => {
            const isSelected = selectedNode?.id === node.id;
            return (
              <button
                key={`btn-${node.id}`}
                type="button"
                onClick={() => {
                  soundFX.click();
                  setSelectedNodeId(node.id);
                }}
                aria-pressed={isSelected}
                className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[38px] text-xs font-medium rounded-lg border transition-colors ${
                  isSelected
                    ? 'bg-sky-50 dark:bg-sky-500/15 border-sky-400 dark:border-sky-500/60 text-sky-900 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-slate-100'
                }`}
              >
                <NodeIcon type={node.type} />
                <span>{node.label}</span>
              </button>
            );
          })}
        </div>

        {selectedNode && (
          <div className="bg-slate-50 dark:bg-slate-950/80 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <NodeIcon type={selectedNode.type} />
                <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {selectedNode.label}
                </span>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400 capitalize">
                  ({selectedNode.type})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-700 dark:text-slate-300">
                {selectedNode.ipOrCidr && <span>{selectedNode.ipOrCidr}</span>}
                {selectedNode.ipOrCidr && selectedNode.zone && (
                  <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">·</span>
                )}
                {selectedNode.zone && <span className="text-slate-600 dark:text-slate-400">{selectedNode.zone}</span>}
              </div>
            </div>

            {selectedNode.role && (
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{selectedNode.role}</p>
            )}

            {selectedNodeLinks.length > 0 && (
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">Logical Connections</p>
                <div className="flex flex-wrap gap-2 text-xs font-mono text-slate-700 dark:text-slate-300">
                  {selectedNodeLinks.map((link, idx) => {
                    const peerId = link.from === selectedNode.id ? link.to : link.from;
                    const peer = nodeMap.get(peerId);
                    const detail = [link.protocol, link.label].filter(Boolean).join(' · ');
                    return (
                      <span
                        key={`peer-${idx}-${peerId}`}
                        className="px-2 py-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded text-[11px]"
                      >
                        ↔ {peer?.label ?? peerId}
                        {detail ? ` (${detail})` : ''}
                      </span>
                    );
                  })}
                </div>
              </div>
            )}

            {selectedNode.evidenceIds && selectedNode.evidenceIds.length > 0 && (
              <div className="space-y-1.5 pt-1 border-t border-slate-200 dark:border-slate-800/80">
                <p className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Associated Evidence Artifacts
                </p>
                <div className="flex flex-wrap gap-2">
                  {selectedNode.evidenceIds.map((evId) => {
                    const ev = evidenceMap.get(evId);
                    if (!ev) return null;
                    return (
                      <button
                        key={`jump-${evId}`}
                        type="button"
                        onClick={() => {
                          soundFX.click();
                          onInspectEvidence(ev.id);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-medium bg-sky-50 dark:bg-sky-500/10 hover:bg-sky-100 dark:hover:bg-sky-500/20 border border-sky-300 dark:border-sky-500/40 text-sky-800 dark:text-sky-300 rounded-lg transition-colors"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        Inspect: {ev.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
