import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import {
  applyThemeToDocument,
  getUiSettingsSnapshot,
  setGlobalMuted,
  setGlobalTheme,
  subscribeUiSettings,
  syncUiSettingsFromStorage,
  toggleGlobalMuted,
  toggleGlobalTheme,
  type ThemeMode,
  type UiSettings,
} from '../utils/uiSettings';
import { soundFX } from '../utils/sound';

export interface UiSettingsContextValue {
  theme: ThemeMode;
  isDark: boolean;
  isLight: boolean;
  muted: boolean;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setMuted: (muted: boolean) => void;
  toggleMuted: () => void;
}

const UiSettingsContext = createContext<UiSettingsContextValue | null>(null);

export function UiSettingsProvider({ children }: { children: ReactNode }) {
  const settings: UiSettings = useSyncExternalStore(
    subscribeUiSettings,
    getUiSettingsSnapshot,
    getUiSettingsSnapshot
  );

  // Ensure initial mount reconciles with localStorage, document class, and audio engine
  useEffect(() => {
    const synced = syncUiSettingsFromStorage();
    applyThemeToDocument(synced.theme);
    soundFX.setMuted(synced.muted);
  }, []);

  useEffect(() => {
    applyThemeToDocument(settings.theme);
  }, [settings.theme]);

  useEffect(() => {
    soundFX.setMuted(settings.muted);
  }, [settings.muted]);

  const setTheme = useCallback((theme: ThemeMode) => {
    setGlobalTheme(theme);
  }, []);

  const toggleTheme = useCallback(() => {
    toggleGlobalTheme();
  }, []);

  const setMuted = useCallback((muted: boolean) => {
    setGlobalMuted(muted);
  }, []);

  const toggleMuted = useCallback(() => {
    toggleGlobalMuted();
  }, []);

  const value = useMemo<UiSettingsContextValue>(
    () => ({
      theme: settings.theme,
      isDark: settings.theme === 'dark',
      isLight: settings.theme === 'light',
      muted: settings.muted,
      setTheme,
      toggleTheme,
      setMuted,
      toggleMuted,
    }),
    [settings.theme, settings.muted, setTheme, toggleTheme, setMuted, toggleMuted]
  );

  return <UiSettingsContext.Provider value={value}>{children}</UiSettingsContext.Provider>;
}

export function useUiSettings(): UiSettingsContextValue {
  const ctx = useContext(UiSettingsContext);
  if (!ctx) {
    // Graceful fallback when a component is rendered standalone in unit tests without provider
    const snapshot = getUiSettingsSnapshot();
    return {
      theme: snapshot.theme,
      isDark: snapshot.theme === 'dark',
      isLight: snapshot.theme === 'light',
      muted: snapshot.muted,
      setTheme: setGlobalTheme,
      toggleTheme: toggleGlobalTheme,
      setMuted: setGlobalMuted,
      toggleMuted: toggleGlobalMuted,
    };
  }
  return ctx;
}
