<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import { AppSkeleton as SharedAppSkeleton } from '../ui-kit';

const props = withDefaults(defineProps<{ lines?: number }>(), { lines: 3 });
const { t } = useI18n();
</script>

<template>
  <SharedAppSkeleton :rows="props.lines" :label="t('common.skeletonLabel')" />
</template>
