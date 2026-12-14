import { setupDatabase } from "../../testing/database/database";
import { conversationDisplayName } from "./display-name";
import { messagingConversations } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a record discussion uses the record's current title rather than its participants", async () => {
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "First title",
  });
  const discussion = await alice.tasks.ensureDiscussion(task.entityId);
  const name = async () =>
    (
      await f.db
        .select({ name: conversationDisplayName(f.db, { userId: "alice" }) })
        .from(messagingConversations)
        .where(eq(messagingConversations.id, discussion))
    )[0]?.name;
  expect(await name()).toBe("First title");
  await alice.tasks.update(task.entityId, { title: "Renamed task" });
  expect(await name()).toBe("Renamed task");
});
