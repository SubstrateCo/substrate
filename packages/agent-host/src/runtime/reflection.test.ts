import { reflectionCheckMs, reflectionIdleMs, reflectionTranscriptChars } from "./reflection.ts";
import { agentId, organizationId, runtimeFixture } from "./test-support.ts";
import { expect, test } from "bun:test";

type Fixture = Awaited<ReturnType<typeof runtimeFixture>>;

function keeper(f: Fixture) {
  return [...f.control.turns.values()].filter((turn) => turn.session.kind === "memory").at(-1)!;
}

async function commitReview(f: Fixture) {
  const review = keeper(f);
  const result = await f.runtime.handleLocalTool({
    organizationId,
    agentId,
    sessionId: review.session.id,
    turn: { turnId: review.turn.id, attempt: review.turn.attempt },
    tool: "update_memory",
    input: { operations: [] },
  });
  expect(result.success).toBe(true);
  await f.emit(review.turn.id, { type: "turn.completed", result: { status: "completed" } });
}

test.each(["missing", "rejected"] as const)(
  "a completed review with a %s memory update does not acknowledge its transcript",
  async (update) => {
    const f = await runtimeFixture();
    try {
      await f.runtime.start();
      const first = await f.message();
      await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
      await f.advance(reflectionIdleMs);
      await f.tick();
      const review = keeper(f);
      if (update === "rejected") {
        const result = await f.runtime.handleLocalTool({
          organizationId,
          agentId,
          sessionId: review.session.id,
          turn: { turnId: review.turn.id, attempt: review.turn.attempt },
          tool: "update_memory",
          input: {
            operations: [
              {
                op: "replace",
                id: crypto.randomUUID(),
                text: "Missing.",
                sources: [{ kind: "turn", id: first.turnId }],
              },
            ],
          },
        });
        expect(result.success).toBe(false);
      }
      await f.emit(review.turn.id, { type: "turn.completed", result: { status: "completed" } });
      expect(await f.store.memoryReflections.get(organizationId, agentId)).toBeUndefined();
      expect(f.hostCalls("finish").at(-1)?.body).toMatchObject({ status: "failed" });
    } finally {
      await f.close();
    }
  },
);

test("reviews drain old unattended transcript segments across restart without skipping work", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const markers = ["FIRST_SEGMENT", "SECOND_SEGMENT", "THIRD_SEGMENT"];
    const cursors = [];
    for (const marker of markers) {
      const session = f.control.session("subscription", crypto.randomUUID());
      const turn = f.control.queueTurn({
        session,
        items: [
          f.control.item(
            session.id,
            {
              source: "subscription_event",
              subscriptionId: crypto.randomUUID(),
              activityIds: [],
              messageIds: [],
              more: 0,
            },
            "Review the record.",
          ),
        ],
      });
      await f.runtime.sync();
      await f.settle();
      await f.emit(turn.turn.id, {
        type: "text",
        text: `${marker}${"x".repeat(35_000)}`,
      });
      await f.emit(turn.turn.id, { type: "turn.completed", result: { status: "completed" } });
      cursors.push(await f.store.events.cursor(organizationId, agentId));
    }
    await f.advance(reflectionIdleMs);
    await f.tick();
    const first = keeper(f);
    const firstInput = f.turnCommand(first.turn.id).input.text;
    expect(firstInput).toContain(markers[0]!);
    expect(firstInput).not.toContain(markers[1]!);
    await commitReview(f);
    const checkpoint = await f.store.memoryReflections.get(organizationId, agentId);
    const reviewedThrough = Number(checkpoint?.through);
    expect(reviewedThrough).toBeGreaterThanOrEqual(Number(cursors[0]));
    expect(reviewedThrough).toBeLessThan(Number(cursors[1]));

    await f.restart();
    await f.advance(reflectionCheckMs);
    await f.tick();
    const second = keeper(f);
    expect(second.turn.id).not.toBe(first.turn.id);
    const secondInput = f.turnCommand(second.turn.id).input.text;
    expect(secondInput).toContain(markers[1]!);
    expect(secondInput).not.toContain(markers[0]!);
    expect(secondInput).not.toContain(markers[2]!);
    await commitReview(f);
    await f.advance(reflectionCheckMs);
    await f.tick();
    const third = keeper(f);
    expect(third.turn.id).not.toBe(second.turn.id);
    const thirdInput = f.turnCommand(third.turn.id).input.text;
    expect(thirdInput).toContain(markers[2]!);
    expect(thirdInput).not.toContain(markers[1]!);
    await commitReview(f);
    expect(
      Number((await f.store.memoryReflections.get(organizationId, agentId))?.through),
    ).toBeGreaterThanOrEqual(Number(cursors[2]));
    await f.advance(reflectionCheckMs);
    await f.tick();
    expect(keeper(f).turn.id).toBe(third.turn.id);
  } finally {
    await f.close();
  }
});

test("a single oversized transcript event is reviewed intact rather than discarded", async () => {
  const f = await runtimeFixture();
  try {
    await f.runtime.start();
    const first = await f.message();
    const text = `OVERSIZED_START${"x".repeat(reflectionTranscriptChars)}OVERSIZED_END`;
    await f.emit(first.turnId, { type: "text", text });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    await f.emit(first.turnId, { type: "turn.completed", result: { status: "completed" } });
    const through = await f.store.events.cursor(organizationId, agentId);
    await f.advance(reflectionIdleMs);
    let occurrences = 0;
    for (let index = 0; index < 4; index++) {
      await f.tick();
      const review = keeper(f);
      if (f.turnCommand(review.turn.id).input.text.includes(text)) occurrences++;
      await commitReview(f);
      const checkpoint = await f.store.memoryReflections.get(organizationId, agentId);
      if (Number(checkpoint?.through) >= Number(through)) break;
      await f.advance(reflectionCheckMs);
    }
    expect(occurrences).toBe(1);
    expect(
      Number((await f.store.memoryReflections.get(organizationId, agentId))?.through),
    ).toBeGreaterThanOrEqual(Number(through));
  } finally {
    await f.close();
  }
});
