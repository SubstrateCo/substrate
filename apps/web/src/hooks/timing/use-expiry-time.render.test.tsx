import "@/components/test-support";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";

const { useExpiryTime } = await import("./use-expiry-time");
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

test("a deadline received after it expired refreshes an idle expiry clock", () => {
  vi.useFakeTimers();
  const start = Date.now();
  const { result, rerender } = renderHook<number, Date[]>((expiries) => useExpiryTime(expiries), {
    initialProps: [],
  });
  act(() => {
    vi.advanceTimersByTime(200);
  });
  rerender([new Date(start + 150)]);
  expect(result.current).toBe(start + 200);
});

test("replacing or removing expiry deadlines cancels old timers without disabling the successor", () => {
  vi.useFakeTimers();
  const baseline = vi.getTimerCount();
  const start = Date.now();
  const { result, rerender, unmount } = renderHook((expiries: Date[]) => useExpiryTime(expiries), {
    initialProps: [new Date(start + 100)],
  });
  act(() => {
    vi.advanceTimersByTime(25);
  });
  rerender([new Date(start + 200)]);
  expect(vi.getTimerCount() - baseline).toBe(1);
  act(() => {
    vi.advanceTimersByTime(76);
  });
  expect(result.current).toBeLessThan(start + 200);
  act(() => {
    vi.advanceTimersByTime(100);
  });
  expect(result.current).toBe(start + 201);

  rerender([new Date(start + 400)]);
  rerender([]);
  expect(vi.getTimerCount()).toBe(baseline);
  act(() => {
    vi.advanceTimersByTime(300);
  });
  rerender([new Date(start + 450)]);
  expect(result.current).toBe(start + 501);
  unmount();
  expect(vi.getTimerCount()).toBe(baseline);
});
