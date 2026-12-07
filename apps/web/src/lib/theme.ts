import { useSyncExternalStore } from 'react';

// Light/dark follows the OS until the user picks one in Settings; the pick is kept in localStorage.

export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';

const KEY = 'quarry.theme';
const PREFERENCES: readonly ThemePreference[] = ['system', 'light', 'dark'];

export function readPreference(): ThemePreference {
  const stored = window.localStorage.getItem(KEY);
  return PREFERENCES.find((p) => p === stored) ?? 'system';
}

const systemQuery = (): MediaQueryList => window.matchMedia('(prefers-color-scheme: dark)');

export function resolveTheme(pref: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (pref === 'system') return systemDark ? 'dark' : 'light';
  return pref;
}

const listeners = new Set<() => void>();

export function applyTheme(): void {
  document.documentElement.dataset.theme = resolveTheme(readPreference(), systemQuery().matches);
  listeners.forEach((l) => l());
}

export function setThemePreference(pref: ThemePreference): void {
  window.localStorage.setItem(KEY, pref);
  applyTheme();
}

/** Call once before first render: applies the theme and follows OS changes while the preference is `system`. */
export function initTheme(): void {
  applyTheme();
  systemQuery().addEventListener('change', applyTheme);
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribe, readPreference);
}
