import { useState } from 'react';

interface FreshQuery {
  isFetchedAfterMount: boolean;
  isSuccess: boolean;
}

/**
 * True once every query has got the server's answer after mounting, and from
 * then on. A form that starts from data must not start from an older cached
 * answer, and a failed refetch must not take the open form away.
 */
export function useLoadedFresh(queries: readonly FreshQuery[]): boolean {
  const [isLoaded, setIsLoaded] = useState(false);
  if (
    !isLoaded &&
    queries.every((query) => query.isFetchedAfterMount && query.isSuccess)
  ) {
    setIsLoaded(true);
  }
  return isLoaded;
}
