import { agentId, organizationId, runtimeFixture } from "./test-support.ts";
import { handoffDormantMs } from "./epochs.ts";
import type { AgentMetric } from "./metrics.ts";
import { expect, test } from "bun:test";

test("only a successful dormant rotation records an avoided handoff", async () => {
  const metrics: AgentMetric[] = [];
  const f = await runtimeFixture({
    recordAgentMetric: (sample) => {
      metrics.push(sample);
      throw new Error("metrics unavailable");
    },
  });
  try {
    await f.runtime.start();
    const dormant = await f.message();
    await f.completeWithReply(dormant.turnId);
    await f.advance(handoffDormantMs);
    const recent = await f.message();
    await f.completeWithReply(recent.turnId);
    f.apps.enabledApps = ["messages", "agents", "tasks"];
    await f.runtime.sync();
    await f.settle();
    expect(await f.store.nativeSessions.get(organizationId, dormant.sessionId)).toMatchObject({
      userAgentId: agentId,
      epoch: 1,
    });
    expect(f.hostCalls("submitEpoch").map((call) => call.body)).toEqual([
      expect.objectContaining({ sessionId: recent.sessionId }),
    ]);
    expect(metrics.filter((sample) => sample.kind === "handoffAvoided")).toEqual([
      { kind: "handoffAvoided" },
    ]);
  } finally {
    await f.close();
  }
});
