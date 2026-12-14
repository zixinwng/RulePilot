import { ref } from 'vue';
import type { DemoStatus } from '@rulepilot/api-client';
import { getApi } from '../api/index.js';

/**
 * Demo availability is public and optional: a missing endpoint simply means no demo entry.
 */
export function useDemoStatus() {
  const status = ref<DemoStatus | null>(null);
  const loading = ref(false);
  const failed = ref(false);

  async function load(): Promise<void> {
    loading.value = true;
    failed.value = false;
    try {
      const api = getApi() as { demo?: { status?: () => Promise<DemoStatus> } };
      if (!api.demo?.status) {
        status.value = { enabled: false };
        return;
      }
      status.value = await api.demo.status();
    } catch {
      status.value = { enabled: false };
      failed.value = true;
    } finally {
      loading.value = false;
    }
  }

  return { status, loading, failed, load };
}
