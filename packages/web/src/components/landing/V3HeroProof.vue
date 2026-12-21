<script setup lang="ts">
import { zhCN } from '../../locales/zh-CN.js';

const content = zhCN.landing.proof;
</script>

<template>
  <aside class="hero-proof" :aria-label="content.ariaLabel">
    <header class="hp-head">
      <span class="hp-live" aria-hidden="true" />
      <span class="hp-head-label">{{ content.headLabel }}</span>
      <span class="hp-sample">{{ content.sample }}</span>
    </header>

    <div class="hp-query">
      <span class="hp-query-kicker">{{ content.queryKicker }}</span>
      <p class="hp-query-text">{{ content.queryText }}</p>
      <ul class="hp-attrs" :aria-label="content.queryKicker">
        <li v-for="attr in content.attrs" :key="attr">{{ attr }}</li>
      </ul>
    </div>

    <ol class="hp-rows">
      <li
        v-for="row in content.rows"
        :key="row.rank"
        class="hp-row"
        :class="{ 'hp-row--review': row.review }"
      >
        <span class="hp-rank" aria-hidden="true">{{ row.rank }}</span>
        <span class="hp-product">{{ row.product }}</span>
        <span v-if="row.review" class="hp-review">
          <span class="hp-review-dot" aria-hidden="true" />
          {{ content.reviewText }}
        </span>
        <span class="hp-grade" :data-grade="row.grade">{{ row.grade }}</span>
      </li>
    </ol>

    <div class="hp-review-note">
      <span class="hp-review-note-mark" aria-hidden="true" />
      <span>{{ content.reviewText }}</span>
      <strong>{{ content.reviewCount }}</strong>
    </div>

    <footer class="hp-metrics">
      <div v-for="metric in content.metrics" :key="metric.label" class="hp-metric">
        <span class="hp-metric-label">{{ metric.label }}</span>
        <span class="hp-metric-value">{{ metric.value }}</span>
        <span class="hp-metric-delta">{{ metric.delta }}</span>
      </div>
    </footer>

    <div class="hp-foot">
      <span class="hp-foot-text">{{ content.footText }}</span>
      <a class="hp-foot-link" href="#results">
        {{ content.footLink }}
        <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
          <path d="M3 8h9M9 4.5 12.5 8 9 11.5" fill="none" stroke="currentColor" stroke-width="1.4" />
        </svg>
      </a>
    </div>
  </aside>
</template>

<style scoped>
.hero-proof {
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  min-width: 0;
  border: 1px solid var(--line-strong);
  border-radius: var(--radius-md);
  background: var(--surface);
  color: var(--text);
  overflow: hidden;
}

.hp-head {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 46px;
  padding: 0 18px;
  border-bottom: 1px solid var(--line);
  font-family: var(--font-mono);
  font-size: 12px;
  letter-spacing: 0.01em;
}

.hp-live {
  width: 6px;
  height: 6px;
  background: var(--success);
}

.hp-head-label {
  color: var(--text-muted);
}

.hp-sample {
  margin-left: auto;
  padding: 2px 6px;
  border: 1px solid var(--line);
  color: var(--text-muted);
  font-size: 12px;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.hp-query {
  display: grid;
  grid-template-columns: auto 1fr;
  grid-template-areas:
    "kicker attrs"
    "text text";
  align-items: center;
  gap: 8px 14px;
  padding: 20px 18px 18px;
  border-bottom: 1px solid var(--line);
}

.hp-query-kicker {
  grid-area: kicker;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 10px;
  letter-spacing: 0.08em;
}

.hp-query-text {
  grid-area: text;
  margin: 0;
  color: var(--text);
  font-size: clamp(20px, 1.8vw, 24px);
  font-weight: 600;
  letter-spacing: -0.02em;
  line-height: 1.25;
}

.hp-attrs {
  grid-area: attrs;
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 4px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.hp-attrs li {
  padding: 1px 6px;
  border: 1px solid var(--line);
  color: var(--text-faint);
  font-size: 10px;
  line-height: 1.6;
}

.hp-rows {
  margin: 0;
  padding: 0 18px;
  list-style: none;
}

.hp-row {
  display: grid;
  grid-template-columns: 24px minmax(0, 1fr) auto 26px;
  align-items: center;
  gap: 10px;
  min-height: 50px;
  border-bottom: 1px solid var(--line);
}

.hp-row--review {
  position: relative;
  margin: 0 -18px;
  padding: 0 18px;
  background: color-mix(in srgb, var(--accent) 7%, transparent);
}

.hp-row--review::before {
  position: absolute;
  inset: 8px auto 8px 0;
  width: 2px;
  background: var(--accent);
  content: "";
}

.hp-rank {
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}

.hp-product {
  overflow: hidden;
  color: var(--text);
  font-size: 14px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hp-review {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--accent);
  font-family: var(--font-mono);
  font-size: 11px;
  white-space: nowrap;
}

.hp-review-dot {
  width: 4px;
  height: 4px;
  background: currentColor;
}

.hp-grade {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  border: 1px solid currentColor;
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
}

.hp-grade[data-grade="3"] {
  color: var(--grade-3);
}

.hp-grade[data-grade="2"] {
  color: var(--grade-2);
}

.hp-grade[data-grade="1"] {
  color: var(--grade-1);
}

.hp-review-note {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 12px 18px 0;
  padding: 8px 10px;
  background: var(--bg);
  color: var(--text-muted);
  font-size: 12px;
}

.hp-review-note-mark {
  width: 5px;
  height: 5px;
  background: var(--accent);
}

.hp-review-note strong {
  margin-left: auto;
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 12px;
  font-weight: 500;
}

.hp-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1px;
  margin: 14px 18px 0;
  background: var(--line);
}

.hp-metric {
  display: grid;
  gap: 2px;
  min-width: 0;
  padding: 10px 10px 9px;
  background: var(--surface-raised);
}

.hp-metric-label {
  overflow: hidden;
  color: var(--text-faint);
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.hp-metric-value {
  color: var(--text);
  font-family: var(--font-mono);
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.03em;
  line-height: 1.05;
  font-variant-numeric: tabular-nums;
}

.hp-metric-delta {
  color: var(--success);
  font-family: var(--font-mono);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.hp-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  margin-top: 12px;
  padding: 12px 18px;
  border-top: 1px solid var(--line);
}

.hp-foot-text {
  color: var(--text-faint);
  font-size: 11px;
}

.hp-foot-link {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--accent);
  font-size: 12px;
  font-weight: 500;
  text-decoration: none;
}

.hp-foot-link:hover {
  color: var(--accent-strong);
}

.hp-foot-link:focus-visible {
  outline: 2px solid var(--focus);
  outline-offset: 3px;
}

@media (max-width: 520px) {
  .hp-head {
    padding: 0 14px;
  }

  .hp-query {
    padding: 16px 14px 14px;
  }

  .hp-rows {
    padding: 0 14px;
  }

  .hp-row {
    grid-template-columns: 20px minmax(0, 1fr) auto 24px;
    gap: 8px;
  }

  .hp-row--review {
    margin: 0 -14px;
    padding: 0 14px;
  }

  .hp-review {
    display: none;
  }

  .hp-review-note,
  .hp-metrics {
    margin-right: 14px;
    margin-left: 14px;
  }

  .hp-metric-value {
    font-size: 20px;
  }

  .hp-foot {
    padding: 10px 14px;
  }

  .hp-foot-text {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .hp-foot-link {
    transition: none;
  }
}
</style>
