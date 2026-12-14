import { runLifecycle } from "../../native.ts";
import { startFakeAgent } from "../../testing/fake-agent.ts";
import type { AcpAuthStatus, AcpProtocolVersion, AcpUrlRequest } from "../api.ts";
import { connectAcp } from "../test-support.ts";
import { v1Driver } from "../v1/driver.ts";
import { v2Driver } from "../v2/driver.ts";
import { expect, test } from "bun:test";

for (const version of [1, 2] as const) {
  test(`v${version} login relays URL verification, completion, and account change notifications`, async () => {
    const url = {
      elicitationId: "device",
      url: "https://example.com/device",
      message: "Enter ABCD-EFGH",
    };
    const accounts = [{ label: "ChatGPT", email: "me@example.com" }];
    const requests: AcpUrlRequest[] = [];
    const completed: string[] = [];
    const updates: AcpAuthStatus[] = [];
    const agent = startFakeAgent({
      protocolVersions: [version],
      authAccounts: accounts,
      authUrl: url,
    });
    const live = await connectAcp(
      { harness: "codex", command: "fake", args: [], version: "1" },
      "C:/agent",
      {
        update: () => {},
        request: async (request) => request.deny(),
        authStatus: (status) => updates.push(status),
        urlRequest: async (request) => {
          requests.push(request);
          return { action: "accept" };
        },
        urlComplete: (id) => completed.push(id),
      },
      AbortSignal.timeout(5000),
      {
        spawn: () => agent,
        drivers: [version === 1 ? v1Driver : v2Driver],
        cache: new Map<string, AcpProtocolVersion>(),
      },
    );
    try {
      await runLifecycle(live.connection.authenticate("device", AbortSignal.timeout(5000)));
      expect(requests).toEqual([expect.objectContaining(url)]);
      expect(completed).toEqual(["device"]);
      expect(updates).toEqual([{ state: "authenticated", accounts }]);
      expect(agent.record.elicitations).toEqual([{ action: "accept" }]);
    } finally {
      await live.close();
    }
  });
}
