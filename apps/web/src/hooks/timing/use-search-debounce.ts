import { useDebouncedValue } from "./use-debounced-value";

type Settled = { query: string; scope: string };

export function debouncedSearch(settled: Settled | null, query: string, scope: string) {
  return {
    query,
    pending: settled?.scope !== scope || settled.query !== query,
  };
}

export function useSearchDebounce(query: string, scope: string) {
  const settledQuery = useDebouncedValue(query, 200);
  const settledScope = useDebouncedValue(scope, 200);
  return debouncedSearch({ query: settledQuery, scope: settledScope }, query, scope);
}
