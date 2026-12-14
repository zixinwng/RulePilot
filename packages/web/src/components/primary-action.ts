import { inject, provide, type InjectionKey } from 'vue';

export interface PrimaryActionRegistry {
  claim(): boolean;
}

export const PRIMARY_ACTION_KEY: InjectionKey<PrimaryActionRegistry> = Symbol('rp-primary-action');

/**
 * A screen has at most one solid primary action. PageHeader owns the registry;
 * additional `primary` AppButtons are rendered as secondary and warned about in development.
 */
export function providePrimaryActionRegistry(): PrimaryActionRegistry {
  let claimed = false;
  const registry: PrimaryActionRegistry = {
    claim() {
      if (claimed) return false;
      claimed = true;
      return true;
    },
  };
  provide(PRIMARY_ACTION_KEY, registry);
  return registry;
}

export function claimPrimaryAction(): boolean {
  const registry = inject(PRIMARY_ACTION_KEY, null);
  if (!registry) return true;
  return registry.claim();
}
