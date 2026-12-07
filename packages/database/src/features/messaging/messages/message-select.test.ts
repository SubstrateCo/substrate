import { actors, user, userAgents } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { setupDatabase } from "../../../testing/database/database";
import { createExternalAssistantRepository } from "../../external-assistants/identity/repository";
import { messagingMessages, messagingParticipants } from "../schema";
import { selectMessages } from "./messages";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();

test("message author metadata uses joins instead of per-message SQL subplans", async () => {
  const agent = await ownedAgent(f);
  const muse = await createExternalAssistantRepository(f.db, "alice", f.orgA).create({
    provider: "muse",
    name: "Muse",
  });
  const [museActor] = await f.db
    .select({ id: actors.entityId })
    .from(actors)
    .where(eq(actors.externalAssistantId, muse.id));
  const humanImage = `/api/v1/files/pictures/avatar/alice?v=${crypto.randomUUID()}`;
  await f.db.update(user).set({ image: humanImage }).where(eq(user.id, "alice"));
  const avatar = "131005";
  await f.db.update(userAgents).set({ avatarCode: avatar }).where(eq(userAgents.id, agent.agentId));
  const conversation = await f
    .messaging("alice")
    .createConversation({ kind: "channel", name: "Authors" });
  await f.db.insert(messagingParticipants).values(
    [agent.actorId, museActor!.id].map((actorEntityId) => ({
      organizationId: f.orgA,
      conversationId: conversation.id,
      actorEntityId,
      actorType: "agent" as const,
    })),
  );
  await f.db.insert(messagingMessages).values(
    [f.alice, agent.actorId, museActor!.id].flatMap((authorActorEntityId) =>
      Array.from({ length: 3 }, () => ({
        conversationId: conversation.id,
        authorOrganizationId: f.orgA,
        authorActorEntityId,
        body: "Metadata",
      })),
    ),
  );
  const query = (userId: string, organizationId = f.orgA) =>
    selectMessages(f.db, { organizationId, userId }).where(
      eq(messagingMessages.conversationId, conversation.id),
    );
  const byMuse = (row: { message: { authorActorEntityId: string } }) =>
    row.message.authorActorEntityId === museActor!.id;
  const ownerRows = await query("alice");
  expect(ownerRows).toHaveLength(9);
  for (const row of ownerRows.filter((row) => !byMuse(row))) {
    const isAgent = row.message.authorActorEntityId === agent.actorId;
    expect(row).toMatchObject({
      authorName: isAgent ? "Research" : "Alice",
      authorImage: isAgent ? null : humanImage,
      authorAvatar: isAgent ? avatar : null,
      authorProvider: null,
      authorType: isAgent ? "agent" : "human",
      authorExternal: false,
    });
  }
  // Every reader sees that an assistant's message comes from its provider.
  for (const rows of [ownerRows, await query("bob"), await query("outsider", f.orgB)])
    for (const row of rows.filter(byMuse))
      expect(row).toMatchObject({
        authorName: "Muse",
        authorAvatar: muse.avatar,
        authorProvider: "muse",
        authorType: "agent",
      });
  for (const row of (await query("bob")).filter((row) => !byMuse(row))) {
    expect(row.authorImage).toBe(row.authorType === "agent" ? null : humanImage);
    expect(row.authorAvatar).toBe(row.authorType === "agent" ? avatar : null);
  }
  for (const row of (await query("outsider", f.orgB)).filter((row) => !byMuse(row))) {
    expect(row.authorImage).toBeNull();
    expect(row.authorAvatar).toBe(row.authorType === "agent" ? avatar : null);
    expect(row.authorExternal).toBe(row.authorType !== "agent");
  }
  await f.db
    .update(user)
    .set({ name: "Renamed", image: "https://example.test/tracker.png" })
    .where(eq(user.id, "alice"));
  const renamed = (await query("alice")).find((row) => row.authorType === "human")!;
  expect(renamed).toMatchObject({ authorName: "Renamed", authorImage: null });

  const plan = await f.db.execute(sql`explain (format json) ${query("alice").getSQL()}`);
  expect(JSON.stringify(plan)).not.toContain('"Subplan Name"');
});
