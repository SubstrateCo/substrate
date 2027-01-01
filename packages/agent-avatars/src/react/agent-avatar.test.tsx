import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";

import { AVAILABLE_BODIES } from "../config/presets.ts";
import { acquirePageSignals, pageSignals } from "../runtime/page-signals.ts";
import { AgentAvatar } from "./agent-avatar.tsx";
import { readLook } from "./look.ts";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, test } from "bun:test";

test("each avatar draws the outline on its body and starts with only four SVG descendants", () => {
  for (const body of AVAILABLE_BODIES) {
    const parts: string[] = [];
    new HTMLRewriter()
      .on("svg *", {
        element(node) {
          parts.push(node.getAttribute("data-part") ?? "");
          if (node.getAttribute("data-part") === "body")
            expect(node.getAttribute("vector-effect")).toBe("non-scaling-stroke");
        },
      })
      .transform(renderToStaticMarkup(<AgentAvatar body={body} />));
    expect(parts).toContain("body");
    expect(parts.filter((part) => part === "eye")).toHaveLength(2);
    expect(parts).not.toContain("particle");
    expect(parts.length).toBeLessThanOrEqual(4);
  }
});

test("shares one reduced-motion listener across mounted avatars and removes it on unmount", async () => {
  GlobalRegistrator.register();
  let reduced = false;
  let adds = 0;
  let removes = 0;
  let active = 0;
  const target = new EventTarget();
  const mql = {
    get matches() {
      return reduced;
    },
    media: "(prefers-reduced-motion: reduce)",
    addEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === "change") {
        adds++;
        active++;
      }
      target.addEventListener(type, listener);
    },
    removeEventListener(type: string, listener: EventListenerOrEventListenerObject) {
      if (type === "change") {
        removes++;
        active--;
      }
      target.removeEventListener(type, listener);
    },
  };
  Object.defineProperty(window, "matchMedia", { value: () => mql, configurable: true });
  let intersect: (target: Element) => void;
  class Observer {
    constructor(
      report: (entries: Pick<IntersectionObserverEntry, "target" | "isIntersecting">[]) => void,
    ) {
      intersect = (target) => report([{ target, isIntersecting: true }]);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Object.assign(globalThis, { IntersectionObserver: Observer });
  Object.defineProperty(document, "hidden", { get: () => false, configurable: true });
  document.hasFocus = () => true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    flushSync(() => root.render(Array.from({ length: 20 }, (_, i) => <AgentAvatar key={i} />)));
    expect(adds).toBe(1);
    expect(active).toBe(1);
    const svgs = host.querySelectorAll("svg");
    for (const svg of svgs) intersect!(svg);
    expect(host.querySelectorAll("[data-avatar-running]")).toHaveLength(20);

    reduced = true;
    flushSync(() => {
      target.dispatchEvent(new Event("change"));
    });
    expect(host.querySelectorAll("[data-avatar-running]")).toHaveLength(0);
  } finally {
    root.unmount();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await GlobalRegistrator.unregister();
  }
  expect(removes).toBe(1);
  expect(active).toBe(0);
});

test("readLook skips SVG layout reads without a target and shares target rect reads per rAF tick", async () => {
  GlobalRegistrator.register();
  const release = acquirePageSignals();
  try {
    const svgs = Array.from({ length: 20 }, () =>
      document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    );
    let svgRects = 0;
    for (const svg of svgs) {
      svg.getBoundingClientRect = () => {
        svgRects++;
        return {
          left: 0,
          top: 0,
          width: 32,
          height: 32,
          right: 32,
          bottom: 32,
          x: 0,
          y: 0,
          toJSON() {},
        };
      };
    }

    for (const svg of svgs) {
      expect(
        readLook(svg, { lookAt: null, followPointer: true, followFocus: true }, 100),
      ).toBeNull();
    }
    expect(svgRects).toBe(0);

    const input = document.createElement("input");
    document.body.append(input);
    let targetRects = 0;
    let targetLeft = 200;
    input.getBoundingClientRect = () => {
      targetRects++;
      return {
        left: targetLeft,
        top: 100,
        width: 100,
        height: 20,
        right: targetLeft + 100,
        bottom: 120,
        x: targetLeft,
        y: 100,
        toJSON() {},
      };
    };
    input.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));

    const out = { x: 0, y: 0 };
    for (const svg of svgs) {
      const point = readLook(
        svg,
        { lookAt: null, followPointer: false, followFocus: true },
        100,
        out,
      );
      expect(point).toBe(out);
      expect(point!.x).toBeGreaterThan(0);
    }
    expect(targetRects).toBe(1);
    expect(svgRects).toBe(20);

    // Next rAF timestamp refreshes the cached target rect.
    targetLeft = 400;
    readLook(svgs[0]!, { lookAt: null, followPointer: false, followFocus: true }, 116, out);
    expect(targetRects).toBe(2);

    // Pointer moves reuse the same signal point object instead of allocating per move.
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 10, clientY: 20 }));
    const firstPointer = pageSignals().pointer;
    window.dispatchEvent(new PointerEvent("pointermove", { clientX: 40, clientY: 50 }));
    expect(pageSignals().pointer).toBe(firstPointer);
    expect(pageSignals().pointer).toEqual({ x: 40, y: 50 });
  } finally {
    release();
    await GlobalRegistrator.unregister();
  }
});
