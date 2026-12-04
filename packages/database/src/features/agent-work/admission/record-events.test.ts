import { AccessDeniedError } from "../../../errors";
import { agentWorkItems } from "../../../schema";
import { agentWorkFixture } from "../../../testing/agent-work/agent-work";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("rejected agent assignments create no records or agent work", async () => {
  const x = await agentWorkFixture(f);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  for (const actorId of [f.alice, x.agent.actorId]) {
    expect(
      await rejection(
        f.forActor(actorId).tasks.create({
          projectEntityId: project.entityId,
          title: "Ship",
          assigneeActorEntityId: x.agent.actorId,
        }),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  expect((await alice.projects.getDetail(project.entityId)).tasks).toEqual([]);
  expect(
    await f.db.select().from(agentWorkItems).where(eq(agentWorkItems.source, "record_event")),
  ).toEqual([]);
});
