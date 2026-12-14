<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { ErrorState as SharedErrorState } from '../ui-kit';
import TechnicalDetails from './TechnicalDetails.vue';

withDefaults(
  defineProps<{
    message: string;
    title?: string;
    code?: string | null;
    testId?: string;
    retryTest?: string;
    retryLabel?: string;
  }>(),
  {
    title: '',
    code: null,
    testId: 'error-state',
    retryTest: 'error-retry',
    retryLabel: '',
  },
);

const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
</script>

<template>
  <SharedErrorState
    :title="title || t('common.errorTitle')"
    :description="message"
    :retry-label="retryLabel || t('common.retry')"
    :test-id="testId"
    :retry-test-id="retryTest"
    @retry="emit('retry')"
  >
    <template v-if="code" #details>
      <TechnicalDetails :entries="[{ label: t('technical.errorCode'), value: code }]" />
    </template>
    <template v-if="$slots.actions" #actions>
      <slot name="actions" />
    </template>
  </SharedErrorState>
</template>
