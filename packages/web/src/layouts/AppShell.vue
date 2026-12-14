<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useI18n } from 'vue-i18n';
import { useSessionStore } from '../stores/session.js';
import { useTheme } from '../composables/theme.js';
import { useViewport } from '../composables/viewport.js';
import { useDemoStatus } from '../composables/demo.js';
import AppButton from '../components/AppButton.vue';
import BrandLockup from '../components/BrandLockup.vue';

interface NavItem {
  path: string;
  query?: string;
  label: string;
  icon: string;
  admin?: boolean;
  audit?: boolean;
}

interface NavGroup {
  key: string;
  label: string;
  items: NavItem[];
}

const session = useSessionStore();
const route = useRoute();
const router = useRouter();
const { t } = useI18n();
const { theme, toggle } = useTheme();
const { viewport } = useViewport();
const demo = useDemoStatus();
const drawerOpen = ref(false);
const userMenuOpen = ref(false);
const drawerRef = ref<HTMLElement | null>(null);
const collapsed = ref(readCollapsed());

function readCollapsed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.sessionStorage.getItem('rp-sidebar') === 'collapsed';
  } catch {
    return false;
  }
}

function toggleCollapsed(): void {
  collapsed.value = !collapsed.value;
  try {
    window.sessionStorage.setItem('rp-sidebar', collapsed.value ? 'collapsed' : 'expanded');
  } catch {
    // Session storage is optional; the in-memory state still toggles the rail.
  }
}

const groups = computed<NavGroup[]>(() => {
  const all: NavGroup[] = [
    {
      key: 'run',
      label: t('nav.groups.run'),
      items: [
        { path: '/workbench', label: t('nav.workbench'), icon: 'W', query: undefined },
        { path: '/rulesets', label: t('nav.rulesets'), icon: 'R' },
        { path: '/gates', label: t('nav.gates'), icon: 'G' },
        { path: '/approvals', label: t('nav.approvals'), icon: 'A' },
        { path: '/releases', label: t('nav.releases'), icon: 'V' },
      ],
    },
    {
      key: 'assets',
      label: t('nav.groups.assets'),
      items: [
        { path: '/admin/connectors', label: t('nav.connectors'), icon: 'C', admin: true },
        { path: '/blocklist', label: t('nav.blocklist'), icon: 'B' },
      ],
    },
    {
      key: 'ai',
      label: t('nav.groups.ai'),
      items: [
        { path: '/workbench', query: 'suggestions', label: t('nav.aiSuggestions'), icon: 'AI' },
        { path: '/workbench', query: 'autopilot', label: t('nav.autopilot'), icon: 'AP' },
      ],
    },
    {
      key: 'settings',
      label: t('nav.groups.settings'),
      items: [
        { path: '/admin/integrations', label: t('nav.integrations'), icon: 'I', admin: true },
        { path: '/admin/tokens', label: t('nav.tokens'), icon: 'T', admin: true },
        { path: '/admin/audit', label: t('nav.audit'), icon: 'A', audit: true },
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

const pageTitle = computed(() => {
  const key = route.meta.title;
  return typeof key === 'string' ? t(key) : t('app.name');
});

const isRail = computed(() => viewport.value === 'tablet' || collapsed.value);
const showDrawerTrigger = computed(() => viewport.value !== 'desktop');

function isActive(item: NavItem): boolean {
  if (item.path === '/workbench') {
    if (route.path !== '/workbench') return false;
    const mode = typeof route.query.mode === 'string' ? route.query.mode : '';
    return item.query ? mode === item.query : mode === '' || mode === 'ai';
  }
  return route.path === item.path || route.path.startsWith(`${item.path}/`);
}

function closeDrawer(): void {
  drawerOpen.value = false;
}

async function openDrawer(): Promise<void> {
  drawerOpen.value = true;
  await nextTick();
  drawerRef.value?.querySelector<HTMLElement>('a, button')?.focus();
}

function onKeydown(event: KeyboardEvent): void {
  if (!drawerOpen.value) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeDrawer();
    return;
  }
  if (event.key !== 'Tab') return;
  const focusable = drawerRef.value?.querySelectorAll<HTMLElement>(
    'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])',
  );
  if (!focusable || focusable.length === 0) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (event.shiftKey && active === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && active === last) {
    event.preventDefault();
    first.focus();
  }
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
    drawerOpen.value = false;
    userMenuOpen.value = false;
  },
);

onMounted(async () => {
  if (!session.loaded) await session.bootstrap();
  if (session.authenticated) await demo.load();
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});

watch(drawerOpen, (open) => {
  if (open) window.addEventListener('keydown', onKeydown);
  else window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="rp-shell" :data-viewport="viewport">
    <a class="rp-skip-link" href="#main-content">{{ t('app.skipToContent') }}</a>
    <header class="rp-topbar" data-test="app-topbar">
      <AppButton
        v-if="showDrawerTrigger"
        variant="ghost"
        :aria-label="t('app.openMenu')"
        :aria-expanded="drawerOpen"
        test-id="nav-drawer-trigger"
        @click="drawerOpen ? closeDrawer() : openDrawer()"
      >
        <span aria-hidden="true">≡</span>
      </AppButton>

      <BrandLockup />

      <div class="rp-topbar__context">
        <span class="rp-topbar__title" data-test="topbar-title">{{ pageTitle }}</span>
      </div>

      <div class="rp-topbar__actions">
        <AppButton
          variant="ghost"
          :aria-label="t('app.themeToggle')"
          :title="t('app.themeToggle')"
          test-id="theme-toggle"
          @click="toggleTheme"
        >
          <span aria-hidden="true">{{ theme === 'dark' ? '☾' : '☀' }}</span>
        </AppButton>

        <RouterLink
          v-if="session.can('admin')"
          class="rp-button rp-button--ghost"
          to="/admin/tokens"
          data-test="topbar-tokens"
        >
          {{ t('nav.tokens') }}
        </RouterLink>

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
      </div>
    </header>

    <div
      v-if="session.authenticated && demo.status.value?.enabled"
      class="rp-banner"
      data-test="demo-banner"
      role="status"
    >
      <span class="rp-banner__title">{{ t('demo.bannerTitle') }}</span>
      <span>{{ t('demo.bannerBody') }}</span>
      <div class="rp-banner__actions">
        <RouterLink class="rp-button rp-button--ghost" to="/">{{ t('app.demoExit') }}</RouterLink>
      </div>
    </div>

    <div class="rp-shell__body" :inert="drawerOpen || undefined">
      <aside
        v-if="viewport === 'desktop'"
        class="rp-sidebar"
        :class="{ 'rp-sidebar--rail': isRail }"
        data-test="app-sidebar"
        :aria-label="t('nav.workbench')"
      >
        <nav
          v-for="group in groups"
          :key="group.key"
          class="rp-sidebar__group"
          :data-test="`nav-group-${group.key}`"
        >
          <span class="rp-sidebar__group-label">{{ group.label }}</span>
          <RouterLink
            v-for="item in group.items"
            :key="`${item.path}-${item.query ?? ''}`"
            class="rp-nav-item"
            :class="{ 'is-active': isActive(item) }"
            :to="{ path: item.path, query: item.query ? { mode: item.query } : undefined }"
            :title="item.label"
          >
            <span class="rp-nav-item__icon" aria-hidden="true">{{ item.icon }}</span>
            <span class="rp-nav-item__label">{{ item.label }}</span>
          </RouterLink>
        </nav>
        <div class="rp-sidebar__footer">
          <AppButton variant="ghost" size="sm" test-id="sidebar-collapse" @click="toggleCollapsed">
            {{ collapsed ? t('app.expandSidebar') : t('app.collapseSidebar') }}
          </AppButton>
        </div>
      </aside>

      <aside
        v-else-if="viewport === 'tablet'"
        class="rp-sidebar rp-sidebar--rail"
        data-test="app-sidebar"
        :aria-label="t('nav.workbench')"
      >
        <nav
          v-for="group in groups"
          :key="group.key"
          class="rp-sidebar__group"
          :data-test="`nav-group-${group.key}`"
        >
          <span class="rp-sidebar__group-label" aria-hidden="true">{{ group.label.slice(0, 1) }}</span>
          <RouterLink
            v-for="item in group.items"
            :key="`${item.path}-${item.query ?? ''}`"
            class="rp-nav-item"
            :class="{ 'is-active': isActive(item) }"
            :to="{ path: item.path, query: item.query ? { mode: item.query } : undefined }"
            :title="item.label"
            :aria-label="item.label"
          >
            <span class="rp-nav-item__icon" aria-hidden="true">{{ item.icon }}</span>
          </RouterLink>
        </nav>
      </aside>

      <main id="main-content" class="rp-main">
        <div class="rp-main__inner">
          <slot />
        </div>
      </main>
    </div>

    <div v-if="drawerOpen" class="rp-drawer-backdrop" data-test="nav-drawer" @click.self="closeDrawer">
      <aside
        ref="drawerRef"
        class="rp-drawer"
        role="dialog"
        aria-modal="true"
        :aria-label="t('app.openMenu')"
        data-test="nav-drawer-panel"
      >
        <div class="rp-drawer__head">
          <BrandLockup />
          <AppButton
            variant="ghost"
            :aria-label="t('app.closeMenu')"
            test-id="nav-drawer-close"
            @click="closeDrawer"
          >
            <span aria-hidden="true">✕</span>
          </AppButton>
        </div>
        <div class="rp-drawer__body">
          <nav
            v-for="group in groups"
            :key="group.key"
            class="rp-sidebar__group"
            :data-test="`drawer-group-${group.key}`"
          >
            <span class="rp-sidebar__group-label">{{ group.label }}</span>
            <RouterLink
              v-for="item in group.items"
              :key="`${item.path}-${item.query ?? ''}`"
              class="rp-nav-item"
              :class="{ 'is-active': isActive(item) }"
              :to="{ path: item.path, query: item.query ? { mode: item.query } : undefined }"
              @click="closeDrawer"
            >
              <span class="rp-nav-item__label">{{ item.label }}</span>
            </RouterLink>
          </nav>
        </div>
      </aside>
    </div>
  </div>
</template>
