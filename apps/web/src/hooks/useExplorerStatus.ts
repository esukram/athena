import { trpc } from '../utils/trpc';

/**
 * Whether Explorer is offered. The server may still be checking its key after
 * a start, and may find it rejected later, so an open page asks again until the
 * answer is final. A failed request counts as `off`, so nothing about Explorer
 * shows up by accident.
 */
export function useExplorerStatus() {
  const query = trpc.explorer.getStatus.useQuery(undefined, {
    refetchInterval: ({ state }) =>
      state.data === 'checking'
        ? 1_000
        : state.data === 'paused'
          ? 60_000
          : false,
  });
  const status = query.isError ? 'off' : (query.data ?? 'checking');
  return {
    status,
    isAvailable: status === 'paused' || status === 'ready',
  };
}
