import { apiProtocol } from "@substrate/contracts/compatibility";

import { expect, mock, spyOn, test } from "bun:test";

test("failed native reporting warns and leaves the renderer blocked", async () => {
  const policy = { supportedProtocols: [apiProtocol + 1] };
  const reportIncompatible = mock(async () => {});
  reportIncompatible.mockRejectedValueOnce(new Error("private details"));
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { substrateCompatibility: { reportIncompatible } },
  });
  try {
    const { compatibility } = await import("./client");
    compatibility.block(policy);
    await Promise.resolve();
    expect(compatibility.getSnapshot()).toEqual({ status: "incompatible", policy });
    expect(warn.mock.calls).toEqual([["Could not report incompatibility to the desktop app."]]);
    compatibility.acceptNativeBlock(policy);
    expect(reportIncompatible).toHaveBeenCalledTimes(1);
  } finally {
    warn.mockRestore();
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
