import { useSyncExternalStore } from 'react';

let activeFullscreenCount = 0;
const listeners = new Set<() => void>();

function syncDocumentAttribute() {
  if (typeof document === 'undefined') return;
  if (activeFullscreenCount > 0) {
    document.documentElement.dataset.evidenceFullscreen = 'true';
  } else {
    delete document.documentElement.dataset.evidenceFullscreen;
  }
}

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

/**
 * Registers an active fullscreen Evidence Explorer instance so global floating
 * workspace controls (Hint, AI Assistant) and CSS layers yield cleanly.
 * Returns an idempotent release function.
 */
export function acquireEvidenceFullscreen(): () => void {
  let released = false;
  activeFullscreenCount += 1;
  syncDocumentAttribute();
  notifyListeners();

  return () => {
    if (released) return;
    released = true;
    activeFullscreenCount = Math.max(0, activeFullscreenCount - 1);
    syncDocumentAttribute();
    notifyListeners();
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): boolean {
  return activeFullscreenCount > 0;
}

export function useIsEvidenceFullscreen(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
