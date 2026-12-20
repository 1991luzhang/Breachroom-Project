export type SaveProgressState =
  | 'idle'
  | 'saving'
  | 'saved'
  | 'saved_local_pending_cloud'
  | 'failed';

export interface PersistenceSaveResult {
  localOk: boolean;
  cloudOk: boolean;
  stale?: boolean;
  error?: string | null;
}

export const SAVE_STATUS_LABELS: Record<SaveProgressState, string> = {
  idle: 'Save Progress',
  saving: 'Saving…',
  saved: 'Saved',
  saved_local_pending_cloud: 'Saved locally — cloud sync pending',
  failed: 'Save failed — retry',
};

export const NOTEBOOK_SYNC_LABELS: Record<SaveProgressState, string> = {
  idle: 'Auto-saved locally',
  saving: 'Saving…',
  saved: 'Saved',
  saved_local_pending_cloud: 'Saved locally — cloud sync pending',
  failed: 'Save failed — retry',
};

/**
 * Resolves the authoritative save status from actual persistence outcomes.
 * Never reports 'saved' unless the applicable persistence target actually succeeded.
 */
export function resolveSaveProgressState(params: {
  requiresCloud: boolean;
  localOk: boolean;
  cloudOk: boolean;
}): SaveProgressState {
  const { requiresCloud, localOk, cloudOk } = params;
  if (!requiresCloud) {
    return localOk ? 'saved' : 'failed';
  }
  if (cloudOk) return 'saved';
  if (localOk) return 'saved_local_pending_cloud';
  return 'failed';
}
