<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import AppButton from './AppButton.vue';
import TechnicalDetails from './TechnicalDetails.vue';

const props = withDefaults(
  defineProps<{
    message: string;
    code?: string | null;
    retryTest?: string;
    testId?: string;
  }>(),
  { code: null, retryTest: 'error-retry', testId: 'error-notice' },
);

const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
</script>

<template>
  <div class="rp-state" :data-test="props.testId" role="alert">
    <p class="rp-state__desc">{{ props.message }}</p>
    <TechnicalDetails
      v-if="props.code"
      :entries="[{ label: t('technical.errorCode'), value: props.code }]"
    />
    <div class="rp-state__actions">
      <AppButton variant="secondary" :test-id="props.retryTest" @click="emit('retry')">
        {{ t('common.retry') }}
      </AppButton>
    </div>
  </div>
</template>
