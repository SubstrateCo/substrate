import { apiProtocol, apiProtocolHeader } from "@substrate/contracts/compatibility";

import { pairingFixture, temporaryDirectory } from "../test-support.ts";
import { pairDevice } from "./pair.ts";
import { expect, test } from "bun:test";
import { Effect } from "effect";

test("pairing creation and exchange send the required platform API protocol", async () => {
  const directory = await temporaryDirectory();
  const { state } = pairingFixture();
  const paths: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      expect(request.headers.get(apiProtocolHeader)).toBe(String(apiProtocol));
      paths.push(new URL(request.url).pathname);
      return Response.json({
        success: true,
        data: request.url.endsWith("/exchange")
          ? state.credentials
          : {
              pairingId: crypto.randomUUID(),
              userCode: "ABC",
              deviceCode: "d".repeat(40),
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              intervalSeconds: 1,
            },
      });
    },
  });
  try {
    await Effect.runPromise(Effect.scoped(pairDevice(directory.path, server.url.origin)));
    expect(paths).toHaveLength(2);
    expect(paths[0]).toBe("/api/v1/devices/pairings");
    expect(paths[1]).toEndWith("/exchange");
  } finally {
    await server.stop(true);
    await directory.close();
  }
});
