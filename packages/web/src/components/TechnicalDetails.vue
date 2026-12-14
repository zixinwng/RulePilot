<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from 'vue-i18n';

export interface TechnicalEntry {
  label: string;
  value: string;
}

const props = withDefaults(
  defineProps<{
    entries: TechnicalEntry[];
    testId?: string;
    open?: boolean;
  }>(),
  { testId: 'technical-details', open: false },
);

const { t } = useI18n();
const copied = ref<string | null>(null);

async function copy(entry: TechnicalEntry): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.clipboard) return;
  try {
    await navigator.clipboard.writeText(entry.value);
    copied.value = entry.value;
    window.setTimeout(() => {
      copied.value = null;
    }, 1500);
  } catch {
    copied.value = null;
  }
}
</script>

<template>
  <details class="rp-technical" :data-test="props.testId" :open="props.open">
    <summary class="rp-technical__summary">{{ t('technical.title') }}</summary>
    <p class="rp-field__hint">{{ t('technical.description') }}</p>
    <dl class="rp-technical__grid">
      <template v-for="entry in props.entries" :key="entry.label">
        <dt class="rp-technical__key">{{ entry.label }}</dt>
        <dd class="rp-technical__value">
          {{ entry.value }}
          <button
            type="button"
            class="rp-button rp-button--ghost rp-button--sm"
            :data-test="`copy-${entry.label}`"
            @click="copy(entry)"
          >
            {{ copied === entry.value ? t('common.copied') : t('common.copy') }}
          </button>
        </dd>
      </template>
    </dl>
  </details>
</template>
