import "@/components/test-support";
import { renderHook } from "@testing-library/react";
import { afterEach, expect, mock, test } from "bun:test";

const { useVisibilityReport } = await import("./use-visibility-report");
const realObserver = globalThis.IntersectionObserver;

afterEach(() => {
  globalThis.IntersectionObserver = realObserver;
});

function observers() {
  const created: FakeObserver[] = [];
  class FakeObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = "0px";
    readonly scrollMargin = "0px";
    readonly delay = 0;
    readonly trackVisibility = false;
    readonly thresholds: number[];
    readonly threshold: IntersectionObserverInit["threshold"];
    target: Element | undefined;
    disconnected = false;
    constructor(
      readonly callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit,
    ) {
      this.threshold = options?.threshold;
      this.thresholds = Array.isArray(this.threshold) ? this.threshold : [this.threshold ?? 0];
      created.push(this);
    }
    observe(target: Element) {
      this.target = target;
    }
    disconnect() {
      this.disconnected = true;
    }
    unobserve(target: Element) {
      if (this.target === target) this.target = undefined;
    }
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
    report(isIntersecting: boolean, intersectionRatio: number) {
      if (!this.target) throw new Error("No target is observed.");
      const bounds = this.target.getBoundingClientRect();
      this.callback(
        [
          {
            isIntersecting,
            intersectionRatio,
            target: this.target,
            time: 0,
            boundingClientRect: bounds,
            intersectionRect: bounds,
            rootBounds: null,
          },
        ],
        this,
      );
    }
  }
  globalThis.IntersectionObserver = FakeObserver;
  return created;
}

for (const threshold of [0, 1]) {
  test(`threshold ${threshold} ${threshold ? "requires full visibility" : "accepts partial visibility"} and clears the old identity`, () => {
    const created = observers();
    const element = document.createElement("div");
    const target = document.createElement("span");
    element.append(target);
    const ref = { current: element };
    const onChange = mock((_id: string, _element: Element, _visible: boolean) => {});
    const view = renderHook(
      ({ id }) =>
        useVisibilityReport(ref, id, onChange, {
          threshold,
          target: (container) => container.firstElementChild ?? undefined,
        }),
      { initialProps: { id: "old" } },
    );
    try {
      const old = created[0]!;
      expect(old.target).toBe(target);
      expect(old.threshold).toBe(threshold);
      old.report(true, 0.5);
      expect(onChange).toHaveBeenLastCalledWith("old", element, threshold === 0);
      old.report(true, 1);
      expect(onChange).toHaveBeenLastCalledWith("old", element, true);
      old.report(false, 1);
      expect(onChange).toHaveBeenLastCalledWith("old", element, false);
      old.report(true, 1);
      onChange.mockClear();

      view.rerender({ id: "new" });
      expect(old.disconnected).toBe(true);
      expect(onChange.mock.calls).toEqual([["old", element, false]]);
      const current = created[1]!;
      current.report(true, 1);
      expect(onChange).toHaveBeenLastCalledWith("new", element, true);
      view.unmount();
      expect(current.disconnected).toBe(true);
      expect(onChange).toHaveBeenLastCalledWith("new", element, false);
    } finally {
      view.unmount();
    }
  });
}

test("a missing element or selected target does not observe or report visibility", () => {
  const created = observers();
  const onChange = mock(() => {});
  const missingElement = renderHook(() =>
    useVisibilityReport({ current: null }, "missing-element", onChange),
  );
  const missingTarget = renderHook(() =>
    useVisibilityReport({ current: document.createElement("div") }, "missing-target", onChange, {
      target: () => undefined,
    }),
  );
  missingElement.unmount();
  missingTarget.unmount();
  expect(created).toHaveLength(0);
  expect(onChange).not.toHaveBeenCalled();
});
