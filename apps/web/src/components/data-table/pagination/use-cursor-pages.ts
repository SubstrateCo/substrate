import { useState } from "react";

import type { AppTablePagination } from "../app-table";
import type { PagerProps } from "./table-pagination";

type ServerTableOptions = Omit<
  Extract<AppTablePagination, { mode: "server" }>,
  "mode" | "pageIndex" | "hasNextPage" | "onPageChange"
>;

/**
 * Pages of a cursor API as page indexes. Page 0 has no cursor; each later page keeps the cursor
 * that loaded it, so "Previous page" goes back without a total count.
 *
 * Pass `resetKey` (such as a serialized scope/filter key) to automatically return to page 0
 * whenever filters or scope change.
 */
export function useCursorPages<TCursor>(resetKey?: string) {
  const [cursors, setCursors] = useState<TCursor[]>([]);
  const [previousKey, setPreviousKey] = useState(resetKey);
  if (resetKey !== undefined && resetKey !== previousKey) {
    setPreviousKey(resetKey);
    if (cursors.length) setCursors([]);
  }
  const activeCursors = resetKey !== undefined && resetKey !== previousKey ? [] : cursors;
  const pageIndex = activeCursors.length;
  const next = (cursor: TCursor) => setCursors((previous) => [...previous, cursor]);
  const previous = () => setCursors((current) => current.slice(0, -1));
  const reset = () => setCursors([]);
  const onPageChange = (nextCursor: TCursor | null | undefined) => (target: number) => {
    if (target < pageIndex) previous();
    else if (nextCursor) next(nextCursor);
  };

  return {
    cursor: activeCursors.at(-1),
    pageIndex,
    next,
    previous,
    reset,
    /** Builds `pagination` props for `<AppTable pagination={...} />`. */
    tablePagination(
      nextCursor: TCursor | null | undefined,
      options: ServerTableOptions,
    ): AppTablePagination {
      return {
        mode: "server",
        pageIndex,
        hasNextPage: Boolean(nextCursor),
        onPageChange: onPageChange(nextCursor),
        ...options,
      };
    },
    /** Builds props for `<Pager {...} />`, or `undefined` when only one page exists. */
    pager(
      name: string,
      nextCursor: TCursor | null | undefined,
      disabled = false,
    ): PagerProps | undefined {
      const hasNextPage = Boolean(nextCursor);
      if (pageIndex === 0 && !hasNextPage) return undefined;
      return {
        name,
        pageIndex,
        pageCount: -1,
        canPrevious: pageIndex > 0,
        canNext: hasNextPage,
        disabled,
        onPageChange: onPageChange(nextCursor),
      };
    },
  };
}

/**
 * Page-by-page navigation over an infinite query (`useInfiniteQuery`) that fetches the next page
 * on demand when advancing past loaded pages.
 */
export function useInfinitePager<TPage>(query: {
  data?: { pages: readonly TPage[] };
  hasNextPage: boolean;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  fetchNextPage: () => Promise<object>;
}) {
  const [pageIndex, setPageIndex] = useState(0);
  const pages = query.data?.pages ?? [];
  const activeIndex = Math.min(pageIndex, Math.max(0, pages.length - 1));
  const nextCached = activeIndex + 1 < pages.length;
  const canFetchNext = query.hasNextPage && !query.isFetching;
  const onPageChange = (target: number) => {
    if (target < activeIndex) {
      setPageIndex(Math.max(0, target));
      return;
    }
    if (nextCached) {
      setPageIndex(activeIndex + 1);
      return;
    }
    if (!canFetchNext) return;
    void query.fetchNextPage().then((result) => {
      if (!("isError" in result && result.isError)) setPageIndex(activeIndex + 1);
    });
  };
  return {
    pageIndex: activeIndex,
    pager(name: string): PagerProps | undefined {
      if (activeIndex === 0 && !nextCached && !query.hasNextPage) return undefined;
      return {
        name,
        pageIndex: activeIndex,
        pageCount: -1,
        canPrevious: activeIndex > 0,
        canNext: nextCached || canFetchNext,
        disabled: query.isFetchingNextPage,
        onPageChange,
      };
    },
  };
}
