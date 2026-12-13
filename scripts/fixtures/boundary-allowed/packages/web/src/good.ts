import { createApiClient } from '@rulepilot/api-client';
import type { ActionName } from '@rulepilot/core/client';

export const client = createApiClient;
export type Name = ActionName;
