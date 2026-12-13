import { createApiClient } from '@rulepilot/api-client';
import { defineComponent, h } from 'vue';

const client = createApiClient({ baseUrl: import.meta.env?.VITE_API_BASE_URL ?? '' });

export const App = defineComponent({
  name: 'RulePilotApp',
  setup() {
    return () =>
      h('main', { class: 'app-shell' }, [
        h('h1', 'RulePilot'),
        h('p', 'Search intervention control plane — scaffolding ready for the 9-page console.'),
        h('p', { class: 'status' }, `API client: ${typeof client.action === 'function' ? 'connected' : 'offline'}`),
      ]);
  },
});

