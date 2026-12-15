import { Loader2, Lock, LogIn, RefreshCw, Shuffle } from 'lucide-react';
import {
  ALL_DYNAMIC_DOMAINS,
  DIFFICULTY_METADATA,
  DYNAMIC_DOMAIN_CATEGORIES,
  pickRandomDynamicDomain,
  type DynamicDomainCategory,
} from '../../data/dynamicDomains';
import type { AccountEntitlement, Difficulty } from '../../types/game';
import { soundFX } from '../../utils/sound';
import { StatusBanner } from '../workspace';
import { DIFFICULTIES } from './dynamicWorkspaceHelpers';

export interface DynamicChallengeSetupProps {
  authenticated: boolean;
  difficulty: Difficulty;
  selectedDomain: string;
  selectedCategoryId: string;
  visibleDomainCategories: readonly DynamicDomainCategory[];
  entitlement: AccountEntitlement | null;
  isDifficultyAllowed: boolean;
  showQuotaWarning: boolean;
  monthlyQuotaDepleted: boolean;
  dailyQuotaDepleted: boolean;
  monthlyRemaining: number | null;
  dailyRemaining: number | null;
  isUnlimitedQuota: boolean;
  generating: boolean;
  onSelectDifficulty: (difficulty: Difficulty) => void;
  onSelectCategory: (categoryId: string) => void;
  onSelectDomain: (domain: string) => void;
  onGenerate: () => void;
  onRequestSignIn: () => void;
}

function formatQuotaResetTime(iso?: string, mode: 'daily' | 'monthly' = 'daily'): string | null {
  if (!iso) return null;
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    if (mode === 'monthly') {
      return dt.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      }) + ' at 00:00 UTC';
    }
    return dt.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  } catch {
    return iso;
  }
}

export function DynamicChallengeSetup({
  authenticated,
  difficulty,
  selectedDomain,
  selectedCategoryId,
  visibleDomainCategories,
  entitlement,
  isDifficultyAllowed,
  showQuotaWarning,
  monthlyQuotaDepleted,
  dailyQuotaDepleted,
  monthlyRemaining,
  dailyRemaining,
  isUnlimitedQuota,
  generating,
  onSelectDifficulty,
  onSelectCategory,
  onSelectDomain,
  onGenerate,
  onRequestSignIn,
}: DynamicChallengeSetupProps) {
  const generationQuotaExhausted = !isUnlimitedQuota && (dailyQuotaDepleted || monthlyQuotaDepleted);
  const dailyResetLabel = formatQuotaResetTime(entitlement?.dailyResetAt, 'daily');
  const monthlyResetLabel = formatQuotaResetTime(entitlement?.monthlyResetAt, 'monthly');

  return (
    <div className="max-w-3xl space-y-5">
      {showQuotaWarning && (
        <StatusBanner
          tone="warning"
          role="alert"
          icon={null}
          actions={
            !authenticated ? (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] text-xs font-semibold bg-sky-500 hover:bg-sky-400 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In Free
              </button>
            ) : undefined
          }
        >
          {!isDifficultyAllowed
            ? `${difficulty} difficulty requires a signed-in account. Switch to Easy/Medium or sign in free.`
            : monthlyQuotaDepleted
              ? `Monthly generation quota reached (${entitlement?.monthlyUsed ?? 0}/${entitlement?.monthlyLimit ?? 0} used this month).${monthlyResetLabel ? ` Resets ${monthlyResetLabel}.` : ' Resets on the 1st of next month (UTC).'} Campaign Mode, Training Academy, and your saved challenges remain playable.`
              : dailyQuotaDepleted
                ? `Daily generation quota reached (${entitlement?.dailyUsed ?? 0}/${entitlement?.dailyLimit ?? 0} used today).${dailyResetLabel ? ` Resets ${dailyResetLabel}.` : ' Resets at 00:00 UTC.'} Campaign Mode, Training Academy, and your saved challenges remain playable.`
                : `Monthly generation limit approaching (${monthlyRemaining ?? 0} of ${entitlement?.monthlyLimit ?? 0} remaining this month).`}
        </StatusBanner>
      )}

      <section
        aria-label="Challenge configuration"
        className="bg-white dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800/90 rounded-xl p-5 sm:p-6 space-y-5"
      >
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Difficulty
            </span>
            <span className="text-xs text-slate-600 dark:text-slate-400">
              {DIFFICULTY_METADATA[difficulty].artifactsRange} ·{' '}
              {DIFFICULTY_METADATA[difficulty].summary}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            {DIFFICULTIES.map((level) => {
              const locked =
                entitlement && !entitlement.allowedDifficulties.includes(level);
              return (
                <button
                  key={level}
                  type="button"
                  disabled={generating}
                  onClick={() => {
                    soundFX.click();
                    onSelectDifficulty(level);
                  }}
                  className={`inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[42px] sm:min-h-[38px] text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    difficulty === level
                      ? 'bg-sky-500 text-slate-950 font-semibold'
                      : locked
                        ? 'text-slate-400 dark:text-slate-500 hover:text-slate-700 dark:hover:text-slate-300'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {locked && <Lock className="w-3 h-3" />}
                  {level}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-3 pt-4 border-t border-slate-200 dark:border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="dynamic-domain-select"
              className="text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              Security Domain
            </label>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {ALL_DYNAMIC_DOMAINS.length} specializations
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={generating}
              onClick={() => onSelectCategory('all')}
              className={`px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                selectedCategoryId === 'all'
                  ? 'bg-sky-500/15 border-sky-500/60 text-sky-700 dark:text-sky-300'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              All Categories
            </button>
            {DYNAMIC_DOMAIN_CATEGORIES.map((category) => (
              <button
                key={category.id}
                type="button"
                disabled={generating}
                onClick={() => onSelectCategory(category.id)}
                className={`px-2.5 py-1.5 min-h-[36px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  selectedCategoryId === category.id
                    ? 'bg-sky-500/15 border-sky-500/60 text-sky-700 dark:text-sky-300'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {category.shortLabel}
              </button>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="flex-1 min-w-0">
              <select
                id="dynamic-domain-select"
                aria-label="Cybersecurity Domain"
                value={selectedDomain}
                disabled={generating}
                onChange={(e) => onSelectDomain(e.target.value)}
                className="w-full px-3 py-2.5 min-h-[44px] bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-800 rounded-lg text-xs sm:text-sm text-slate-900 dark:text-slate-100 focus:border-sky-500"
              >
                <option value="Any Domain">
                  {selectedCategoryId === 'all'
                    ? 'Any Domain — Auto-select across All Categories'
                    : `Any Domain — Auto-select in ${
                        DYNAMIC_DOMAIN_CATEGORIES.find((c) => c.id === selectedCategoryId)
                          ?.shortLabel ?? 'Category'
                      }`}
                </option>
                {visibleDomainCategories.map((category) => (
                  <optgroup key={category.id} label={category.label}>
                    {category.domains.map((dom) => (
                      <option key={dom} value={dom}>
                        {dom}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={generating}
              onClick={() => {
                soundFX.click();
                const picked = pickRandomDynamicDomain(
                  selectedCategoryId === 'all' ? undefined : selectedCategoryId
                );
                onSelectDomain(picked);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] text-xs font-medium bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Shuffle className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              Random Domain
            </button>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800/80 flex flex-col sm:items-end gap-2">
          <div className="w-full sm:w-auto flex flex-col sm:flex-row sm:items-center sm:justify-end gap-2.5">
            {!authenticated && !isDifficultyAllowed && (
              <button
                type="button"
                onClick={onRequestSignIn}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] text-xs font-semibold bg-sky-50 dark:bg-slate-800 hover:bg-sky-100 dark:hover:bg-slate-700 border border-sky-300 dark:border-sky-500/40 text-sky-700 dark:text-sky-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <LogIn className="w-3.5 h-3.5" />
                Sign In for {difficulty}
              </button>
            )}
            <button
              type="button"
              onClick={onGenerate}
              disabled={generating || !isDifficultyAllowed || generationQuotaExhausted}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-6 py-2.5 min-h-[44px] text-sm font-semibold bg-sky-500 hover:bg-sky-400 disabled:opacity-60 text-slate-950 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              {generating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Generating Challenge...
                </>
              ) : (
                <>
                  <RefreshCw className="w-4 h-4" />
                  Generate New Challenge
                </>
              )}
            </button>
          </div>

          {entitlement && (
            <div className="space-y-0.5 text-center sm:text-right">
              <p
                data-testid="dynamic-daily-quota-indicator"
                className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400"
              >
                {isUnlimitedQuota ? (
                  <>
                    {entitlement.tier.toUpperCase()} Quota:{' '}
                    <span className="text-emerald-700 dark:text-emerald-300 font-semibold">
                      Unlimited
                    </span>
                  </>
                ) : (
                  <>
                    {entitlement.tier.toUpperCase()} Quota:{' '}
                    {dailyRemaining ?? 0} / {entitlement.dailyLimit ?? 0} available today
                    {entitlement.monthlyLimit !== null && (
                      <>
                        {' '}
                        · {monthlyRemaining ?? 0} / {entitlement.monthlyLimit} this month
                      </>
                    )}
                  </>
                )}
              </p>
              {generationQuotaExhausted && (
                <p
                  data-testid="dynamic-quota-reset-indicator"
                  className="text-[11px] text-amber-700 dark:text-amber-300"
                >
                  {monthlyQuotaDepleted
                    ? `Monthly limit reached — next reset ${monthlyResetLabel ?? '1st of next month (00:00 UTC)'}.`
                    : `Daily limit reached — next reset ${dailyResetLabel ?? '00:00 UTC'}.`}
                </p>
              )}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
