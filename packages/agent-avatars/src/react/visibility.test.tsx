import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";

import { AvatarController } from "../motion/controller.ts";
import { frameStats } from "../runtime/ticker.ts";
import { AgentAvatar } from "./agent-avatar.tsx";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { expect, spyOn, test } from "bun:test";

test("tray startup and hidden updates cost zero pose renders; only visible faces resume", async () => {
  GlobalRegistrator.register();
  let hidden = true;
  let intersect: (target: Element) => void;
  Object.defineProperty(document, "hidden", { get: () => hidden });
  document.hasFocus = () => true;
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
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const still = spyOn(AvatarController.prototype, "still");
  const update = spyOn(AvatarController.prototype, "update");
  const render = (mood: "waiting" | "happy" | "love") =>
    flushSync(() =>
      root.render(Array.from({ length: 50 }, (_, i) => <AgentAvatar key={i} mood={mood} />)),
    );
  const show = (visible: boolean) => {
    hidden = !visible;
    document.dispatchEvent(new Event("visibilitychange"));
  };
  try {
    render("waiting");
    expect(host.querySelectorAll('[data-part="particle"]')).toHaveLength(0);
    intersect!(host.querySelector("svg")!);
    expect(still.mock.calls.length).toBe(0);
    expect(frameStats().running).toBe(0);
    show(true);
    expect(frameStats().running).toBe(1);
    expect(host.querySelectorAll("[data-avatar-running]")).toHaveLength(1);
    const eye = host.querySelector('[data-part="eye"]')!;
    const waiting = eye.getAttribute("d");
    expect(waiting).toBeTruthy();
    expect(host.querySelectorAll('[data-part="body"][d]')).toHaveLength(1);
    still.mockClear();
    update.mockClear();
    show(false);
    expect(frameStats().running).toBe(0);
    expect(host.querySelectorAll("[data-avatar-running]")).toHaveLength(0);
    render("happy");
    expect(still.mock.calls.length).toBe(0);
    expect(update.mock.calls.length).toBe(0);
    show(true);
    expect(eye.getAttribute("d")).not.toBe(waiting);
    expect(frameStats().running).toBe(1);
    show(false);
    render("love");
    show(true);
    expect(host.querySelectorAll('[data-part="particle"][d]')).toHaveLength(3);
    expect(host.querySelectorAll("svg *")).toHaveLength(49 * 4 + 7);
    still.mockClear();
    document.hasFocus = () => false;
    window.dispatchEvent(new Event("blur"));
    expect(frameStats().running).toBe(0);
    expect(still.mock.calls.length).toBe(0);
  } finally {
    root.unmount();
    still.mockRestore();
    update.mockRestore();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await GlobalRegistrator.unregister();
  }
  expect(frameStats().running).toBe(0);
});
