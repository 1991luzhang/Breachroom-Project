import { useState } from 'react';
import { ArrowRight, CheckCircle2, Radar, ShieldAlert } from 'lucide-react';
import { ROOMS } from '../data/levels';
import { soundFX } from '../utils/sound';

interface Props {
  readIntelIds: string[];
  onMarkIntelRead: (intelId: string) => void;
  onLaunchRoom: (roomId: number) => void;
}

export function ThreatFeedView({ readIntelIds, onMarkIntelRead, onLaunchRoom }: Props) {
  const [severityFilter, setSeverityFilter] = useState<'All' | 'Critical' | 'High'>('All');

  const filtered = ROOMS.filter(
    (room) => severityFilter === 'All' || room.threatIntel.severity === severityFilter
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5 max-w-2xl">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-100">Active Threat Intelligence Feed</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Every escape room is modeled on verified attacker behavior, MITRE ATT&amp;CK techniques, and current threat advisories. Review an advisory to log analyst progress or launch its linked simulation.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0">
          {(['All', 'Critical', 'High'] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => {
                soundFX.click();
                setSeverityFilter(tab);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                severityFilter === tab
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {filtered.map((room) => {
          const { threatIntel } = room;
          const isRead = readIntelIds.includes(threatIntel.id);

          return (
            <article
              key={threatIntel.id}
              onMouseEnter={() => {
                if (!isRead) onMarkIntelRead(threatIntel.id);
              }}
              className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col justify-between shadow-xs dark:shadow-none"
            >
              {room.image && (
                <div className="relative h-44 bg-slate-900 dark:bg-slate-950 overflow-hidden border-b border-slate-200 dark:border-slate-800">
                  <img
                    src={room.image}
                    alt={threatIntel.title}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/30 to-transparent" />
                  <div className="absolute bottom-3 left-4 right-4 flex items-center justify-between text-xs text-slate-200">
                    <span className="font-mono">{threatIntel.mitreId} · {threatIntel.mitreTactic}</span>
                    <span className="font-semibold text-amber-300">{threatIntel.severity} Severity</span>
                  </div>
                </div>
              )}

              <div className="p-5 space-y-4 flex-1 flex flex-col justify-between">
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span>
                      Room {String(room.id).padStart(2, '0')} · {threatIntel.actorPattern}
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      {isRead ? (
                        <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3.5 h-3.5" /> Reviewed
                        </span>
                      ) : (
                        <span className="text-slate-600 dark:text-slate-400 inline-flex items-center gap-1">
                          <Radar className="w-3.5 h-3.5" /> {threatIntel.mitreId}
                        </span>
                      )}
                    </span>
                  </div>

                  <div>
                    <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">{threatIntel.title}</h2>
                    <p className="text-xs font-mono text-sky-700 dark:text-sky-400 mt-0.5">{threatIntel.cveOrCampaign}</p>
                  </div>

                  <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">{threatIntel.summary}</p>

                  <div className="bg-slate-50 dark:bg-slate-950/70 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-300">
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                      Observed Attacker Indicators
                    </div>
                    <ul className="text-xs text-slate-600 dark:text-slate-400 space-y-1 list-disc list-inside">
                      {threatIntel.indicators.map((ind) => (
                        <li key={ind}>{ind}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      soundFX.click();
                      onMarkIntelRead(threatIntel.id);
                    }}
                    className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
                  >
                    {isRead ? 'Brief Logged' : 'Mark Brief Reviewed'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onMarkIntelRead(threatIntel.id);
                      onLaunchRoom(room.id);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    Practice Room {String(room.id).padStart(2, '0')}
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
