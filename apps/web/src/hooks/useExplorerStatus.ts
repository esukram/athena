import type { ExplorerStatus } from '@athena/domain/explorer';

import { trpc } from '../utils/trpc';

/**
 * Whether Explorer is offered at all. `undefined` while loading; a failed
 * request counts as `off`, so nothing about Explorer shows up by accident.
 */
export function useExplorerStatus(): ExplorerStatus | undefined {
  const query = trpc.explorer.getStatus.useQuery();
  return query.isError ? 'off' : query.data;
}
