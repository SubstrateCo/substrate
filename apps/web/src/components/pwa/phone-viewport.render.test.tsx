import "@/components/test-support";
import { phoneViewport } from "./phone-viewport";
import { expect, test } from "bun:test";

test("a panned keyboard viewport keeps the composer above the keyboard without fighting pinch zoom", () => {
  const original = Object.getOwnPropertyDescriptor(window, "visualViewport");
  const viewport = Object.assign(new EventTarget(), {
    height: window.innerHeight - 300,
    offsetTop: 80,
    scale: 1,
  });
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  const shell = document.createElement("main");
  const stop = phoneViewport(shell);
  try {
    const bottom = () => parseFloat(shell.style.getPropertyValue("--app-height"));
    const inset = () => document.documentElement.style.getPropertyValue("--phone-keyboard");
    expect(bottom() - parseFloat(shell.style.paddingTop)).toBe(viewport.height);
    expect(inset()).toBe("220px");
    viewport.offsetTop = 0;
    viewport.dispatchEvent(new Event("scroll"));
    expect(bottom()).toBe(viewport.height);
    expect(inset()).toBe("300px");
    // A restored page can miss the keyboard's final resize while suspended.
    viewport.height = window.innerHeight;
    window.dispatchEvent(new Event("pageshow"));
    expect(shell.style.getPropertyValue("--app-height")).toBe("");
    expect(inset()).toBe("");
    viewport.height -= 300;
    viewport.dispatchEvent(new Event("resize"));
    viewport.scale = 2;
    viewport.dispatchEvent(new Event("resize"));
    expect(shell.style.getPropertyValue("--app-height")).toBe("");
    expect(inset()).toBe("");
  } finally {
    stop?.();
    if (original) Object.defineProperty(window, "visualViewport", original);
    else Reflect.deleteProperty(window, "visualViewport");
  }
});
