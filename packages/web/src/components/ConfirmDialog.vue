<script setup lang="ts">
import { ref, watch } from 'vue';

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
    confirmText: '确认',
    withReason: true,
    minReason: 1,
    reasonLabel: '原因（必填）',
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

const reason = ref('');

watch(
  () => props.open,
  (open) => {
    if (open) reason.value = '';
  },
);

function submit() {
  if (props.withReason && reason.value.trim().length < props.minReason) return;
  emit('confirm', reason.value.trim());
}
</script>

<template>
  <div v-if="open" class="modal-backdrop" :data-test="testId">
    <section class="modal" role="dialog" :aria-label="title">
      <h2>{{ title }}</h2>
      <p v-if="$slots.default" class="modal-body"><slot /></p>
      <label v-if="withReason" class="field">
        <span>{{ reasonLabel }}</span>
        <textarea v-model="reason" :data-test="reasonTest" rows="3" />
      </label>
      <p v-if="withReason && reason.trim().length < minReason" class="hint">
        请至少填写 {{ minReason }} 个字符
      </p>
      <footer class="modal-actions">
        <button type="button" class="secondary" data-test="dialog-cancel" @click="emit('cancel')">
          取消
        </button>
        <button
          type="button"
          :class="tone"
          :data-test="confirmTest"
          :disabled="withReason && reason.trim().length < minReason"
          @click="submit"
        >
          {{ confirmText }}
        </button>
      </footer>
    </section>
  </div>
</template>
