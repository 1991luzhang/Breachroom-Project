import { Bot } from 'lucide-react';

export interface AskGeminiButtonProps {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  className?: string;
}

/**
 * Shared primary "Ask Gemini" trigger used identically across Campaign Mode
 * and Dynamic Challenge Mode on both desktop and mobile viewports.
 */
export function AskGeminiButton({
  active = false,
  disabled = false,
  onClick,
  className = '',
}: AskGeminiButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      data-ask-gemini-trigger="primary"
      className={`inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[44px] lg:min-h-[38px] text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
        active
          ? 'bg-sky-600 dark:bg-sky-500/25 border-sky-700 dark:border-sky-400/75 text-white'
          : 'bg-sky-50 dark:bg-sky-500/15 hover:bg-sky-100 dark:hover:bg-sky-500/25 active:bg-sky-200 dark:active:bg-sky-500/30 border-sky-300 dark:border-sky-500/45 text-sky-800 dark:text-sky-200 hover:text-sky-950 dark:hover:text-white'
      } ${className}`}
    >
      <Bot className="w-4 h-4 shrink-0" aria-hidden="true" />
      <span>Ask Gemini</span>
    </button>
  );
}
