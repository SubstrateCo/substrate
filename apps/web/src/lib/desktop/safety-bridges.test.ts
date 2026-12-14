import "@/components/test-support";
import { desktopSafetyBridges } from "./safety-bridges";
import { afterEach, expect, test } from "bun:test";

afterEach(() => {
  for (const key of [
    "requestAuth",
    "substrateWindow",
    "substrateCompatibility",
    "substrateUpdates",
  ])
    Reflect.deleteProperty(window, key);
});

function expose(key: string, descriptor: PropertyDescriptor) {
  Object.defineProperty(window, key, { configurable: true, ...descriptor });
}

test("browser workflows do not require native safety bridges", () => {
  expect(desktopSafetyBridges()).toEqual({ status: "browser" });
});

test("desktop authentication without safety bridges cannot open a workspace", () => {
  expose("requestAuth", { value: async () => {} });
  expect(desktopSafetyBridges()).toEqual({ status: "unavailable" });
});

test("a desktop without draft preparation cannot open a workspace", () => {
  expose("requestAuth", { value: async () => {} });
  expose("substrateCompatibility", { value: { onChange: () => () => {} } });
  expose("substrateUpdates", { value: {} });
  expect(desktopSafetyBridges()).toEqual({ status: "unavailable" });
});

test("a supported desktop exposes both required safety subscriptions", () => {
  expose("requestAuth", { value: async () => {} });
  expose("substrateCompatibility", { value: { onChange: () => () => {} } });
  expose("substrateUpdates", { value: { onPrepare: () => () => {} } });
  expect(desktopSafetyBridges().status).toBe("ready");
});

test("a partially loaded desktop cannot fall back to browser authentication", () => {
  expose("substrateWindow", { value: { platform: "win32" } });
  expose("substrateCompatibility", { value: { onChange: () => () => {} } });
  expose("substrateUpdates", { value: { onPrepare: () => () => {} } });
  expect(desktopSafetyBridges()).toEqual({ status: "unavailable" });
});

test("an incomplete preload with only an update bridge is not a browser workflow", () => {
  expose("substrateUpdates", { value: { onPrepare: () => () => {} } });
  expect(desktopSafetyBridges()).toEqual({ status: "unavailable" });
});
