<script setup lang="ts">
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import AppButton from './AppButton.vue';

const props = withDefaults(
  defineProps<{
    open: boolean;
    title: string;
    confirmText?: string;
    withReason?: boolean;
    minReason?: number;
    reasonLabel?: string;
    reasonTest?: string;
    confirmTest?: string;
    testId?: string;
    tone?: 'primary' | 'danger';
  }>(),
  {
    confirmText: '',
    withReason: true,
    minReason: 1,
    reasonLabel: '',
    reasonTest: 'dialog-reason',
    confirmTest: 'dialog-confirm',
    testId: 'confirm-dialog',
    tone: 'primary',
  },
);

const emit = defineEmits<{
  cancel: [];
  confirm: [reason: string];
}>();

const { t } = useI18n();
const reason = ref('');

watch(
  () => props.open,
  (open) => {
    if (open) reason.value = '';
  },
);

function submit(): void {
  if (props.withReason && reason.value.trim().length < props.minReason) return;
  emit('confirm', reason.value.trim());
}
</script>

<template>
  <div v-if="open" class="rp-modal-backdrop" :data-test="testId">
    <section class="rp-modal" role="dialog" aria-modal="true" :aria-label="title">
      <h2 class="rp-modal__title">{{ title }}</h2>
      <p v-if="$slots.default" class="rp-hint"><slot /></p>
      <label v-if="withReason" class="rp-field">
        <span class="rp-field__label">{{ reasonLabel || t('common.reason') }}</span>
        <textarea v-model="reason" class="rp-textarea" :data-test="reasonTest" rows="3" />
      </label>
      <p v-if="withReason && reason.trim().length < minReason" class="rp-field__hint">
        {{ t('common.required') }} · {{ minReason }}
      </p>
      <footer class="rp-modal__actions">
        <AppButton variant="secondary" test-id="dialog-cancel" @click="emit('cancel')">
          {{ t('common.cancel') }}
        </AppButton>
        <AppButton
          :variant="tone === 'danger' ? 'danger-ghost' : 'primary'"
          :confirm="false"
          :test-id="confirmTest"
          :disabled="withReason && reason.trim().length < minReason"
          @click="submit"
        >
          {{ confirmText || t('common.confirm') }}
        </AppButton>
      </footer>
    </section>
  </div>
</template>
