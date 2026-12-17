import "@/components/test-support";
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { useMinWidth } = await import("./use-min-width");
const { useCoarsePointer } = await import("./use-coarse-pointer");

const realMatchMedia = globalThis.matchMedia;
afterEach(() => {
  globalThis.matchMedia = realMatchMedia;
});

class FakeMediaQueryList extends EventTarget implements MediaQueryList {
  matches = false;
  onchange = null;
  listeners = new Set<EventListenerOrEventListenerObject>();

  constructor(readonly media: string) {
    super();
  }

  override addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.add(listener);
    super.addEventListener(type, listener);
  }

  override removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
    this.listeners.delete(listener);
    super.removeEventListener(type, listener);
  }

  addListener() {}
  removeListener() {}

  change(matches: boolean) {
    this.matches = matches;
    this.dispatchEvent(new Event("change"));
  }
}

function fakeMatchMedia() {
  const lists = new Map<string, FakeMediaQueryList>();
  globalThis.matchMedia = (query) => {
    const list = new FakeMediaQueryList(query);
    lists.set(query, list);
    return list;
  };
  return lists;
}

test("width and pointer changes independently update a caller's combined condition", () => {
  const lists = fakeMatchMedia();
  const view = renderHook(() => {
    const narrow = !useMinWidth("md");
    const coarsePointer = useCoarsePointer();
    return { narrow, coarsePointer, phone: narrow && coarsePointer };
  });
  expect(view.result.current).toEqual({ narrow: true, coarsePointer: false, phone: false });

  const width = lists.get("(width >= 48rem)")!;
  const pointer = lists.get("(pointer: coarse)")!;
  act(() => pointer.change(true));
  expect(view.result.current).toEqual({ narrow: true, coarsePointer: true, phone: true });

  act(() => width.change(true));
  expect(view.result.current).toEqual({ narrow: false, coarsePointer: true, phone: false });

  act(() => pointer.change(false));
  expect(view.result.current).toEqual({ narrow: false, coarsePointer: false, phone: false });

  act(() => width.change(false));
  expect(view.result.current).toEqual({ narrow: true, coarsePointer: false, phone: false });
  view.unmount();
  expect(width.listeners.size).toBe(0);
  expect(pointer.listeners.size).toBe(0);
});

test("width-only callers share one subscription without reading pointer capabilities", () => {
  const lists = fakeMatchMedia();
  const first = renderHook(() => useMinWidth("sm"));
  const second = renderHook(() => useMinWidth("sm"));
  expect([...lists.keys()]).toEqual(["(width >= 40rem)"]);
  const width = lists.get("(width >= 40rem)")!;
  expect(width.listeners.size).toBe(1);

  act(() => width.change(true));
  expect(first.result.current).toBe(true);
  expect(second.result.current).toBe(true);

  first.unmount();
  expect(width.listeners.size).toBe(1);
  second.unmount();
  expect(width.listeners.size).toBe(0);
});
