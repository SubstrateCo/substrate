import { needsYouRefetchMs } from "@/features/workspace/refresh";

/**
 * Hints refresh agent work. A view reads again without one only when the server says it changes
 * by time alone (`refreshInMs`), a little after that time.
 */
export function refreshWhenDue<T>(refreshInMs: (data: T) => number | null) {
  return (query: { state: { data: T | undefined; dataUpdatedAt: number } }) => {
    const { data, dataUpdatedAt } = query.state;
    return needsYouRefetchMs(Date.now(), {
      data: data === undefined ? undefined : { refreshInMs: refreshInMs(data) },
      dataUpdatedAt,
    });
  };
}
