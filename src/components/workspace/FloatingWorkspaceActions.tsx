import React, { useEffect, useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Lightbulb, Loader2, Sparkles, X } from 'lucide-react';
import { soundFX } from '../../utils/sound';
import { useIsEvidenceFullscreen } from '../../utils/evidenceFullscreen';

export interface FloatingHintConfig {
  hintsRevealed: number;
  hintsTotal: number;
  revealedHints: string[];
  revealingHint?: boolean;
  revealCooldownActive?: boolean;
  revealDisabled?: boolean;
  hintError?: string | null;
  hintPenaltyNotice: string;
  currentDeductionNotice?: string | null;
  onRevealHint: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export interface FloatingAskGeminiConfig {
  open: boolean;
  onClick: () => void;
  controlsId?: string;
  label?: string;
  remainingQuotaText?: string | null;
}

export interface FloatingWorkspaceActionsProps {
  hint?: FloatingHintConfig;
  askGemini?: FloatingAskGeminiConfig;
  usePortal?: boolean;
}

export const FloatingWorkspaceActions: React.FC<FloatingWorkspaceActionsProps> = ({
  hint,
  askGemini,
  usePortal = true,
}) => {
  const [internalHintOpen, setInternalHintOpen] = useState(false);
  const isEvidenceFullscreen = useIsEvidenceFullscreen();
  const hintPanelId = useId();
  const isControlledHint = hint?.open !== undefined;
  const isHintOpen = hint ? (isControlledHint ? Boolean(hint.open) : internalHintOpen) : false;

  const setHintOpen = (next: boolean) => {
    if (!isControlledHint) {
      setInternalHintOpen(next);
    }
    hint?.onOpenChange?.(next);
  };

  useEffect(() => {
    if (!isHintOpen || isEvidenceFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setHintOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isHintOpen, isEvidenceFullscreen]);

  if ((!hint && !askGemini) || isEvidenceFullscreen) {
    return null;
  }

  const remainingHints = hint ? Math.max(0, hint.hintsTotal - hint.hintsRevealed) : 0;
  const allHintsRevealed = hint ? hint.hintsRevealed >= hint.hintsTotal : false;
  const isAskGeminiOpen = Boolean(askGemini?.open);

  const dockPositionClass = isAskGeminiOpen
    ? 'fixed right-4 sm:right-6 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+5.25rem)] lg:bottom-[max(6rem,calc(env(safe-area-inset-bottom)+4.5rem))] lg:right-[464px] xl:right-[504px] max-lg:z-[52] lg:z-[45]'
    : 'fixed right-4 sm:right-6 bottom-[calc(max(1rem,env(safe-area-inset-bottom))+4.5rem)] sm:bottom-[max(6rem,calc(env(safe-area-inset-bottom)+4.5rem))] z-40';

  const content = (
    <div
      data-floating-workspace-actions="true"
      data-ask-gemini-open={isAskGeminiOpen ? 'true' : 'false'}
      className={`${dockPositionClass} flex flex-col items-end gap-2.5 max-w-[calc(100vw-2rem)] pointer-events-none`}
    >
      {hint && isHintOpen && (
        <section
          id={hintPanelId}
          role="dialog"
          aria-modal="false"
          aria-label="Investigation Hints"
          data-hint-panel="true"
          className={`pointer-events-auto w-[min(24rem,calc(100vw-2rem))] ${
            isAskGeminiOpen
              ? 'max-h-[min(50vh,340px)] lg:max-h-[min(calc(100vh-14rem),460px)]'
              : 'max-h-[min(calc(100vh-14rem),460px)]'
          } flex flex-col rounded-2xl border border-slate-200 dark:border-slate-700/90 bg-white dark:bg-slate-900 shadow-2xl shadow-slate-900/20 dark:shadow-black/70 overflow-hidden`}
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <Lightbulb className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Hints{' '}
                <span className="font-mono tabular-nums text-amber-700 dark:text-amber-300">
                  ({hint.hintsRevealed}/{hint.hintsTotal})
                </span>
              </h2>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
                {allHintsRevealed ? '0 remaining' : `${remainingHints} remaining`}
              </span>
              <button
                type="button"
                onClick={() => {
                  soundFX.click();
                  setHintOpen(false);
                }}
                aria-label="Close hints panel"
                title="Close hints panel"
                className="p-1.5 min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:text-slate-950 dark:hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
            {hint.revealedHints.length > 0 ? (
              <ol className="space-y-2">
                {hint.revealedHints.map((text, idx) => (
                  <li
                    key={`revealed-hint-item-${idx}`}
                    className="rounded-lg border border-amber-200/80 dark:border-amber-800/40 bg-amber-50/70 dark:bg-amber-950/25 px-3 py-2.5 text-xs sm:text-sm text-slate-800 dark:text-slate-200 leading-relaxed"
                  >
                    <span className="font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 mr-2">
                      Hint {idx + 1}:
                    </span>
                    <span>{text}</span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                No hints revealed yet. Opening this panel does not consume a hint.
              </p>
            )}

            {hint.hintError && (
              <div
                role="alert"
                className="flex items-start gap-2 px-3 py-2 rounded-lg border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/35 text-xs text-rose-800 dark:text-rose-200"
              >
                <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{hint.hintError}</span>
              </div>
            )}

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 px-3 py-2 text-xs text-slate-600 dark:text-slate-300 space-y-0.5">
              <p>{hint.hintPenaltyNotice}</p>
              {hint.currentDeductionNotice && (
                <p className="font-mono text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
                  {hint.currentDeductionNotice}
                </p>
              )}
            </div>
          </div>

          <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/80 shrink-0">
            {allHintsRevealed ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 text-center">
                All {hint.hintsTotal} hints revealed — available here anytime for review.
              </p>
            ) : hint.revealDisabled ? (
              <p className="text-xs text-slate-600 dark:text-slate-400 text-center">
                Challenge finalized — no additional hints can be revealed.
              </p>
            ) : (
              <button
                type="button"
                onClick={hint.onRevealHint}
                disabled={Boolean(hint.revealingHint || hint.revealCooldownActive)}
                data-hint-reveal-next="true"
                className="w-full inline-flex items-center justify-center gap-2 min-h-[40px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 text-xs sm:text-sm font-semibold transition-colors cursor-pointer"
              >
                {hint.revealingHint ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
                    <span>Revealing Hint...</span>
                  </>
                ) : (
                  <>
                    <Lightbulb className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>Reveal Next Hint</span>
                  </>
                )}
              </button>
            )}
          </div>
        </section>
      )}

      <div className="pointer-events-auto flex flex-wrap items-center justify-end gap-2.5">
        {hint && (
          <button
            type="button"
            onClick={() => {
              soundFX.click();
              setHintOpen(!isHintOpen);
            }}
            data-hint-floating="true"
            aria-expanded={isHintOpen}
            aria-controls={isHintOpen ? hintPanelId : undefined}
            title={`Toggle hints panel (${hint.hintsRevealed}/${hint.hintsTotal})`}
            className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-full border px-4 py-2.5 text-sm font-semibold shadow-lg transition-colors focus:outline-none focus:ring-2 focus:ring-amber-500 focus:ring-offset-2 dark:focus:ring-offset-slate-950 whitespace-nowrap shrink-0 cursor-pointer ${
              isHintOpen
                ? 'border-amber-500 dark:border-amber-400 bg-amber-50 dark:bg-slate-800 text-amber-800 dark:text-amber-200 ring-2 ring-amber-400/50 dark:ring-amber-400/40 shadow-amber-900/15 dark:shadow-black/50'
                : 'border-amber-400/70 dark:border-amber-500/40 bg-white dark:bg-slate-900 hover:bg-amber-50 dark:hover:bg-slate-800 text-amber-700 dark:text-amber-300 shadow-slate-900/15 dark:shadow-black/50'
            }`}
          >
            <Lightbulb className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Hint{' '}
              <span data-testid="hint-usage-counter" className="font-mono tabular-nums">
                ({hint.hintsRevealed}/{hint.hintsTotal})
              </span>
            </span>
          </button>
        )}

        {askGemini && (
          <button
            type="button"
            onClick={askGemini.onClick}
            data-ask-gemini-trigger="primary"
            data-ask-gemini-floating="true"
            aria-label={askGemini.open ? 'Close AI Assistant drawer' : 'Open AI Assistant drawer'}
            aria-expanded={askGemini.open}
            aria-controls={askGemini.controlsId ?? 'ai-assistant-drawer'}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] rounded-full border border-sky-500/40 dark:border-sky-400/40 bg-sky-600 hover:bg-sky-500 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-slate-950 font-semibold text-sm px-4 py-2.5 shadow-lg shadow-sky-900/20 dark:shadow-black/50 transition-colors focus:outline-none focus:ring-2 focus:ring-sky-500 focus:ring-offset-2 dark:focus:ring-offset-slate-950 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{askGemini.label ?? 'AI Assistant'}</span>
            {askGemini.remainingQuotaText && (
              <span className="text-xs font-medium opacity-85 tabular-nums hidden sm:inline">
                ({askGemini.remainingQuotaText})
              </span>
            )}
          </button>
        )}
      </div>
    </div>
  );

  if (usePortal && typeof document !== 'undefined' && document.body) {
    return createPortal(content, document.body);
  }

  return content;
};
