import { transcriptPage } from "../../../apps/agent-device/src/server/transcripts.ts";
import {
  runtimeFixture,
  agentId,
  organizationId,
} from "../../agent-host/src/runtime/test-support.ts";
import { DeviceClient, type DeviceSession } from "./client";
import { deviceFixture } from "./test-support";
import { expect, test } from "bun:test";

test("two authenticated clients read one daemon's committed turn without duplicating execution", async () => {
  const host = await runtimeFixture();
  const device = deviceFixture({
    handlers: {
      transcripts: (input) => transcriptPage(host.store.events, input),
    },
  });
  device.state.credentials.organizationIds = [organizationId];
  async function connect() {
    let session: DeviceSession | undefined;
    const client = new DeviceClient(device.transport, () => session);
    session = await client.redeem({
      kind: "connect-grant",
      grant: device.issue({ organizationIds: [organizationId] }),
      clientPublicKeyThumbprint: device.thumbprint,
    });
    return client;
  }
  try {
    await host.runtime.start();
    const message = await host.message({ body: "Execute once while two clients observe." });
    await host.settle();
    const [first, second] = await Promise.all([connect(), connect()]);
    await host.completeWithReply(message.turnId);
    await host.settle();
    const input = { organizationId, agentId, turnId: message.turnId };
    const [a, b] = await Promise.all([first.transcripts(input), second.transcripts(input)]);
    expect(a).toEqual(b);
    expect(a.entries.map((entry) => entry.kind)).toContain("turn_finished");
    expect(host.hostCalls("start")).toHaveLength(1);
    expect(host.hostCalls("finish")).toHaveLength(1);
  } finally {
    device.close();
    await host.close();
  }
});
