<script setup lang="ts">
defineProps<{ message: string; retryTest?: string }>();
const emit = defineEmits<{ retry: [] }>();
</script>

<template>
  <div class="error-notice" data-test="error-notice">
    <span>{{ message }}</span>
    <button type="button" class="secondary" :data-test="retryTest ?? 'error-retry'" @click="emit('retry')">
      重试
    </button>
  </div>
</template>
