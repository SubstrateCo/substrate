import { ValidationError } from "../../../errors";
import { messagingMessages } from "../../../schema";
import { subscriptionFixture } from "../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { finishTurn } from "../host/lifecycle/finish";
import { updateSubscription } from "./subscriptions";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("completion retirement requires an individual task and progress events", async () => {
  const x = await subscriptionFixture(f);
  const watch = {
    scope: "record",
    stopOnCompletion: true,
    instructions: "Tell me when done.",
  } as const;
  expect(
    await rejection(x.subscribe({ ...watch, recordId: x.project.entityId }, "agent")),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(
      x.subscribe({ ...watch, recordId: x.task.entityId, groups: ["comments"] }, "agent"),
    ),
  ).toBeInstanceOf(ValidationError);
});

for (const mode of ["reported", "silent", "reopened", "revised", "ongoing"] as const) {
  test(`finishing an individual task watch: ${mode}`, async () => {
    const x = await subscriptionFixture(f);
    const watch = await x.subscribe(
      {
        scope: "record",
        recordId: x.task.entityId,
        instructions: "Report completion.",
        stopOnCompletion: mode !== "ongoing",
      },
      "agent",
    );
    await x.alice.tasks.update(x.task.entityId, { status: "completed" });
    const now = new Date(Date.now() + 600_000);
    const [batch] = await x.claim({}, now);
    const turn = await x.turnRow(batch!.turn.id);
    if (mode !== "silent")
      await f.db.insert(messagingMessages).values({
        conversationId: x.dm.id,
        authorActorEntityId: x.agent.actorId,
        authorOrganizationId: f.orgA,
        body: "Ship is done.",
        originTurnId: turn.id,
      });
    if (mode === "reopened") await x.alice.tasks.update(x.task.entityId, { status: "in_progress" });
    if (mode === "revised")
      await x.run((db) =>
        updateSubscription(db, watch, { instructions: "Keep watching." }, "owner"),
      );
    await x.run((db) => finishTurn(db, turn, { status: "completed" }, null, now));
    if (mode === "reported") expect(await x.reload(watch)).toBeUndefined();
    else expect(await x.reload(watch)).toMatchObject({ status: "active" });
  });
}
