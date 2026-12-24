import "@/components/test-support";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, expect, test } from "bun:test";

const { useClientEnvironment } = await import("./use-client-environment");
const realMatchMedia = globalThis.matchMedia;

afterEach(() => {
  cleanup();
  globalThis.matchMedia = realMatchMedia;
  for (const key of [
    "requestAuth",
    "substrateHarness",
    "substrateAgentWork",
    "substrateAttention",
  ]) {
    Reflect.deleteProperty(window, key);
  }
});

test("PWA display-mode changes do not grant native agent capabilities", () => {
  const lists = new Map<string, MediaQueryList>();
  globalThis.matchMedia = (query) => {
    const list = realMatchMedia(query);
    lists.set(query, list);
    return list;
  };
  const view = renderHook(() => useClientEnvironment());
  expect(view.result.current.runtime).toBe("web");
  expect(view.result.current.displayMode).toBe("browser");
  expect(view.result.current.capabilities).toEqual({
    localHarness: false,
    localAgentWork: false,
    desktopAttention: false,
  });

  function change(query: string, matches: boolean) {
    const list = lists.get(query)!;
    Object.defineProperty(list, "matches", { configurable: true, value: matches });
    act(() => {
      list.dispatchEvent(new Event("change"));
    });
  }

  change("(display-mode: standalone)", true);
  expect(view.result.current.displayMode).toBe("standalone");
  expect(view.result.current.capabilities.localHarness).toBe(false);
  change("(display-mode: fullscreen)", true);
  expect(view.result.current.displayMode).toBe("fullscreen");
  change("(display-mode: fullscreen)", false);
  change("(display-mode: standalone)", false);
  expect(view.result.current.displayMode).toBe("browser");
});

test("Electron identity does not imply that every native capability is available", () => {
  Object.defineProperty(window, "requestAuth", { configurable: true, value: () => {} });
  Object.defineProperty(window, "substrateAttention", { configurable: true, value: {} });
  const view = renderHook(() => useClientEnvironment());
  expect(view.result.current.runtime).toBe("electron");
  expect(view.result.current.capabilities).toEqual({
    localHarness: false,
    localAgentWork: false,
    desktopAttention: true,
  });
});
