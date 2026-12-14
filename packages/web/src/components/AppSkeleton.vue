<script setup lang="ts">
import { useI18n } from 'vue-i18n';

withDefaults(defineProps<{ lines?: number }>(), { lines: 3 });
const { t } = useI18n();
</script>

<template>
  <div class="rp-skeleton" role="status" :aria-label="t('common.skeletonLabel')">
    <span
      v-for="line in lines"
      :key="line"
      class="rp-skeleton__line"
      aria-hidden="true"
    />
  </div>
</template>
