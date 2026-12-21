import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  THEME_STORAGE_KEY,
  applyTheme,
  readStoredTheme,
  resolveInitialTheme,
  systemTheme,
  useTheme,
} from '../src/composables/theme.js';

const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokensCss = readFileSync(resolve(webRoot, 'src/styles/tokens.css'), 'utf8');
const themeCss = readFileSync(resolve(webRoot, 'src/styles/theme.css'), 'utf8');
const layoutCss = readFileSync(resolve(webRoot, 'src/styles/layout.css'), 'utf8');
const indexHtml = readFileSync(resolve(webRoot, 'index.html'), 'utf8');

function blockOf(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start === -1) throw new Error(`Selector ${selector} not found`);
  const open = css.indexOf('{', start);
  let depth = 1;
  for (let index = open + 1; index < css.length; index += 1) {
    if (css[index] === '{') depth += 1;
    if (css[index] === '}') depth -= 1;
    if (depth === 0) return css.slice(open + 1, index);
  }
  throw new Error(`Unclosed block for ${selector}`);
}

function tokenOf(block: string, name: string): string {
  const match = new RegExp(`--${name}\\s*:\\s*(#[0-9a-fA-F]{3,8})`).exec(block);
  if (!match?.[1]) throw new Error(`Token --${name} not found`);
  return match[1];
}

function channel(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const value = hex.replace('#', '');
  const full =
    value.length === 3
      ? value
          .split('')
          .map((part) => part + part)
          .join('')
      : value;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

const light = blockOf(themeCss, "[data-theme='light']");
const dark = blockOf(themeCss, "[data-theme='dark']");

describe('theme tokens', () => {
  it('defines the shared design token scales used by every page', () => {
    for (const token of [
      'rp-font-sans',
      'rp-space-1',
      'rp-radius-sm',
      'rp-shadow-raised',
      'rp-topbar-height',
      'rp-sidebar-width',
      'rp-z-topbar',
    ]) {
      expect(tokensCss).toContain(`--${token}:`);
    }
    expect(tokensCss).toMatch(/--rp-topbar-height:\s*56px;/);
    expect(tokensCss).toMatch(/--rp-sidebar-width:\s*220px;/);
  });

  it('uses indigo #6D28D9 in light theme and #A78BFA in dark theme', () => {
    expect(tokenOf(light, 'rp-primary').toLowerCase()).toBe('#6d28d9');
    expect(tokenOf(dark, 'rp-primary').toLowerCase()).toBe('#a78bfa');
    expect(tokenOf(light, 'rp-primary-hover').toLowerCase()).toBe('#5b21b6');
    expect(tokenOf(dark, 'rp-primary-soft').toLowerCase()).toBe('#2e1065');
  });

  it('provides complete light and dark palettes', () => {
    const required = [
      'rp-primary',
      'rp-primary-hover',
      'rp-primary-soft',
      'rp-primary-contrast',
      'rp-canvas',
      'rp-surface',
      'rp-text',
      'rp-text-muted',
      'rp-border',
      'rp-border-strong',
      'rp-focus-ring',
    ];
    for (const name of required) {
      expect(tokenOf(light, name)).toMatch(/^#/);
      expect(tokenOf(dark, name)).toMatch(/^#/);
    }
  });

  it('maps Element Plus variables onto the shared theme tokens', () => {
    expect(themeCss).toContain('--el-color-primary: var(--rp-primary)');
    expect(themeCss).toContain('--el-border-radius-base: var(--rp-radius-sm)');
    expect(themeCss).toContain('--el-font-family: var(--rp-font-sans)');
  });
});

describe('WCAG AA contrast', () => {
  const pairs: Array<{ name: string; theme: 'light' | 'dark'; fg: string; bg: string; min: number }> = [
    { name: 'light body text', theme: 'light', fg: 'rp-text', bg: 'rp-surface', min: 4.5 },
    { name: 'light muted text', theme: 'light', fg: 'rp-text-muted', bg: 'rp-surface', min: 4.5 },
    { name: 'light primary on surface', theme: 'light', fg: 'rp-primary', bg: 'rp-surface', min: 4.5 },
    {
      name: 'light primary label',
      theme: 'light',
      fg: 'rp-primary-contrast',
      bg: 'rp-primary',
      min: 4.5,
    },
    {
      name: 'light non-text contrast',
      theme: 'light',
      fg: 'rp-text-subtle',
      bg: 'rp-surface',
      min: 3,
    },
    { name: 'light focus ring', theme: 'light', fg: 'rp-focus-ring', bg: 'rp-canvas', min: 3 },
    { name: 'dark body text', theme: 'dark', fg: 'rp-text', bg: 'rp-surface', min: 4.5 },
    { name: 'dark muted text', theme: 'dark', fg: 'rp-text-muted', bg: 'rp-surface', min: 4.5 },
    { name: 'dark primary on surface', theme: 'dark', fg: 'rp-primary', bg: 'rp-surface', min: 4.5 },
    {
      name: 'dark primary label',
      theme: 'dark',
      fg: 'rp-primary-contrast',
      bg: 'rp-primary',
      min: 4.5,
    },
    {
      name: 'dark non-text contrast',
      theme: 'dark',
      fg: 'rp-text-subtle',
      bg: 'rp-surface',
      min: 3,
    },
    { name: 'dark focus ring', theme: 'dark', fg: 'rp-focus-ring', bg: 'rp-canvas', min: 3 },
  ];

  for (const pair of pairs) {
    it(`${pair.name} meets ${pair.min}:1`, () => {
      const block = pair.theme === 'light' ? light : dark;
      const ratio = contrast(tokenOf(block, pair.fg), tokenOf(block, pair.bg));
      expect(ratio).toBeGreaterThanOrEqual(pair.min);
    });
  }
});

describe('theme switching', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: undefined,
    });
  });

  it('follows the operating system preference for first-time visitors', () => {
    const matchMedia = vi.fn().mockReturnValue({ matches: true });
    Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: matchMedia });
    expect(systemTheme()).toBe('dark');
    expect(resolveInitialTheme()).toBe('dark');
  });

  it('restores an explicit persisted choice', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    expect(readStoredTheme()).toBe('light');
    expect(resolveInitialTheme()).toBe('light');
  });

  it('applies and persists toggles immediately', () => {
    const { theme, toggle } = useTheme();
    expect(theme.value).toBe('light');
    const next = toggle();
    expect(next).toBe('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    toggle();
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
  });

  it('applies the theme attribute without a flash on boot', () => {
    applyTheme('dark');
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    const script = indexHtml.indexOf('rp-theme');
    const app = indexHtml.indexOf('<div id="app">');
    expect(script).toBeGreaterThan(-1);
    expect(script).toBeLessThan(app);
    expect(indexHtml).toContain('prefers-color-scheme');
  });
});

describe('layout tokens', () => {
  it('keeps the 220px sidebar, QJ active bar, and three breakpoints', () => {
    expect(layoutCss).not.toContain('inset 2px 0 0 var(--rp-primary)');
    expect(layoutCss).toMatch(/\.rp-nav-item\.is-active::before\s*\{[^}]*width:\s*2px/s);
    expect(layoutCss).toContain('width: var(--rp-sidebar-width)');
    expect(layoutCss).toContain('width: var(--rp-sidebar-rail-width)');
    expect(layoutCss).toMatch(/@media \(max-width: 1279px\)/);
    expect(layoutCss).toMatch(/@media \(max-width: 959px\)/);
    expect(layoutCss).toMatch(/@media \(max-width: 639px\)/);
  });
});
