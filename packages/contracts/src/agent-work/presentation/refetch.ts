/** How often agent work reads again while realtime hints cannot keep it current. */
const fallbackPollMs = 30_000;
/** Timers wrap a delay above 2^31 - 1 ms to 0; a later read computes the rest of the wait. */
const maxRefetchMs = 6 * 60 * 60_000;

/**
 * While realtime is not `live`, agent work polls. While it is, hints refresh agent work, and a view
 * reads again only when the server says it changes by time alone, a little after that time, and
 * at the latest after `maxRefetchMs`.
 */
export function agentWorkRefetch<T>(live: boolean, refreshInMs: (data: T) => number | null) {
  return (query: { state: { data: T | undefined; dataUpdatedAt: number } }) => {
    if (!live) return fallbackPollMs;
    const { data, dataUpdatedAt } = query.state;
    const due = data === undefined ? null : refreshInMs(data);
    if (due === null) return false;
    return Math.min(maxRefetchMs, Math.max(1_000, dataUpdatedAt + due + 1_000 - Date.now()));
  };
}
