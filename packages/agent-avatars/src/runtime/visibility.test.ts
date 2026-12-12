import { observeVisibility } from "./visibility.ts";
import { expect, test } from "bun:test";

test("zero avatars animate in a blurred window; only intersecting avatars resume", () => {
  let focused = true;
  const window = new EventTarget();
  const document = Object.assign(new EventTarget(), { hidden: false, hasFocus: () => focused });
  let intersect: (target: Element, isIntersecting: boolean) => void;
  class Observer {
    constructor(
      report: (entries: Pick<IntersectionObserverEntry, "target" | "isIntersecting">[]) => void,
    ) {
      intersect = (target, isIntersecting) => report([{ target, isIntersecting }]);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.assign(globalThis, { window, document, IntersectionObserver: Observer });
  const running = new Set<Element>();
  // SAFETY: The fake observer and the visibility registry only use element identity.
  const avatars = Array.from({ length: 50 }, () => new EventTarget() as Element);
  const stop = avatars.map((element) =>
    observeVisibility(element, (active) => {
      if (active === "live") running.add(element);
      else running.delete(element);
    }),
  );
  try {
    for (const avatar of avatars) intersect!(avatar, true);
    expect(running.size).toBe(50);
    focused = false;
    window.dispatchEvent(new Event("blur"));
    expect(running.size).toBe(0);
    intersect!(avatars[0]!, false);
    intersect!(avatars[1]!, true);
    expect(running.size).toBe(0);
    focused = true;
    window.dispatchEvent(new Event("focus"));
    expect(running.size).toBe(49);
    document.hidden = true;
    document.dispatchEvent(new Event("visibilitychange"));
    expect(running.size).toBe(0);
  } finally {
    for (const unsubscribe of stop) unsubscribe();
    for (const key of ["window", "document", "IntersectionObserver"])
      Reflect.deleteProperty(globalThis, key);
  }
});
