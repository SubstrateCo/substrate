import { useState } from "react";

/**
 * Pull to refresh that spins only while the person's own pull runs, not while a mutation or a live
 * hint refreshes the same query in the background.
 */
export function usePullRefresh<T>(refetch: () => Promise<T>) {
  const [refreshing, setRefreshing] = useState(false);
  return {
    refreshing,
    onRefresh: () => {
      setRefreshing(true);
      void refetch().finally(() => setRefreshing(false));
    },
  };
}
