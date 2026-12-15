import { installerPlatformNames } from "@substrate/contracts/desktop/links";

import {
  browserInstallerArchitecture,
  browserInstallerPlatform,
  chooseInstallers,
  installMode,
} from "./installer";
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
    ["Mac without CPU hints", agents.mac, 0, undefined],
    ["iPad, which reports a Mac user agent", agents.mac, 5, undefined],
    ["iPhone", agents.iphone, 5, undefined],
    ["linux", agents.linux, 0, undefined],
  ] as const)("detects %s", (_, userAgent, maxTouchPoints, expected) => {
    expect(browserInstallerPlatform({ userAgent, maxTouchPoints })).toBe(expected);
  });

  test.each([
    ["x86", "64", "x64", "mac-x64"],
    ["arm", "64", "arm64", "mac"],
    ["x86", undefined, undefined, undefined],
    ["x86", "32", undefined, undefined],
    ["", "", undefined, undefined],
    ["unknown", "64", undefined, undefined],
  ] as const)(
    "selects only a confirmed %s/%s Mac",
    async (architecture, bitness, expectedArchitecture, expectedPlatform) => {
      const browser = {
        userAgent: agents.mac,
        platform: "MacIntel",
        maxTouchPoints: 0,
        userAgentData: {
          getHighEntropyValues: async () => ({ architecture, bitness }),
        },
      };
      const detected = await browserInstallerArchitecture(browser);
      expect(detected).toBe(expectedArchitecture);
      expect(browserInstallerPlatform(browser, detected)).toBe(expectedPlatform);
    },
  );

  test("missing or denied CPU hints never turn a MacIntel user agent into an Intel download", async () => {
    const browser = { userAgent: agents.mac, platform: "MacIntel", maxTouchPoints: 0 };
    expect(await browserInstallerArchitecture(browser)).toBeUndefined();
    expect(browserInstallerPlatform(browser)).toBeUndefined();
    expect(
      await browserInstallerArchitecture({
        ...browser,
        userAgentData: {
          getHighEntropyValues: async () => {
            throw new Error("Hints denied");
          },
        },
      }),
    ).toBeUndefined();
  });

  test("CPU hints cannot make iPads or other unsupported systems eligible", () => {
    expect(
      browserInstallerPlatform({ userAgent: agents.mac, maxTouchPoints: 5 }, "arm64"),
    ).toBeUndefined();
    expect(
      browserInstallerPlatform({ userAgent: agents.linux, maxTouchPoints: 0 }, "x64"),
    ).toBeUndefined();
    expect(
      browserInstallerPlatform({ userAgent: agents.android, maxTouchPoints: 5 }, "arm64"),
    ).toBeUndefined();
  });
});

describe("installer choice", () => {
  const all = { windows: true, mac: true, "mac-x64": true };

  test("offers the confirmed architecture first and always keeps a manual choice", () => {
    expect(chooseInstallers(all, "mac")).toEqual({
      primary: "mac",
      others: ["windows", "mac-x64"],
    });
    expect(chooseInstallers(all, "mac-x64")).toEqual({
      primary: "mac-x64",
      others: ["windows", "mac"],
    });
    expect(chooseInstallers(all, "windows")).toEqual({
      primary: "windows",
      others: ["mac", "mac-x64"],
    });
  });

  test("does not offer another OS's installer first when the browser's OS has none", () => {
    expect(chooseInstallers({ ...all, mac: false }, "mac")).toEqual({
      primary: undefined,
      others: ["windows", "mac-x64"],
    });
    expect(chooseInstallers({ ...all, "mac-x64": false }, "mac-x64")).toEqual({
      primary: undefined,
      others: ["windows", "mac"],
    });
  });

  test("keeps other OS downloads secondary when the viewer's platform is unsupported", () => {
    expect(chooseInstallers(all, undefined)).toEqual({
      primary: undefined,
      others: ["windows", "mac", "mac-x64"],
    });
    expect(chooseInstallers({ windows: false, mac: true, "mac-x64": false }, undefined)).toEqual({
      primary: undefined,
      others: ["mac"],
    });
    expect(chooseInstallers({ windows: false, mac: false, "mac-x64": false }, undefined)).toEqual({
      primary: undefined,
      others: [],
    });
  });

  test("Mac downloads are explicitly labeled even without detection", () => {
    expect(installerPlatformNames.mac).toBe("macOS (Apple Silicon)");
    expect(installerPlatformNames["mac-x64"]).toBe("macOS (Intel)");
  });
});

describe("installMode", () => {
  test("the viewer's installer is primary, and stays primary after a failed refresh", () => {
    expect(installMode("ready", "mac")).toEqual({ kind: "download", platform: "mac" });
    expect(installMode("stale", "mac")).toEqual({ kind: "download", platform: "mac" });
    expect(installMode("ready", "mac-x64")).toEqual({ kind: "download", platform: "mac-x64" });
  });
  test("an unknown Mac offers a choice instead of guessing a CPU or claiming macOS is unsupported", () => {
    const { primary, macChoices, others } = chooseInstallers(
      { windows: true, mac: true, "mac-x64": true },
      undefined,
      true,
    );
    expect(others).toEqual(["windows"]);
    expect(installMode("ready", primary, macChoices)).toEqual({
      kind: "choose",
      platforms: ["mac", "mac-x64"],
    });
    expect(installMode("stale", primary, ["mac"])).toEqual({ kind: "choose", platforms: ["mac"] });
    expect(installMode("loading", primary, macChoices)).toEqual({ kind: "loading" });
    expect(installMode("error", primary, macChoices)).toEqual({ kind: "error" });
  });
  test("a checked release without the viewer's installer makes the browser primary", () => {
    expect(installMode("ready", undefined)).toEqual({ kind: "browser" });
    expect(installMode("stale", undefined)).toEqual({ kind: "browser" });
  });
  test("a failed first check offers neither the installer nor the browser as primary", () => {
    expect(installMode("error", undefined)).toEqual({ kind: "error" });
    expect(installMode("loading", undefined)).toEqual({ kind: "loading" });
  });
});
