import { browserInstallerPlatform, chooseInstallers, installMode } from "./installer";
import { describe, expect, test } from "bun:test";

const agents = {
  windows:
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  linux:
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  iphone:
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  android:
    "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

describe("browser installer platform", () => {
  test.each([
    ["windows", agents.windows, 0, "windows"],
    ["mac", agents.mac, 0, "mac"],
    ["iPad, which reports a Mac user agent", agents.mac, 5, undefined],
    ["iPhone", agents.iphone, 5, undefined],
    ["Android", agents.android, 5, undefined],
    ["linux", agents.linux, 0, undefined],
  ] as const)("detects %s", (_, userAgent, maxTouchPoints, expected) => {
    expect(browserInstallerPlatform({ userAgent, maxTouchPoints })).toBe(expected);
  });
});

describe("installer choice", () => {
  const both = { windows: true, mac: true, "mac-x64": false };

  test("offers the browser's OS first and the rest second", () => {
    expect(chooseInstallers(both, "mac")).toEqual({ primary: ["mac"], others: ["windows"] });
    expect(chooseInstallers(both, "windows")).toEqual({ primary: ["windows"], others: ["mac"] });
  });

  test("offers both published Mac builds without guessing the CPU", () => {
    expect(chooseInstallers({ ...both, "mac-x64": true }, "mac")).toEqual({
      primary: ["mac", "mac-x64"],
      others: ["windows"],
    });
  });

  test("keeps Intel primary when it is the only Mac download", () => {
    expect(chooseInstallers({ windows: true, mac: false, "mac-x64": true }, "mac")).toEqual({
      primary: ["mac-x64"],
      others: ["windows"],
    });
  });

  test("does not offer another OS's installer first when the browser's OS has none", () => {
    expect(chooseInstallers({ ...both, mac: false }, "mac")).toEqual({
      primary: [],
      others: ["windows"],
    });
  });

  test("keeps other OS downloads secondary when the viewer's platform is unsupported", () => {
    expect(chooseInstallers(both, undefined)).toEqual({
      primary: [],
      others: ["windows", "mac"],
    });
    expect(chooseInstallers({ ...both, windows: false }, undefined)).toEqual({
      primary: [],
      others: ["mac"],
    });
    expect(chooseInstallers({ ...both, windows: false, mac: false }, undefined)).toEqual({
      primary: [],
      others: [],
    });
  });
});

describe("installMode", () => {
  test("the viewer's installer is primary, and stays primary after a failed refresh", () => {
    expect(installMode("ready", ["mac"])).toEqual({ kind: "download", platforms: ["mac"] });
    expect(installMode("stale", ["mac"])).toEqual({ kind: "download", platforms: ["mac"] });
  });
  test("a checked release without the viewer's installer makes the browser primary", () => {
    expect(installMode("ready", [])).toEqual({ kind: "browser" });
    expect(installMode("stale", [])).toEqual({ kind: "browser" });
  });
  test("a failed first check offers neither the installer nor the browser as primary", () => {
    expect(installMode("error", [])).toEqual({ kind: "error" });
    expect(installMode("loading", [])).toEqual({ kind: "loading" });
  });
});
