import { Star } from 'lucide-react';

export interface FavoriteAndHintControlsProps {
  favorite: boolean;
  onToggleFavorite: () => void;
  favoriteDisabled?: boolean;
}

/**
 * Standardized upper-right Favorite control shared across
 * Training Academy and Dynamic Challenge Mode.
 */
export function FavoriteAndHintControls({
  favorite,
  onToggleFavorite,
  favoriteDisabled = false,
}: FavoriteAndHintControlsProps) {
  return (
    <div
      role="group"
      aria-label="Challenge header actions"
      className="flex flex-wrap items-center gap-2 shrink-0"
    >
      <button
        type="button"
        onClick={onToggleFavorite}
        disabled={favoriteDisabled}
        aria-pressed={favorite}
        title={favorite ? 'Remove from favorites' : 'Favorite challenge'}
        className={`inline-flex items-center justify-center gap-1.5 px-3 py-1.5 min-h-[40px] sm:min-h-[38px] text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed ${
          favorite
            ? 'bg-amber-50 dark:bg-amber-500/15 border-amber-300 dark:border-amber-500/50 text-amber-800 dark:text-amber-300'
            : 'bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
        }`}
      >
        <Star
          className={`w-3.5 h-3.5 shrink-0 ${
            favorite ? 'fill-amber-500 text-amber-500 dark:fill-amber-400 dark:text-amber-400' : ''
          }`}
          aria-hidden="true"
        />
        <span>{favorite ? 'Favorited' : 'Favorite'}</span>
      </button>
    </div>
  );
}
