import React from 'react';
import { Lightbulb, Loader2, Sparkles } from 'lucide-react';

export interface FloatingHintConfig {
  hintsRevealed: number;
  hintsTotal: number;
  revealingHint: boolean;
  hintDisabled?: boolean;
  onRevealHint: () => void;
}

export interface FloatingAskGeminiButtonProps {
  open: boolean;
  onClick: () => void;
  controlsId?: string;
  label?: string;
  remainingQuotaText?: string | null;
  hint?: FloatingHintConfig;
}

export const FloatingAskGeminiButton: React.FC<FloatingAskGeminiButtonProps> = ({
  open,
  onClick,
  controlsId = 'ask-gemini-drawer',
  label = 'Ask Gemini',
  remainingQuotaText,
  hint,
}) => {
  if (open) return null;

  const allHintsRevealed = hint ? hint.hintsRevealed >= hint.hintsTotal : false;
  const isHintDisabled = hint
    ? Boolean(hint.hintDisabled) || hint.revealingHint || allHintsRevealed
    : true;

  return (
    <div
      data-floating-workspace-actions="true"
      className="fixed right-4 sm:right-6 bottom-[max(1rem,env(safe-area-inset-bottom))] sm:bottom-6 z-40 flex flex-wrap items-center justify-end gap-2 sm:gap-2.5 max-w-[calc(100vw-2rem)]"
    >
      {hint && (
        <button
          type="button"
          onClick={hint.onRevealHint}
          disabled={isHintDisabled}
          data-hint-floating="true"
          title={
            allHintsRevealed
              ? `All hints revealed (${hint.hintsRevealed}/${hint.hintsTotal})`
              : `Reveal next hint (${hint.hintsRevealed}/${hint.hintsTotal})`
          }
          className="inline-flex items-center justify-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed border border-slate-300 dark:border-slate-700 text-amber-700 dark:text-amber-300 rounded-lg shadow-lg shadow-slate-900/15 dark:shadow-black/50 transition-all hover:scale-[1.02] active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 dark:focus:ring-offset-slate-950 whitespace-nowrap shrink-0 cursor-pointer"
        >
          {hint.revealingHint ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" aria-hidden="true" />
              <span>Unlocking...</span>
            </>
          ) : (
            <>
              <Lightbulb className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Hint</span>{' '}
              <span data-testid="hint-usage-counter" className="font-mono tabular-nums">
                ({hint.hintsRevealed}/{hint.hintsTotal})
              </span>
            </>
          )}
        </button>
      )}

      <button
        type="button"
        onClick={onClick}
        data-ask-gemini-trigger="primary"
        data-ask-gemini-floating="true"
        aria-label="Open Ask Gemini tutor"
        aria-expanded={open}
        aria-controls={controlsId}
        className="inline-flex items-center gap-2 min-h-[44px] rounded-full border border-sky-500/40 dark:border-sky-400/40 bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 font-semibold text-sm px-4 py-2.5 shadow-lg shadow-sky-900/20 dark:shadow-black/50 transition-all hover:scale-[1.02] active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2 dark:focus:ring-offset-slate-950 cursor-pointer"
      >
        <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{label}</span>
        {remainingQuotaText && (
          <span className="text-xs font-medium opacity-85 tabular-nums hidden sm:inline">
            ({remainingQuotaText})
          </span>
        )}
      </button>
    </div>
  );
};
