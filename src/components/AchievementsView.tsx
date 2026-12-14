import { useState } from 'react';
import {
  Activity,
  Award,
  CheckCircle2,
  Cloud,
  Cpu,
  Eye,
  KeyRound,
  Layers,
  Lock,
  Radar,
  Shield,
  Terminal,
  Zap,
} from 'lucide-react';
import { ACHIEVEMENTS } from '../data/levels';
import type { AchievementDefinition } from '../types/game';
import { soundFX } from '../utils/sound';

function renderAchievementIcon(iconName: AchievementDefinition['iconName'], unlocked: boolean) {
  const cls = `w-5 h-5 ${unlocked ? 'text-sky-600 dark:text-sky-400' : 'text-slate-400 dark:text-slate-500'}`;
  switch (iconName) {
    case 'shield':
      return <Shield className={cls} />;
    case 'key':
      return <KeyRound className={cls} />;
    case 'activity':
      return <Activity className={cls} />;
    case 'layers':
      return <Layers className={cls} />;
    case 'lock':
      return <Lock className={cls} />;
    case 'cpu':
      return <Cpu className={cls} />;
    case 'cloud':
      return <Cloud className={cls} />;
    case 'terminal':
      return <Terminal className={cls} />;
    case 'eye':
      return <Eye className={cls} />;
    case 'zap':
      return <Zap className={cls} />;
    case 'radar':
      return <Radar className={cls} />;
    case 'award':
    default:
      return <Award className={cls} />;
  }
}

interface Props {
  unlockedIds: string[];
}

export function AchievementsView({ unlockedIds }: Props) {
  const [filter, setFilter] = useState<'All' | 'Mastery' | 'Stealth' | 'Speed' | 'Intel'>('All');

  const visible = ACHIEVEMENTS.filter((a) => filter === 'All' || a.category === filter);
  const percent = Math.round((unlockedIds.length / ACHIEVEMENTS.length) * 100);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-5 border-b border-slate-200 dark:border-slate-800">
        <div className="space-y-1.5">
          <h1 className="text-3xl font-bold text-slate-900 dark:text-slate-100">Security Achievements</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Track mastery milestones, zero-hint stealth runs, rapid incident response times, and threat intel reviews.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg shrink-0">
          {(['All', 'Mastery', 'Stealth', 'Speed', 'Intel'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => {
                soundFX.click();
                setFilter(cat);
              }}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                filter === cat
                  ? 'bg-sky-500 text-slate-950 font-semibold'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900/90 border border-slate-200 dark:border-slate-800 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs dark:shadow-none">
        <div>
          <p className="text-xs text-slate-500 dark:text-slate-400">Completion Progress</p>
          <p className="text-2xl font-bold font-mono text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
            {unlockedIds.length} / {ACHIEVEMENTS.length} Unlocked ({percent}%)
          </p>
        </div>
        <div className="w-full sm:w-72 h-2.5 bg-slate-200 dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-full overflow-hidden">
          <div
            className="h-full bg-sky-500 transition-all duration-300"
            style={{ width: `${percent}%` }}
          />
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {visible.map((ach) => {
          const unlocked = unlockedIds.includes(ach.id);
          return (
            <div
              key={ach.id}
              className={`p-5 rounded-xl border transition-colors flex flex-col justify-between gap-4 shadow-xs dark:shadow-none ${
                unlocked
                  ? 'bg-white dark:bg-slate-900 border-sky-300 dark:border-sky-700/60'
                  : 'bg-slate-50 dark:bg-slate-900/50 border-slate-200 dark:border-slate-800/90 opacity-85'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="w-10 h-10 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-center shrink-0">
                  {renderAchievementIcon(ach.iconName, unlocked)}
                </div>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">{ach.category}</span>
              </div>

              <div className="space-y-1">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">{ach.title}</h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{ach.description}</p>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800/80 flex items-center gap-1.5 text-xs font-medium">
                {unlocked ? (
                  <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Unlocked
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-slate-500">
                    <Lock className="w-3.5 h-3.5" /> Locked
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
