import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Hard contrast gate: every key token pair must clear WCAG AA in both themes.
 * Kept separate from theme.test.ts so the contrast budget has a single obvious home.
 */
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const themeCss = readFileSync(resolve(webRoot, 'src/styles/theme.css'), 'utf8');

function blockOf(css: string, selector: string): string {
  const start = css.indexOf(selector);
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
  const r = Number.parseInt(value.slice(0, 2), 16);
  const g = Number.parseInt(value.slice(2, 4), 16);
  const b = Number.parseInt(value.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

const light = blockOf(themeCss, "[data-theme='light']");
const dark = blockOf(themeCss, "[data-theme='dark']");

const textPairs: Array<[string, string]> = [
  ['rp-text', 'rp-surface'],
  ['rp-text-muted', 'rp-surface'],
  ['rp-primary', 'rp-surface'],
  ['rp-primary-contrast', 'rp-primary'],
  ['rp-success', 'rp-surface'],
  ['rp-danger', 'rp-surface'],
];

const boundaryPairs: Array<[string, string]> = [
  ['rp-border-strong', 'rp-surface'],
  ['rp-focus-ring', 'rp-canvas'],
];

describe('WCAG AA theme contrast', () => {
  for (const theme of [
    { name: 'light', block: light },
    { name: 'dark', block: dark },
  ]) {
    for (const [foreground, background] of textPairs) {
      it(`${theme.name} ${foreground} on ${background} >= 4.5:1`, () => {
        const ratio = contrast(tokenOf(theme.block, foreground), tokenOf(theme.block, background));
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      });
    }

    for (const [foreground, background] of boundaryPairs) {
      it(`${theme.name} ${foreground} on ${background} >= 3:1`, () => {
        const ratio = contrast(tokenOf(theme.block, foreground), tokenOf(theme.block, background));
        expect(ratio).toBeGreaterThanOrEqual(3);
      });
    }
  }

  it('uses the indigo brand palette in both themes', () => {
    expect(tokenOf(light, 'rp-primary').toLowerCase()).toBe('#6d28d9');
    expect(tokenOf(dark, 'rp-primary').toLowerCase()).toBe('#a78bfa');
  });
});
