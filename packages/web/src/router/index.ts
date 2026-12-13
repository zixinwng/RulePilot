import {
  createRouter,
  createWebHistory,
  type RouteRecordRaw,
  type RouterHistory,
} from 'vue-router';
import { useSessionStore } from '../stores/session.js';
import type { Role } from '../api/types.js';

const ALL_ROLES: Role[] = ['tenant_admin', 'approver', 'safety_operator', 'operator', 'viewer'];
const ADMIN: Role[] = ['tenant_admin'];

export const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/workbench' },
  {
    path: '/login',
    name: 'login',
    component: () => import('../pages/LoginPage.vue'),
    meta: { public: true },
  },
  {
    path: '/forbidden',
    name: 'forbidden',
    component: () => import('../pages/ForbiddenPage.vue'),
  },
  {
    path: '/workbench',
    name: 'workbench',
    component: () => import('../pages/WorkbenchPage.vue'),
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/rulesets',
    name: 'rulesets',
    component: () => import('../pages/RulesetsPage.vue'),
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/rulesets/:id',
    name: 'ruleset-detail',
    component: () => import('../pages/RulesetDetailPage.vue'),
    props: true,
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/blocklist',
    name: 'blocklist',
    component: () => import('../pages/BlocklistPage.vue'),
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/gates',
    name: 'gates',
    component: () => import('../pages/GatesPage.vue'),
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/approvals',
    name: 'approvals',
    component: () => import('../pages/ApprovalsPage.vue'),
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/releases',
    name: 'releases',
    component: () => import('../pages/ReleasesPage.vue'),
    meta: { roles: ALL_ROLES },
  },
  {
    path: '/admin/connectors',
    name: 'connectors',
    component: () => import('../pages/admin/ConnectorsPage.vue'),
    meta: { roles: ADMIN },
  },
  {
    path: '/admin/integrations',
    name: 'integrations',
    component: () => import('../pages/admin/IntegrationsPage.vue'),
    meta: { roles: ADMIN },
  },
  {
    path: '/admin/tokens',
    name: 'tokens',
    component: () => import('../pages/admin/TokensPage.vue'),
    meta: { roles: ADMIN },
  },
  {
    path: '/admin/audit',
    name: 'audit',
    component: () => import('../pages/admin/AuditPage.vue'),
    meta: { roles: ['tenant_admin', 'approver', 'safety_operator'] },
  },
];

export function createAppRouter(history: RouterHistory = createWebHistory()) {
  const router = createRouter({ history, routes });
  router.beforeEach(async (to) => {
    const session = useSessionStore();
    if (to.meta.public) return true;
    if (!session.loaded) await session.bootstrap();
    if (!session.authenticated) {
      return { name: 'login', query: { redirect: to.fullPath } };
    }
    const roles = to.meta.roles as Role[] | undefined;
    if (roles && (!session.role || !roles.includes(session.role))) {
      return { name: 'forbidden' };
    }
    return true;
  });
  return router;
}
