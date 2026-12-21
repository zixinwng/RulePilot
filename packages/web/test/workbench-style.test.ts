import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Workbench UI guardrails against the latest QueryJudge (QJ) design contract:
 * 6px geometry, compact 34/28px buttons, 32px controls, unified panel headers,
 * embedded metric strips, 22px page titles and only 639/959/1279 breakpoints.
 */
const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const tokensCss = readFileSync(resolve(webRoot, 'src/styles/tokens.css'), 'utf8');
const themeCss = readFileSync(resolve(webRoot, 'src/styles/theme.css'), 'utf8');
const layoutCss = readFileSync(resolve(webRoot, 'src/styles/layout.css'), 'utf8');
const workbench = readFileSync(resolve(webRoot, 'src/pages/WorkbenchPage.vue'), 'utf8');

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

describe('workbench QJ design alignment', () => {
  it('converges tokens on QJ geometry, mono data font and motion', () => {
    expect(tokensCss).toMatch(/--rp-radius-md:\s*6px;/);
    expect(tokensCss).toMatch(/--rp-font-mono:[^;]*IBM Plex Mono/);
    expect(tokensCss).toMatch(/--rp-transition-fast:\s*140ms cubic-bezier\(0\.2, 0, 0, 1\);/);
  });

  it('uses the 22px page title convergence from QJ', () => {
    const title = blockOf(themeCss, '.sl-page-header__title');
    expect(title).toMatch(/font-size:\s*22px;/);
    expect(title).toMatch(/letter-spacing:\s*-0\.02em;/);
  });

  it('renders unified surface-raised panel headers', () => {
    const head = blockOf(layoutCss, '.rp-panel > .rp-panel__head {');
    expect(head).toContain('background: var(--rp-surface-raised);');
    expect(head).toMatch(/border-bottom:\s*var\(--rp-border-width\) solid var\(--rp-border\);/);
    expect(head).toMatch(/padding:\s*10px var\(--rp-space-4\);/);
    const title = blockOf(layoutCss, '.rp-panel__head .rp-panel__title');
    expect(title).toContain('font-family: var(--rp-font-mono);');
    expect(title).toMatch(/font-size:\s*11px;/);
  });

  it('uses embedded, divider-separated metric strips inside panels', () => {
    const grid = blockOf(layoutCss, '.rp-metric-grid {');
    expect(grid).toContain('minmax(min(100%, 150px), 1fr)');
    const metric = blockOf(layoutCss, '.rp-metric {');
    expect(metric).toContain('background: transparent;');
    expect(metric).toContain('border-left: var(--rp-border-width) solid var(--rp-border);');
    const value = blockOf(layoutCss, '.rp-metric__value {');
    expect(value).toContain('font-family: var(--rp-font-mono);');
    expect(value).toMatch(/font-size:\s*24px;/);
    expect(layoutCss).toMatch(/@media \(max-width: 959px\)[\s\S]*?\.rp-metric-grid[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    expect(layoutCss).toMatch(/@media \(max-width: 639px\)[\s\S]*?\.rp-metric-grid[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it('uses QJ compact control geometry', () => {
    const button = blockOf(layoutCss, '.rp-button {');
    expect(button).toMatch(/min-height:\s*34px;/);
    const small = blockOf(layoutCss, '.rp-button--sm {');
    expect(small).toMatch(/min-height:\s*28px;/);
    const input = blockOf(layoutCss, '.rp-input,\n.rp-select,\n.rp-textarea {');
    expect(input).toMatch(/min-height:\s*32px;/);
    expect(input).toContain('border: var(--rp-border-width) solid var(--rp-border);');
    const select = blockOf(layoutCss, '.rp-select {');
    expect(select).toContain('appearance: none;');
    expect(select).toContain('padding-right: 36px;');
    const chevron = blockOf(layoutCss, '.rp-select__chevron {');
    expect(chevron).toMatch(/right:\s*12px;/);
    const menu = blockOf(layoutCss, '.rp-select__menu {');
    expect(menu).toContain('background: var(--rp-surface);');
    expect(menu).toContain('border: var(--rp-border-width) solid var(--rp-border);');
    expect(menu).toContain('border-radius: var(--rp-radius-md);');
    expect(menu).toContain('box-shadow: var(--rp-shadow-overlay);');
    const option = blockOf(layoutCss, '.rp-select__option {');
    expect(option).toContain('border-radius: var(--rp-radius-xs);');
    expect(workbench).toContain("import AppSelect from '../components/AppSelect.vue';");
    expect(workbench).not.toContain('<select');
  });

  it('only uses the 639 / 959 / 1279 breakpoints and collapses the workbench at 959', () => {
    expect(layoutCss).not.toMatch(/@media \(max-width: 767px\)/);
    expect(layoutCss).toMatch(/@media \(max-width: 959px\)[\s\S]*?\.rp-workbench[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  });

  it('gives every workbench panel a unified header and embedded metrics', () => {
    expect(workbench).toContain("t('workbench.context.title')");
    expect(workbench).toContain('data-test="workbench-context"');
    expect(workbench).toMatch(/class="rp-metric-grid[^"]*rp-cluster-metrics/);
    expect(workbench).toMatch(/class="rp-metric-grid[^"]*rp-batch-summary/);
    expect(workbench.match(/<header class="rp-panel__head">/g)?.length).toBeGreaterThanOrEqual(5);
  });

  it('converges shared ui-kit geometry and the QJ selected navigation indicator', () => {
    expect(tokensCss).toMatch(/--radius-md:\s*6px;/);
    const active = blockOf(themeCss, '.sl-nav__link.is-active {');
    expect(active).toContain('box-shadow: none;');
    expect(themeCss).toMatch(
      /\.sl-nav__link\.is-active::before\s*\{[^}]*position:\s*absolute;[^}]*top:\s*7px;[^}]*bottom:\s*7px;[^}]*left:\s*0;[^}]*width:\s*2px;[^}]*background:\s*var\(--accent\);/s,
    );
    const heading = blockOf(themeCss, '.sl-nav__heading {');
    expect(heading).toContain('font-family: var(--rp-font-mono);');
    expect(heading).toMatch(/font-size:\s*10px;/);
    const link = blockOf(themeCss, '.sl-nav__link {');
    expect(link).toMatch(/min-height:\s*32px;/);
    expect(layoutCss).not.toContain('box-shadow: inset 2px 0 0 var(--rp-primary)');
  });

  it('uses the QJ accent fill for primary buttons and visible choice states', () => {
    const primary = blockOf(layoutCss, '.rp-button--primary {');
    expect(primary).toContain('background: var(--accent-fill);');
    expect(primary).toContain('color: var(--on-accent);');
    const choice = blockOf(layoutCss, '.rp-choice.is-selected,');
    expect(choice).toContain('border-color: var(--rp-primary);');
    expect(choice).toContain('background: var(--accent-soft);');
    expect(workbench).toMatch(/class="rp-button rp-button--sm rp-choice"/);
    expect(workbench).toContain(':aria-pressed="sourceMode ===');
    expect(workbench).toContain(':aria-pressed="selectedQueryIndex === index"');
  });

  it('scopes panel-header bleed to panels and avoids nested card boxes in workbench', () => {
    const head = blockOf(layoutCss, '.rp-panel__head {');
    expect(head).not.toContain('margin:');
    expect(head).not.toContain('background:');
    const panelHead = blockOf(layoutCss, '.rp-panel > .rp-panel__head {');
    expect(panelHead).toContain('0px - var(--rp-space-4)');
    expect(workbench).toContain('class="rp-failure-list rp-stack"');
    expect(workbench).not.toMatch(/class="rp-panel[^"]*"[^>]*data-test="batch-failures"/);
  });
});
