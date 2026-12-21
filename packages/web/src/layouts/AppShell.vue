<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useSessionStore } from '../stores/session.js';
import { useTheme } from '../composables/theme.js';
import { useDemoStatus } from '../composables/demo.js';
import AppButton from '../components/AppButton.vue';
import BrandLockup from '../components/BrandLockup.vue';
import { AppShell as SharedAppShell, type NavItem, type NavSection } from '../ui-kit';

interface NavGroupItem {
  path: string;
  query?: string;
  label: string;
  admin?: boolean;
  audit?: boolean;
}

interface NavGroup {
  key: string;
  label: string;
  items: NavGroupItem[];
}

const session = useSessionStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { theme, toggle } = useTheme();
const demo = useDemoStatus();
const userMenuOpen = ref(false);

const groups = computed<NavGroup[]>(() => {
  const all: NavGroup[] = [
    {
      key: 'run',
      label: t('nav.groups.run'),
      items: [
        { path: '/workbench', label: t('nav.workbench') },
        { path: '/rulesets', label: t('nav.rulesets') },
        { path: '/gates', label: t('nav.gates') },
        { path: '/approvals', label: t('nav.approvals') },
        { path: '/releases', label: t('nav.releases') },
      ],
    },
    {
      key: 'assets',
      label: t('nav.groups.assets'),
      items: [
        { path: '/admin/connectors', label: t('nav.connectors'), admin: true },
        { path: '/blocklist', label: t('nav.blocklist') },
      ],
    },
    {
      key: 'ai',
      label: t('nav.groups.ai'),
      items: [
        { path: '/workbench', query: 'suggestions', label: t('nav.aiSuggestions') },
        { path: '/workbench', query: 'autopilot', label: t('nav.autopilot') },
      ],
    },
    {
      key: 'settings',
      label: t('nav.groups.settings'),
      items: [
        { path: '/admin/integrations', label: t('nav.integrations'), admin: true },
        { path: '/admin/tokens', label: t('nav.tokens'), admin: true },
        { path: '/admin/audit', label: t('nav.audit'), audit: true },
      ],
    },
  ];

  return all
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.admin && !session.can('admin')) return false;
        if (item.audit && !session.can('audit')) return false;
        return true;
      }),
    }))
    .filter((group) => group.items.length > 0);
});

const navSections = computed<NavSection[]>(() =>
  groups.value.map((group) => ({
    id: group.key,
    label: group.label,
    items: group.items.map((item) => ({
      id: `${group.key}-${item.path}-${item.query ?? 'base'}`,
      label: item.label,
      to: item.query ? `${item.path}?mode=${encodeURIComponent(item.query)}` : item.path,
    })),
  })),
);

const pageTitle = computed(() => {
  const key = route.meta.title;
  return typeof key === 'string' ? t(key) : t('app.name');
});

const demoMode = computed(() => Boolean(session.authenticated && demo.status.value?.enabled));

function isActive(item: NavItem): boolean {
  const path = item.to.split('?')[0] ?? item.to;
  if (path === '/workbench') {
    if (route.path !== '/workbench') return false;
    const mode = typeof route.query.mode === 'string' ? route.query.mode : '';
    const target = new URLSearchParams(item.to.split('?')[1] ?? '').get('mode') ?? '';
    return target ? mode === target : mode === '' || mode === 'ai';
  }
  return route.path === path || route.path.startsWith(`${path}/`);
}

function navigate(to: string): void {
  userMenuOpen.value = false;
  void router.push(to);
}

function exitDemo(): void {
  userMenuOpen.value = false;
  void router.push('/');
}

function toggleTheme(): void {
  toggle();
}

async function logout(): Promise<void> {
  userMenuOpen.value = false;
  await session.logout();
  await router.push('/');
}

watch(
  () => route.fullPath,
  () => {
    userMenuOpen.value = false;
  },
);

onMounted(async () => {
  if (!session.loaded) await session.bootstrap();
  if (session.authenticated) await demo.load();
});
</script>

<template>
  <SharedAppShell
    :nav-sections="navSections"
    :active-path="route.path"
    :is-item-active="isActive"
    :demo-mode="demoMode"
    :demo-title="t('demo.bannerTitle')"
    :demo-body="t('demo.bannerBody')"
    :demo-exit-label="t('app.demoExit')"
    demo-exit-href="/"
    :menu-aria-label="t('app.openMenu')"
    :close-menu-aria-label="t('app.closeMenu')"
    :skip-to-content-label="t('app.skipToContent')"
    :nav-aria-label="t('nav.workbench')"
    @navigate="navigate"
    @demo-exit="exitDemo"
  >
    <template #brand>
      <BrandLockup />
    </template>

    <template #header-center>
      <div class="rp-topbar__context">
        <span class="rp-topbar__title" data-test="topbar-title">{{ pageTitle }}</span>
      </div>
    </template>

    <template #header-actions>
      <AppButton
        class="rp-theme-toggle"
        variant="ghost"
        :aria-label="t('app.themeToggle')"
        :title="t('app.themeToggle')"
        test-id="theme-toggle"
        @click="toggleTheme"
      >
        <svg
          v-if="theme === 'dark'"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M13.4 9.8A5.8 5.8 0 0 1 6.2 2.6a5.8 5.8 0 1 0 7.2 7.2Z" />
        </svg>
        <svg
          v-else
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          stroke-width="1.4"
          stroke-linecap="round"
          aria-hidden="true"
        >
          <circle cx="8" cy="8" r="2.8" />
          <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1" />
        </svg>
      </AppButton>

      <RouterLink
        v-if="session.can('admin')"
        class="rp-button rp-button--ghost"
        to="/admin/tokens"
        data-test="topbar-tokens"
      >
        {{ t('nav.tokens') }}
      </RouterLink>
    </template>

    <template #header-user>
      <details
        class="rp-user-menu"
        data-test="user-menu"
        :open="userMenuOpen"
        @toggle="userMenuOpen = ($event.target as HTMLDetailsElement).open"
      >
        <summary class="rp-button rp-button--secondary">
          {{ session.user?.display_name || session.user?.email || t('app.account') }}
        </summary>
        <div class="rp-panel rp-stack" data-test="user-menu-panel">
          <div>
            <p class="rp-field__label">{{ t('app.tenant') }}</p>
            <p class="rp-text-sm">{{ session.tenant?.name ?? '—' }}</p>
          </div>
          <div>
            <p class="rp-field__label">{{ t('app.role') }}</p>
            <p class="rp-text-sm">
              {{ session.role ? t(`enums.role.${session.role}`) : '—' }}
            </p>
          </div>
          <AppButton variant="secondary" test-id="logout" @click="logout">
            {{ t('app.logout') }}
          </AppButton>
        </div>
      </details>
    </template>

    <slot />
  </SharedAppShell>
</template>
