<script setup lang="ts">
import { computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useSessionStore } from './stores/session.js';
import StatusBadge from './components/StatusBadge.vue';

const session = useSessionStore();
const router = useRouter();
const { t } = useI18n();

const primaryNav = computed(() => [
  { to: '/workbench', label: t('nav.workbench') },
  { to: '/rulesets', label: t('nav.rulesets') },
  { to: '/blocklist', label: t('nav.blocklist') },
  { to: '/gates', label: t('nav.gates') },
  { to: '/approvals', label: t('nav.approvals') },
  { to: '/releases', label: t('nav.releases') },
]);

const adminNav = computed(() => {
  const items: Array<{ to: string; label: string }> = [];
  if (session.can('admin')) {
    items.push(
      { to: '/admin/connectors', label: t('nav.connectors') },
      { to: '/admin/integrations', label: t('nav.integrations') },
      { to: '/admin/tokens', label: t('nav.tokens') },
    );
  }
  if (session.can('audit')) items.push({ to: '/admin/audit', label: t('nav.audit') });
  return items;
});

async function logout(): Promise<void> {
  await session.logout();
  await router.push('/login');
}

onMounted(async () => {
  if (!session.loaded) await session.bootstrap();
});
</script>

<template>
  <div class="app-shell">
    <header v-if="session.authenticated" class="topbar">
      <div class="brand">
        <span class="brand-mark">RP</span>
        <div>
          <strong>{{ t('app.name') }}</strong>
          <span class="brand-tagline">{{ t('app.tagline') }}</span>
        </div>
      </div>
      <nav class="primary-nav">
        <RouterLink v-for="item in primaryNav" :key="item.to" :to="item.to">
          {{ item.label }}
        </RouterLink>
      </nav>
      <div class="account">
        <span class="tenant">{{ session.tenant?.name ?? '—' }}</span>
        <StatusBadge tone="info">{{ session.role ?? 'token' }}</StatusBadge>
        <button type="button" class="secondary" data-test="logout" @click="logout">
          {{ t('app.logout') }}
        </button>
      </div>
    </header>

    <div v-if="session.authenticated && adminNav.length" class="admin-strip">
      <span class="admin-label">{{ t('nav.admin') }}</span>
      <RouterLink v-for="item in adminNav" :key="item.to" :to="item.to">
        {{ item.label }}
      </RouterLink>
    </div>

    <main class="main">
      <RouterView />
    </main>
  </div>
</template>
