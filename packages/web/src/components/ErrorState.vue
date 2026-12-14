<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import AppButton from './AppButton.vue';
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
  <div class="rp-state" :data-test="testId" role="alert">
    <h2 class="rp-state__title">{{ title || t('common.errorTitle') }}</h2>
    <p class="rp-state__desc">{{ message }}</p>
    <TechnicalDetails v-if="code" :entries="[{ label: t('technical.errorCode'), value: code }]" />
    <div class="rp-state__actions">
      <AppButton variant="secondary" :test-id="retryTest" @click="emit('retry')">
        {{ retryLabel || t('common.retry') }}
      </AppButton>
      <slot name="actions" />
    </div>
  </div>
</template>
