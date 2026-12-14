import { ref, watch } from 'vue';

export type ThemeName = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'rp-theme';

export function readStoredTheme(): ThemeName | null {
  if (typeof window === 'undefined') return null;
  try {
    const value = window.localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : null;
  } catch {
    return null;
  }
}

export function systemTheme(): ThemeName {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function resolveInitialTheme(): ThemeName {
  return readStoredTheme() ?? systemTheme();
}

export function applyTheme(theme: ThemeName): void {
  if (typeof document === 'undefined') return;
  document.documentElement.setAttribute('data-theme', theme);
  document.documentElement.style.colorScheme = theme;
}

export function persistTheme(theme: ThemeName): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Storage can be unavailable (private mode); the theme still applies for this session.
  }
}

/**
 * Shared theme state used by the top bar toggle and the boot script.
 * An explicit user choice is persisted; without one the OS preference is followed.
 */
export function useTheme() {
  const theme = ref<ThemeName>(resolveInitialTheme());

  function setTheme(next: ThemeName): void {
    theme.value = next;
    applyTheme(next);
    persistTheme(next);
  }

  function toggle(): ThemeName {
    const next: ThemeName = theme.value === 'dark' ? 'light' : 'dark';
    setTheme(next);
    return next;
  }

  watch(
    theme,
    (value) => {
      applyTheme(value);
    },
    { immediate: true },
  );

  return { theme, setTheme, toggle };
}
