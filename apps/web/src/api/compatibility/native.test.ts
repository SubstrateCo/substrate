import { apiProtocol } from "@substrate/contracts/compatibility";

import { readDesktopPolicy, reportDesktopIncompatibility } from "./native";
import { expect, mock, test } from "bun:test";

test("an ambient wake cannot ask main to release its process-wide block", async () => {
  const blocked = { supportedProtocols: [apiProtocol + 1] };
  const supported = { supportedProtocols: [apiProtocol] };
  const bridge = {
    get: mock(async () => ({ status: "blocked" as const, policy: blocked })),
    check: mock(async () => ({ status: "compatible" as const, policy: supported })),
  };
  expect(await readDesktopPolicy(bridge, false)).toEqual(blocked);
  expect(bridge.check).not.toHaveBeenCalled();
  expect(await readDesktopPolicy(bridge, true)).toEqual(supported);
  expect(bridge.check).toHaveBeenCalledTimes(1);
  // One bridge call each: read the latch on wake, check the server on explicit retry.
  expect(bridge.get).toHaveBeenCalledTimes(1);
});

test("reporting a renderer mismatch blocks main without checking or releasing its latch", async () => {
  const policy = { supportedProtocols: [apiProtocol + 1] };
  const bridge = {
    reportIncompatible: mock(async () => ({ status: "blocked" as const, policy })),
    check: mock(async () => ({
      status: "compatible" as const,
      policy: { supportedProtocols: [apiProtocol] },
    })),
  };
  expect(await reportDesktopIncompatibility(bridge, policy)).toEqual({ status: "blocked", policy });
  expect(bridge.reportIncompatible).toHaveBeenCalledWith(policy);
  expect(bridge.check).not.toHaveBeenCalled();
});

test("a native startup network failure cannot authorize renderer loaders", async () => {
  const bridge = {
    get: async () => ({ status: "unknown" as const }),
    check: async () => ({ status: "unreachable" as const }),
  };
  expect(readDesktopPolicy(bridge, false)).rejects.toThrow("Compatibility check unavailable");
});
