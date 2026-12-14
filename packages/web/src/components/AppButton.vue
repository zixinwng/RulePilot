<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from 'vue-i18n';
import { claimPrimaryAction } from './primary-action.js';

defineOptions({ inheritAttrs: false });

const props = withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger-ghost';
    size?: 'md' | 'sm';
    type?: 'button' | 'submit' | 'reset';
    disabled?: boolean;
    loading?: boolean;
    block?: boolean;
    confirm?: boolean;
    confirmTitle?: string;
    confirmMessage?: string;
    confirmLabel?: string;
    testId?: string;
  }>(),
  {
    variant: 'secondary',
    size: 'md',
    type: 'button',
    disabled: false,
    loading: false,
    block: false,
    confirm: undefined,
    confirmTitle: '',
    confirmMessage: '',
    confirmLabel: '',
    testId: '',
  },
);

const emit = defineEmits<{ click: [event: MouseEvent] }>();
const { t } = useI18n();

const claimedPrimary = props.variant === 'primary' ? claimPrimaryAction() : true;
const effectiveVariant = computed<'primary' | 'secondary' | 'ghost' | 'danger-ghost'>(() => {
  if (props.variant !== 'primary') return props.variant;
  return claimedPrimary ? 'primary' : 'secondary';
});

const needsConfirm = computed(() =>
  props.confirm === undefined ? props.variant === 'danger-ghost' : props.confirm,
);
const confirmOpen = ref(false);

function onClick(event: MouseEvent): void {
  if (props.disabled || props.loading) return;
  if (needsConfirm.value) {
    confirmOpen.value = true;
    return;
  }
  emit('click', event);
}

function confirmAction(): void {
  confirmOpen.value = false;
  emit('click', new MouseEvent('click'));
}
</script>

<template>
  <button
    :type="props.type"
    class="rp-button"
    :class="[
      `rp-button--${effectiveVariant}`,
      props.size === 'sm' ? 'rp-button--sm' : '',
      props.block ? 'rp-button--block' : '',
    ]"
    :data-variant="effectiveVariant"
    v-bind="{ ...$attrs, ...(props.testId ? { 'data-test': props.testId } : {}) }"
    :disabled="props.disabled || props.loading"
    :aria-busy="props.loading"
    @click="onClick"
  >
    <slot />
  </button>

  <div v-if="confirmOpen" class="rp-modal-backdrop" data-test="app-button-confirm">
    <section class="rp-modal" role="dialog" aria-modal="true">
      <h2 class="rp-modal__title">{{ props.confirmTitle || t('common.confirm') }}</h2>
      <p class="rp-hint">
        {{ props.confirmMessage || t('common.irreversible') }}
      </p>
      <footer class="rp-modal__actions">
        <AppButton variant="ghost" @click="confirmOpen = false">{{ t('common.cancel') }}</AppButton>
        <AppButton variant="danger-ghost" :confirm="false" @click="confirmAction">
          {{ props.confirmLabel || props.confirmTitle || t('common.confirm') }}
        </AppButton>
      </footer>
    </section>
  </div>
</template>
