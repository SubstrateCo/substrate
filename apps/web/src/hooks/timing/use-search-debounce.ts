import { hashKey } from "@tanstack/react-query";

import { useDebouncedValue } from "./use-debounced-value";

type Scope = string | readonly (string | boolean | undefined)[];
type Settled = { query: string; scope: string };

export function debouncedSearch(settled: Settled, query: string, scope: string) {
  return {
    query,
    pending: settled.scope !== scope || settled.query !== query,
  };
}

export function useSearchDebounce(query: string, scope: Scope) {
  const scopeKey = typeof scope === "string" ? `string:${scope}` : hashKey(scope);
  const settledQuery = useDebouncedValue(query, 200);
  const settledScope = useDebouncedValue(scopeKey, 200);
  return debouncedSearch({ query: settledQuery, scope: settledScope }, query, scopeKey);
}
