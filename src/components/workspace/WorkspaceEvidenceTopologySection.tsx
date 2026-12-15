import { lazy, Suspense, useEffect, useState, type RefObject } from 'react';
import { FileText, Network } from 'lucide-react';
import type {
  DynamicEvidenceItem,
  NetworkTopologyData,
  TutorSelectedEvidence,
} from '../../types/game';
import { soundFX } from '../../utils/sound';
import { EvidenceExplorer } from '../EvidenceExplorer';
import { LoadingStateCard } from './StatusFeedback';

const NetworkTopologyViewer = lazy(() =>
  import('../NetworkTopologyViewer').then((m) => ({
    default: m.NetworkTopologyViewer,
  }))
);

export type EvidenceTopologyView = 'evidence' | 'topology';

/**
 * Returns true only when meaningful topology data (>= 2 nodes and valid links array) exists.
 * Prevents showing empty or fabricated topology tabs.
 */
export function hasMeaningfulTopology(
  topology: NetworkTopologyData | null | undefined
): topology is NetworkTopologyData {
  return Boolean(
    topology &&
      Array.isArray(topology.nodes) &&
      topology.nodes.length >= 2 &&
      Array.isArray(topology.links)
  );
}

export interface WorkspaceEvidenceTopologySectionProps {
  evidence: DynamicEvidenceItem[];
  topology: NetworkTopologyData | null | undefined;
  activeView: EvidenceTopologyView;
  onChangeView: (view: EvidenceTopologyView) => void;
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  bookmarkedIds: string[];
  onToggleBookmark: (id: string) => void;
  markedLines: Record<string, number[]>;
  onToggleMarkLine: (artifactId: string, lineNumber: number) => void;
  onAskGeminiAboutEvidence?: (evidence: TutorSelectedEvidence) => void;
  onInspectEvidenceFromTopology: (artifactId: string) => void;
  focusTarget?: { artifactId: string; lineNumber?: number; nonce: number } | null;
  sectionRef?: RefObject<HTMLDivElement | null>;
}

/**
 * Section 4: Unified Evidence & Topology Explorer shared identically across
 * Training Academy and Dynamic Challenge Mode.
 */
export function WorkspaceEvidenceTopologySection({
  evidence,
  topology,
  activeView,
  onChangeView,
  activeArtifactId,
  onSelectArtifact,
  bookmarkedIds,
  onToggleBookmark,
  markedLines,
  onToggleMarkLine,
  onAskGeminiAboutEvidence,
  onInspectEvidenceFromTopology,
  focusTarget,
  sectionRef,
}: WorkspaceEvidenceTopologySectionProps) {
  const showTopology = hasMeaningfulTopology(topology);
  const resolvedView: EvidenceTopologyView =
    activeView === 'topology' && showTopology ? 'topology' : 'evidence';
  const [hasOpenedTopology, setHasOpenedTopology] = useState(
    resolvedView === 'topology'
  );

  useEffect(() => {
    if (resolvedView === 'topology') {
      setHasOpenedTopology(true);
    }
  }, [resolvedView]);

  return (
    <section
      ref={sectionRef}
      aria-label="Evidence and Topology"
      data-workspace-section="evidence-topology"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Evidence and Topology view"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900/80 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          <button
            type="button"
            role="tab"
            aria-selected={resolvedView === 'evidence'}
            onClick={() => {
              soundFX.click();
              onChangeView('evidence');
            }}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              resolvedView === 'evidence'
                ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 shadow-xs dark:shadow-none'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Evidence ({evidence.length})</span>
          </button>

          {showTopology && (
            <button
              type="button"
              role="tab"
              aria-selected={resolvedView === 'topology'}
              onClick={() => {
                soundFX.click();
                onChangeView('topology');
              }}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[38px] text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                resolvedView === 'topology'
                  ? 'bg-white dark:bg-sky-500/20 text-sky-700 dark:text-sky-200 shadow-xs dark:shadow-none'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-slate-100'
              }`}
            >
              <Network className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Topology</span>
            </button>
          )}
        </div>
      </div>

      {/* Keep both panels mounted so filters, scroll, search, and marked lines persist across tab switches */}
      <div className={resolvedView === 'evidence' ? 'block' : 'hidden'}>
        <EvidenceExplorer
          evidence={evidence}
          activeArtifactId={activeArtifactId}
          onSelectArtifact={onSelectArtifact}
          bookmarkedIds={bookmarkedIds}
          onToggleBookmark={onToggleBookmark}
          markedLines={markedLines}
          onToggleMarkLine={onToggleMarkLine}
          expanded={true}
          onAskGeminiAboutEvidence={onAskGeminiAboutEvidence}
          focusTarget={focusTarget}
        />
      </div>

      {showTopology && topology && (hasOpenedTopology || resolvedView === 'topology') && (
        <div className={resolvedView === 'topology' ? 'block' : 'hidden'}>
          <Suspense fallback={<LoadingStateCard compact title="Loading network topology..." />}>
            <NetworkTopologyViewer
              topology={topology}
              evidence={evidence}
              onInspectEvidence={onInspectEvidenceFromTopology}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}
