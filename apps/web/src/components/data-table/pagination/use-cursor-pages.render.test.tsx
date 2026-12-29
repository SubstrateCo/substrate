import "@/components/test-support";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { useInfinitePager } = await import("./use-cursor-pages");
afterEach(cleanup);

test("a refresh allows navigation through cached pages without starting another fetch", () => {
  const query = {
    data: { pages: ["first", "second"] },
    hasNextPage: true,
    isFetching: true,
    isFetchingNextPage: false,
    fetchNextPage: mock(async () => ({})),
  };
  const { result, rerender } = renderHook(() => useInfinitePager(query).pager("Activity"));
  act(() => result.current!.onPageChange(1));
  expect(result.current!.pageIndex).toBe(1);
  expect(result.current!.canNext).toBe(false);
  result.current!.onPageChange(2);
  expect(query.fetchNextPage).not.toHaveBeenCalled();

  query.isFetching = false;
  rerender();
  expect(result.current!.canNext).toBe(true);
});
