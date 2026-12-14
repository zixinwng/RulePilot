<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import AppSkeleton from './AppSkeleton.vue';
import EmptyState from './EmptyState.vue';
import { useViewport } from '../composables/viewport.js';
import type { DataColumn } from './data-table.js';

const props = withDefaults(
  defineProps<{
    columns: DataColumn[];
    rows: Array<Record<string, unknown>>;
    rowKey?: string | ((row: Record<string, unknown>, index: number) => string);
    loading?: boolean;
    emptyTitle?: string;
    emptyDescription?: string;
    caption?: string;
    testId?: string;
    rowTestPrefix?: string;
  }>(),
  {
    rowKey: 'id',
    loading: false,
    emptyTitle: '',
    emptyDescription: '',
    caption: '',
    testId: 'data-table',
    rowTestPrefix: 'data-table-row',
  },
);

const { t } = useI18n();
const { viewport } = useViewport();
const isMobile = computed(() => viewport.value === 'mobile');
const isEmpty = computed(() => !props.loading && props.rows.length === 0);

function keyOf(row: Record<string, unknown>, index: number): string {
  if (typeof props.rowKey === 'function') return props.rowKey(row, index);
  const value = row[props.rowKey];
  return value === undefined || value === null ? String(index) : String(value);
}

function valueOf(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'object') return Array.isArray(value) ? value.join(', ') : '—';
  return String(value);
}

function alignClass(align: DataColumn['align']): string {
  return align ? `is-${align}` : '';
}
</script>

<template>
  <section class="rp-stack" :data-test="props.testId">
    <AppSkeleton v-if="props.loading" data-test="data-table-loading" />
    <EmptyState
      v-else-if="isEmpty"
      :title="props.emptyTitle || t('common.emptyTitle')"
      :description="props.emptyDescription || t('common.emptyDescription')"
      test-id="data-table-empty"
    >
      <template v-if="$slots.emptyAction" #actions>
        <slot name="emptyAction" />
      </template>
    </EmptyState>

    <template v-else>
      <div v-if="isMobile" class="rp-cards" data-test="data-table-cards">
        <article
          v-for="(row, index) in props.rows"
          :key="keyOf(row, index)"
          class="rp-card-row"
          :data-test="`data-table-card-${keyOf(row, index)}`"
        >
          <div
            v-for="column in props.columns"
            :key="column.key"
            class="rp-card-row__line"
          >
            <span class="rp-card-row__label">{{ column.label }}</span>
            <span>
              <slot :name="`cell-${column.key}`" :row="row" :column="column" :value="row[column.key]">
                {{ valueOf(row, column.key) }}
              </slot>
            </span>
          </div>
          <div v-if="$slots.actions" class="rp-inline">
            <slot name="actions" :row="row" />
          </div>
        </article>
      </div>

      <div v-else class="rp-table-wrap">
        <table class="rp-table">
          <caption v-if="props.caption" class="rp-sr-only">{{ props.caption }}</caption>
          <thead>
            <tr>
              <th
                v-for="column in props.columns"
                :key="column.key"
                :style="column.width ? { width: column.width } : undefined"
                :class="alignClass(column.align)"
                scope="col"
              >
                {{ column.label }}
              </th>
              <th v-if="$slots.actions" scope="col">{{ t('common.actions') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="(row, index) in props.rows"
              :key="keyOf(row, index)"
              :data-test="`${props.rowTestPrefix}-${keyOf(row, index)}`"
            >
              <td v-for="column in props.columns" :key="column.key" :class="alignClass(column.align)">
                <slot :name="`cell-${column.key}`" :row="row" :column="column" :value="row[column.key]">
                  {{ valueOf(row, column.key) }}
                </slot>
              </td>
              <td v-if="$slots.actions">
                <slot name="actions" :row="row" />
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </template>
  </section>
</template>
