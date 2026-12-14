import { defineStore } from 'pinia';
import type { LoginInput, SetupInput } from '@rulepilot/api-client';
import { getApi, messageOf } from '../api/index.js';
import type { MeResponse, Role, SessionTenant, SessionUser } from '../api/types.js';

export type Ability = 'editRules' | 'approve' | 'blocklist' | 'admin' | 'audit';

const ABILITIES: Record<Ability, Role[]> = {
  editRules: ['tenant_admin', 'approver', 'operator'],
  approve: ['tenant_admin', 'approver'],
  blocklist: ['tenant_admin', 'safety_operator'],
  admin: ['tenant_admin'],
  audit: ['tenant_admin', 'approver', 'safety_operator'],
};

interface SessionState {
  loaded: boolean;
  authenticated: boolean;
  loading: boolean;
  user: SessionUser | null;
  tenant: SessionTenant | null;
  role: Role | null;
  error: string | null;
}

export const useSessionStore = defineStore('session', {
  state: (): SessionState => ({
    loaded: false,
    authenticated: false,
    loading: false,
    user: null,
    tenant: null,
    role: null,
    error: null,
  }),
  actions: {
    apply(me: MeResponse): void {
      this.user = me.user;
      this.tenant = me.tenant;
      this.role = me.role;
      this.authenticated = true;
      this.loaded = true;
      this.error = null;
    },
    async bootstrap(): Promise<void> {
      if (this.loaded) return;
      this.loading = true;
      try {
        const me = (await getApi().me()) as MeResponse;
        this.apply(me);
      } catch (error) {
        this.authenticated = false;
        this.user = null;
        this.tenant = null;
        this.role = null;
        this.loaded = true;
        this.error = messageOf(error);
      } finally {
        this.loading = false;
      }
    },
    async login(input: LoginInput): Promise<void> {
      this.loading = true;
      this.error = null;
      try {
        const me = (await getApi().login(input)) as MeResponse;
        this.apply(me);
      } catch (error) {
        this.error = messageOf(error);
        throw error;
      } finally {
        this.loading = false;
      }
    },
    async setup(input: SetupInput): Promise<void> {
      this.loading = true;
      this.error = null;
      try {
        const me = (await getApi().setup(input)) as MeResponse;
        this.apply(me);
      } catch (error) {
        this.error = messageOf(error);
        throw error;
      } finally {
        this.loading = false;
      }
    },
    async refresh(): Promise<void> {
      this.loading = true;
      this.error = null;
      try {
        const me = (await getApi().me()) as MeResponse;
        this.apply(me);
      } catch (error) {
        this.error = messageOf(error);
        throw error;
      } finally {
        this.loading = false;
      }
    },
    async logout(): Promise<void> {      try {
        await getApi().logout();
      } catch {
        // Best effort: clear local state even if the session already expired.
      }
      this.authenticated = false;
      this.user = null;
      this.tenant = null;
      this.role = null;
      this.loaded = true;
    },
    can(ability: Ability): boolean {
      return this.role ? ABILITIES[ability].includes(this.role) : false;
    },
    hasRole(roles: Role[]): boolean {
      return this.role ? roles.includes(this.role) : false;
    },
  },
});
