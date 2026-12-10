import type { Query } from "@tanstack/react-query";

// Fast patches read outside Query.fetch, so fetchStatus alone cannot prove the snapshot is settled.
const pending = new WeakMap<object, number>();

export function hasHistoryPatch<T>(query: Query<T>) {
  return (pending.get(query) ?? 0) > 0;
}

export function startHistoryPatch<T>(queries: Query<T>[]) {
  const unique = [...new Set(queries)];
  for (const query of unique) pending.set(query, (pending.get(query) ?? 0) + 1);
  return () => {
    for (const query of unique) {
      const remaining = (pending.get(query) ?? 1) - 1;
      if (remaining) pending.set(query, remaining);
      else pending.delete(query);
    }
  };
}
