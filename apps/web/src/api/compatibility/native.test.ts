import { apiProtocol } from "@substrate/contracts/compatibility";

import { readDesktopPolicy } from "./native";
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

test("a native startup network failure cannot authorize renderer loaders", async () => {
  const bridge = {
    get: async () => ({ status: "unknown" as const }),
    check: async () => ({ status: "unreachable" as const }),
  };
  expect(readDesktopPolicy(bridge, false)).rejects.toThrow("Compatibility check unavailable");
});

test("startup budget: initial boot reuses main's compatible state without a duplicate check", async () => {
  const supported = { supportedProtocols: [apiProtocol] };
  const bridge = {
    get: mock(async () => ({ status: "compatible" as const, policy: supported })),
    check: mock(async () => ({ status: "compatible" as const, policy: supported })),
  };
  expect(await readDesktopPolicy(bridge, false, true)).toEqual(supported);
  expect(bridge.check).not.toHaveBeenCalled();
  // Ambient wakes and explicit retries still re-verify with main.
  expect(await readDesktopPolicy(bridge, false, false)).toEqual(supported);
  expect(bridge.check).toHaveBeenCalledTimes(1);
  expect(await readDesktopPolicy(bridge, true, true)).toEqual(supported);
  expect(bridge.check).toHaveBeenCalledTimes(2);
});
