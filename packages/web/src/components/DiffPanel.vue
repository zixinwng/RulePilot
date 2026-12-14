<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import type { PreviewResult } from '../api/types.js';
import StatusBadge from './StatusBadge.vue';
import TechnicalDetails from './TechnicalDetails.vue';

const props = defineProps<{ preview: PreviewResult }>();
const { t } = useI18n();

const blocking = computed(() => props.preview.conflicts?.blocking ?? []);
const warnings = computed(() => props.preview.conflicts?.warnings ?? []);
</script>

<template>
  <section class="rp-panel rp-stack">
    <header class="rp-panel__head">
      <div>
        <h2 class="rp-panel__title">{{ t('diff.title') }}</h2>
        <p class="rp-panel__subtitle">{{ t('diff.simulatedMode') }}</p>
      </div>
      <StatusBadge tone="info" data-test="diff-simulated-mode">
        {{ t(`enums.sampleMode.${props.preview.simulated_mode}`) }}
      </StatusBadge>
    </header>

    <TechnicalDetails
      :entries="[
        { label: t('technical.simulatedMode'), value: props.preview.simulated_mode },
        { label: t('technical.releaseVersion'), value: props.preview.ruleset_version },
        { label: t('technical.queryHash'), value: props.preview.query_hash },
      ]"
    />

    <div class="rp-inline">
      <StatusBadge v-if="blocking.length" tone="danger" data-test="conflict-blocking">
        {{ t('diff.blocking') }} · {{ blocking.length }}
      </StatusBadge>
      <StatusBadge v-if="warnings.length" tone="warning" data-test="conflict-warning">
        {{ t('diff.warning') }} · {{ warnings.length }}
      </StatusBadge>
      <StatusBadge v-if="!blocking.length && !warnings.length" tone="success" data-test="conflict-ok">
        {{ t('diff.noConflict') }}
      </StatusBadge>
    </div>

    <p v-if="props.preview.policy_blocked" class="rp-hint" data-test="policy-blocked">
      {{ t('diff.policyBlocked') }}
    </p>

    <div class="rp-diff-columns">
      <div>
        <h3 class="rp-panel__title">{{ t('diff.added') }}</h3>
        <ul class="rp-diff-list">
          <li
            v-for="entry in props.preview.diff.added"
            :key="`added-${entry.item_id}`"
            :data-test="`diff-added-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <StatusBadge tone="success">{{ t('diff.added') }} · {{ entry.after_rank }}</StatusBadge>
          </li>
          <li v-if="!props.preview.diff.added.length" class="rp-muted">{{ t('diff.none') }}</li>
        </ul>
      </div>
      <div>
        <h3 class="rp-panel__title">{{ t('diff.promoted') }}</h3>
        <ul class="rp-diff-list">
          <li
            v-for="entry in props.preview.diff.promoted"
            :key="`promoted-${entry.item_id}`"
            :data-test="`diff-promoted-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <StatusBadge tone="success">
              #{{ entry.before_rank }} → #{{ entry.after_rank }}
            </StatusBadge>
          </li>
          <li v-if="!props.preview.diff.promoted.length" class="rp-muted">{{ t('diff.none') }}</li>
        </ul>
      </div>
      <div>
        <h3 class="rp-panel__title">{{ t('diff.demoted') }}</h3>
        <ul class="rp-diff-list">
          <li
            v-for="entry in props.preview.diff.demoted"
            :key="`demoted-${entry.item_id}`"
            :data-test="`diff-demoted-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <StatusBadge tone="warning">
              #{{ entry.before_rank }} → #{{ entry.after_rank }}
            </StatusBadge>
          </li>
          <li v-if="!props.preview.diff.demoted.length" class="rp-muted">{{ t('diff.none') }}</li>
        </ul>
      </div>
      <div>
        <h3 class="rp-panel__title">{{ t('diff.blocked') }} / {{ t('diff.removed') }}</h3>
        <ul class="rp-diff-list">
          <li
            v-for="entry in props.preview.diff.blocked"
            :key="`blocked-${entry.item_id}`"
            :data-test="`diff-blocked-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <StatusBadge tone="danger">{{ t('diff.blocked') }}</StatusBadge>
          </li>
          <li
            v-for="entry in props.preview.diff.removed"
            :key="`removed-${entry.item_id}`"
            :data-test="`diff-removed-${entry.item_id}`"
          >
            <span>{{ entry.title }}</span>
            <StatusBadge tone="neutral">{{ t('diff.removed') }}</StatusBadge>
          </li>
          <li
            v-if="!props.preview.diff.blocked.length && !props.preview.diff.removed.length"
            class="rp-muted"
          >
            {{ t('diff.none') }}
          </li>
        </ul>
      </div>
    </div>

    <details class="rp-technical">
      <summary class="rp-technical__summary">{{ t('diff.conflictDetail') }}</summary>
      <ul class="rp-diff-list">
        <li
          v-for="entry in [...blocking, ...warnings]"
          :key="`${entry.severity}-${entry.code}`"
        >
          <StatusBadge :tone="entry.severity === 'blocking' ? 'danger' : 'warning'">
            {{ entry.severity === 'blocking' ? t('diff.blocking') : t('diff.warning') }}
          </StatusBadge>
          <code>{{ entry.code }}</code>
          <span class="rp-muted">{{ entry.rule_ids.join(', ') }}</span>
        </li>
        <li v-if="!blocking.length && !warnings.length" class="rp-muted">
          {{ t('diff.noConflict') }}
        </li>
      </ul>
      <p v-if="blocking.length" class="rp-hint">{{ t('diff.conflictBlockingHint') }}</p>
    </details>
  </section>
</template>
