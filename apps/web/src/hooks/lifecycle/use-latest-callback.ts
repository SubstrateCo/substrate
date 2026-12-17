import { useCallback, useLayoutEffect, useRef } from "react";

/**
 * A function with a stable identity that always calls the latest `callback`. Pass it to memoised
 * list rows: a handler rebuilt on each list render would re-render every row.
 */
export function useLatestCallback<Args extends unknown[], Result>(
  callback: (...args: Args) => Result,
) {
  const latest = useRef(callback);
  useLayoutEffect(() => {
    latest.current = callback;
  });
  return useCallback((...args: Args) => latest.current(...args), []);
}
