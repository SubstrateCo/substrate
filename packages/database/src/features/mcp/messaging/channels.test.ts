import { entities } from "../../../core/entities/schema";
import { ValidationError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn, routineTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messagingConversations } from "../../messaging/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("an agent creates a channel that its owner owns, with the people named", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const input = {
    requestId: crypto.randomUUID(),
    name: " Acme launch ",
    memberActorIds: [f.bob],
  };
  const created = await x.call("create_channels", input, turn);
  if ("records" in created) throw new Error("Expected a single channel result");
  expect(created).toMatchObject({ name: "Acme launch", private: false });
  expect(created.members.map((member) => member.id).sort()).toEqual([f.alice, f.bob].sort());
  // The owner created it, so the owner owns it; the agent is not a member.
  const [stored] = await f.db
    .select()
    .from(messagingConversations)
    .where(eq(messagingConversations.id, created.conversationId));
  expect(stored).toMatchObject({
    kind: "channel",
    createdBy: "alice",
    channelEntityId: created.conversationId,
    name: null,
  });
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, created.conversationId)))[0],
  ).toMatchObject({
    title: "Acme launch",
    createdByActorEntityId: x.agent.actorId,
    originTurnId: (await x.turn(turn)).turnId,
  });
  // A retry returns the same channel and creates no second one.
  expect(await x.call("create_channels", input, turn)).toEqual(created);
  expect(
    (await x.alice.listConversations()).filter((row) => row.name === "Acme launch"),
  ).toHaveLength(1);
  // The person who was added can open it.
  expect((await x.bob.listConversations()).map((row) => row.id)).toContain(created.conversationId);
  // The agent reads it through its owner's membership.
  const listed = await x.call("list_conversations", { kind: "channel" }, turn);
  expect(listed.items.map((item) => item.id)).toContain(created.conversationId);
});

test("a private channel is open only to its members, and the agent still reads it", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const created = await x.call(
    "create_channels",
    { requestId: crypto.randomUUID(), name: "Board prep", private: true },
    turn,
  );
  expect(created).toMatchObject({ private: true });
  if ("records" in created) throw new Error("Expected a single channel result");
  expect(created.members.map((member) => member.id)).toEqual([f.alice]);
  expect((await x.bob.listConversations()).map((row) => row.id)).not.toContain(
    created.conversationId,
  );
  const listed = await x.call("list_conversations", { kind: "channel" }, turn);
  expect(listed.items.map((item) => item.id)).toContain(created.conversationId);
});

test("a member that is not a person of the workspace is refused and nothing is created", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  for (const memberActorIds of [[x.agent.actorId], [crypto.randomUUID()]]) {
    const error = await rejection(
      x.call(
        "create_channels",
        { requestId: crypto.randomUUID(), name: "Nobody", memberActorIds },
        turn,
      ),
    );
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("list_assignees");
  }
  expect((await x.alice.listConversations()).map((row) => row.name)).not.toContain("Nobody");
});

test("a background turn can create a channel with its owner as the member", async () => {
  const x = await mcpFixture(f);
  const created = await x.call(
    "create_channels",
    { requestId: crypto.randomUUID(), name: "Nightly" },
    routineTurn({ conversationId: x.dm.id, threadId: null }),
  );
  if ("records" in created) throw new Error("Expected a single channel result");
  expect(created.members.map((member) => member.id)).toEqual([f.alice]);
  expect((await x.alice.listConversations()).map((row) => row.name)).toContain("Nightly");
});
