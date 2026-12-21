import { renderCounter } from "@/components/test-support";
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { afterEach, expect, test, vi } from "bun:test";

const { useNow } = await import("./use-now");
const { useChangeClock } = await import("./use-change-clock");

function visibility(value: DocumentVisibilityState) {
  Object.defineProperty(document, "visibilityState", { configurable: true, value });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function Clock({ interval }: { interval: number }) {
  const now = useNow(true, interval);
  return <span>{now}</span>;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  Reflect.deleteProperty(document, "visibilityState");
});

test("hidden calendar changes schedule no timers and resume at the next event end", () => {
  vi.useFakeTimers();
  const baseline = vi.getTimerCount();
  const { result, rerender } = renderHook((times: number[]) => useChangeClock(times), {
    initialProps: [Date.now() + 1000],
  });
  const start = result.current.now;
  rerender([start + 1000]);
  visibility("hidden");
  advance(1000);
  expect(result.current.now).toBe(start);
  rerender([start + 2000, start + 4000]);
  advance(2000);
  expect(result.current.now).toBe(start);
  expect(vi.getTimerCount()).toBe(baseline);
  visibility("visible");
  expect(result.current.now).toBe(start + 3000);
  advance(1000);
  expect(result.current.now).toBe(start + 4000);
});

test("changing calendar deadlines renders once and replaces the next wakeup", () => {
  vi.useFakeTimers();
  const baseline = vi.getTimerCount();
  const renders = renderCounter();
  const start = Date.now();
  const { result, rerender } = renderHook(
    (times: number[]) => {
      renders.hit("calendar");
      return useChangeClock(times);
    },
    { initialProps: [start + 1000] },
  );
  renders.reset();
  rerender([start + 2000]);
  expect(renders.total()).toBe(1);
  expect(vi.getTimerCount() - baseline).toBe(1);
  advance(1000);
  expect(result.current.now).toBe(start);
  advance(1000);
  expect(result.current.now).toBe(start + 2000);
});

test("a paused countdown catches up when it rejoins a running clock", () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook((active: boolean) => [useNow(true), useNow(active)], {
    initialProps: false,
  });
  const initial = Date.now();
  advance(3000);
  expect(result.current).toEqual([initial + 3000, initial]);
  rerender(true);
  expect(result.current).toEqual([initial + 3000, initial + 3000]);
});

test("50 countdowns share one timer, pause in the tray and catch up together on restore", () => {
  vi.useFakeTimers();
  const baseline = vi.getTimerCount();
  const clocks = Array.from({ length: 50 }, (_, i) => <Clock key={i} interval={1000} />);
  const view = render(
    <>
      {clocks}
      <Clock interval={60_000} />
    </>,
  );
  expect(vi.getTimerCount() - baseline).toBe(2);
  const initial = Date.now();
  advance(1000);
  expect(view.getAllByText(String(initial + 1000))).toHaveLength(50);
  expect(view.getByText(String(initial))).toBeDefined();
  visibility("hidden");
  advance(120_000);
  expect(vi.getTimerCount()).toBe(baseline);
  expect(view.getAllByText(String(initial + 1000))).toHaveLength(50);
  visibility("visible");
  expect(view.getAllByText(String(Date.now()))).toHaveLength(51);
  view.rerender(clocks);
  advance(50);
  expect(vi.getTimerCount() - baseline).toBe(1);
  view.unmount();
  advance(50);
  expect(vi.getTimerCount()).toBe(baseline);
});
