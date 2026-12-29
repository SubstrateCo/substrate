import { runtimeFixture } from "@substrate/agent-host/testing";

import { expect, test } from "bun:test";

test("the autonomous host executes and persists a leased turn with zero UI clients", async () => {
  const fixture = await runtimeFixture();
  try {
    await fixture.runtime.start();
    const message = await fixture.message({ body: "Run while all UI clients are closed." });
    await fixture.settle();
    const turn = fixture.turns().find((turn) => turn.turnId === message.turnId)!;
    expect(turn.context).toMatchObject({ turnId: message.turnId, attempt: 1 });
    expect(fixture.hostCalls("start")).toHaveLength(1);
    await fixture.completeWithReply(message.turnId);
    await fixture.settle();
    expect((await fixture.runtime.turnEvents(message.turnId)).map((e) => e.kind)).toContain(
      "turn_finished",
    );
    expect(fixture.hostCalls("finish")).toHaveLength(1);
  } finally {
    await fixture.close();
  }
});
