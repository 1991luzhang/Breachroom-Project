export type ThemeMode = 'dark' | 'light';

export interface UiSettings {
  theme: ThemeMode;
  muted: boolean;
}

export const UI_SETTINGS_STORAGE_KEY = 'breachroom_ui_settings_v1';
const LEGACY_STATE_KEY = 'breachroom_save_v3';

export const DEFAULT_UI_SETTINGS: UiSettings = {
  theme: 'dark',
  muted: false,
};

type SettingsListener = () => void;

const listeners = new Set<SettingsListener>();

function normalizeTheme(value: unknown): ThemeMode {
  return value === 'light' ? 'light' : 'dark';
}

export function loadUiSettings(): UiSettings {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_UI_SETTINGS };
  }

  try {
    const raw = window.localStorage.getItem(UI_SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UiSettings> | null;
      if (parsed && typeof parsed === 'object') {
        return {
          theme: normalizeTheme(parsed.theme),
          muted: Boolean(parsed.muted),
        };
      }
    }

    // One-time migration from legacy game state mute preference if present
    const legacyRaw = window.localStorage.getItem(LEGACY_STATE_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as { muted?: unknown } | null;
      if (legacy && typeof legacy === 'object' && typeof legacy.muted === 'boolean') {
        return {
          theme: DEFAULT_UI_SETTINGS.theme,
          muted: legacy.muted,
        };
      }
    }
  } catch {
    // Ignore storage read/parse errors and fall back to defaults
  }

  return { ...DEFAULT_UI_SETTINGS };
}

function persistUiSettings(settings: UiSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(UI_SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota/private-mode storage write failures
  }
}

export function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (theme === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
  } else {
    root.classList.remove('dark');
    root.classList.add('light');
  }
  root.setAttribute('data-theme', theme);
  root.style.colorScheme = theme;
}

let currentSettings: UiSettings = loadUiSettings();

if (typeof document !== 'undefined') {
  applyThemeToDocument(currentSettings.theme);
}

function emitChange(): void {
  listeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // Never allow one subscriber failure to break settings updates
    }
  });
}

export function getUiSettingsSnapshot(): UiSettings {
  return currentSettings;
}

export function setUiSettings(
  updater: Partial<UiSettings> | ((prev: UiSettings) => UiSettings)
): UiSettings {
  const nextRaw =
    typeof updater === 'function' ? updater(currentSettings) : { ...currentSettings, ...updater };
  const next: UiSettings = {
    theme: normalizeTheme(nextRaw.theme),
    muted: Boolean(nextRaw.muted),
  };

  if (next.theme === currentSettings.theme && next.muted === currentSettings.muted) {
    return currentSettings;
  }

  currentSettings = next;
  applyThemeToDocument(next.theme);
  persistUiSettings(next);
  emitChange();
  return currentSettings;
}

export function setGlobalTheme(theme: ThemeMode): UiSettings {
  return setUiSettings({ theme });
}

export function toggleGlobalTheme(): UiSettings {
  return setUiSettings((prev) => ({
    ...prev,
    theme: prev.theme === 'dark' ? 'light' : 'dark',
  }));
}

export function setGlobalMuted(muted: boolean): UiSettings {
  return setUiSettings({ muted });
}

export function toggleGlobalMuted(): UiSettings {
  return setUiSettings((prev) => ({
    ...prev,
    muted: !prev.muted,
  }));
}

export function subscribeUiSettings(listener: SettingsListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function onGlobalMutedChange(callback: (muted: boolean) => void): () => void {
  let lastMuted = currentSettings.muted;
  return subscribeUiSettings(() => {
    if (currentSettings.muted !== lastMuted) {
      lastMuted = currentSettings.muted;
      callback(lastMuted);
    }
  });
}

/**
 * Re-synchronizes in-memory settings from localStorage (useful on storage events and tests).
 */
export function syncUiSettingsFromStorage(): UiSettings {
  const loaded = loadUiSettings();
  const changed =
    loaded.theme !== currentSettings.theme || loaded.muted !== currentSettings.muted;
  currentSettings = loaded;
  applyThemeToDocument(loaded.theme);
  if (changed) {
    emitChange();
  }
  return currentSettings;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === UI_SETTINGS_STORAGE_KEY) {
      syncUiSettingsFromStorage();
    }
  });
}
