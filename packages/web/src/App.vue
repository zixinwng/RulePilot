<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useSessionStore } from './stores/session.js';
import AppShell from './layouts/AppShell.vue';

const session = useSessionStore();
const route = useRoute();

const isPublic = computed(() => route.meta.public === true);
const useShell = computed(() => session.authenticated && !isPublic.value);

onMounted(async () => {
  if (!session.loaded) await session.bootstrap();
});
</script>

<template>
  <AppShell v-if="useShell">
    <RouterView />
  </AppShell>
  <RouterView v-else />
</template>
