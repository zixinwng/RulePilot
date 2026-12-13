import { demoAdapter } from './demo.js';
import { engineAdapter } from './elasticsearch.js';
import { assertEndpoint, restAdapter } from './rest-json.js';
import type { AdapterOptions, ConnectionTarget, SearchAdapter } from './types.js';

export function createAdapter(target: ConnectionTarget, options: AdapterOptions = {}): SearchAdapter {
  const fetchImpl = options.fetchImpl ?? fetch;
  switch (target.type) {
    case 'demo':
      return demoAdapter();
    case 'rest_json':
      return restAdapter({ ...target, endpoint: assertEndpoint(target.endpoint) }, fetchImpl);
    case 'elasticsearch':
    case 'opensearch':
      return engineAdapter({ ...target, endpoint: assertEndpoint(target.endpoint) }, fetchImpl);
    default:
      throw new Error(`Unsupported connector type: ${String((target as { type?: string }).type)}`);
  }
}

export * from './types.js';
export { DEMO_CATALOG } from './demo.js';
