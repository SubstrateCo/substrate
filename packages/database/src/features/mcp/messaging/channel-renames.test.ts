import { realtimeKeys } from "@substrate/contracts/realtime";

import { entities } from "../../../core/entities/schema";
import { AccessDeniedError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { unexpectedFileReader } from "../../../testing/agent-work/tool-execution";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messagingConversations } from "../../messaging/schema";
import { executeOwnerInstruction } from "../execution/execution";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";
import { ZodError } from "zod";

const f = setupDatabase();

test("an agent renames its owner's channel immediately and refreshes readers", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Launch" });
  const [before] = await f.db
    .select()
    .from(messagingConversations)
    .where(eq(messagingConversations.id, channel.id));
  const turn = dmTurn(x.dm.id);
  const input = { requestId: crypto.randomUUID(), conversationId: channel.id, name: " Product " };
  const renamed = await executeOwnerInstruction(
    f.db,
    x.owner,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "update_channel",
    input,
    await x.turn(turn),
    unexpectedFileReader,
  );
  expect(renamed.result).toMatchObject({
    output: { conversationId: channel.id, name: "Product" },
  });
  // A public channel's readers are its workspace: one hint reaches them, not a second one.
  expect(renamed.hints).toContainEqual({
    audience: realtimeKeys.conversation(channel.id),
    domain: "messaging",
  });
  expect(
    renamed.hints.some(
      (hint) => hint.audience[0] === "organization" && hint.domain === "messaging",
    ),
  ).toBe(false);
  expect(await x.call("update_channel", input, turn)).toEqual({
    conversationId: channel.id,
    name: "Product",
  });
  expect((await x.bob.listConversations()).find((row) => row.id === channel.id)?.name).toBe(
    "Product",
  );
  const [stored] = await f.db
    .select()
    .from(messagingConversations)
    .where(eq(messagingConversations.id, channel.id));
  expect(stored).toEqual({ ...before!, version: before!.version + 1 });
  expect(
    (await f.db.select().from(entities).where(eq(entities.entityId, channel.id)))[0]?.title,
  ).toBe("Product");
});

test("an agent can rename its owner's private channel without joining it", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  expect(
    await x.call(
      "update_channel",
      { requestId: crypto.randomUUID(), conversationId: channel.id, name: "Leadership" },
      dmTurn(x.dm.id),
    ),
  ).toEqual({ conversationId: channel.id, name: "Leadership" });
  const renamed = (await x.alice.listConversations()).find((row) => row.id === channel.id);
  expect(renamed).toMatchObject({ private: true, memberCount: 1, joined: true });
  expect(await x.alice.listMembers(channel.id)).toEqual([
    expect.objectContaining({ actorId: f.alice, type: "human" }),
  ]);
  expect((await x.bob.listConversations()).some((row) => row.id === channel.id)).toBe(false);
});

test("channel renames and replays require the owner's current channel ownership", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Launch",
    emails: ["bob@example.com"],
  });
  const turn = dmTurn(x.dm.id);
  const input = { requestId: crypto.randomUUID(), conversationId: channel.id, name: "Product" };
  await x.call("update_channel", input, turn);
  await x.alice.transferOwnership(channel.id, "bob");
  for (const requestId of [input.requestId, crypto.randomUUID()])
    expect(await rejection(x.call("update_channel", { ...input, requestId }, turn))).toBeInstanceOf(
      AccessDeniedError,
    );
  expect((await x.alice.listConversations()).find((row) => row.id === channel.id)?.name).toBe(
    "Product",
  );
});

test("admins cannot rename other owners' channels, foreign channels, or non-channels", async () => {
  const x = await mcpFixture(f);
  const other = await x.bob.createConversation({ kind: "channel", name: "Bob's" });
  const foreign = await f.messaging("outsider", f.orgB).createConversation({
    kind: "channel",
    name: "Outside",
  });
  const group = await x.alice.createConversation({
    kind: "group",
    emails: ["bob@example.com"],
    agentIds: [x.agent.agentId],
  });
  const dm = await x.alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  for (const conversationId of [
    other.id,
    foreign.id,
    group.id,
    dm.id,
    x.dm.id,
    crypto.randomUUID(),
  ])
    expect(
      await rejection(
        x.call(
          "update_channel",
          { requestId: crypto.randomUUID(), conversationId, name: "No" },
          dmTurn(x.dm.id),
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
});

test("invalid channel names leave the channel unchanged", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({ kind: "channel", name: "Launch" });
  for (const name of ["", "   ", "a".repeat(81)])
    expect(
      await rejection(
        x.call(
          "update_channel",
          { requestId: crypto.randomUUID(), conversationId: channel.id, name },
          dmTurn(x.dm.id),
        ),
      ),
    ).toBeInstanceOf(ZodError);
  expect((await x.alice.listConversations()).find((row) => row.id === channel.id)?.name).toBe(
    "Launch",
  );
});

test("a private channel's rename reaches its readers and the admins, not the workspace", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  const renamed = await executeOwnerInstruction(
    f.db,
    x.owner,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "update_channel",
    { requestId: crypto.randomUUID(), conversationId: channel.id, name: "Leadership" },
    await x.turn(dmTurn(x.dm.id)),
    unexpectedFileReader,
  );
  expect(renamed.hints).toEqual(
    expect.arrayContaining([
      { audience: realtimeKeys.conversation(channel.id), domain: "messaging" },
      // Alice owns the workspace: her managed list shows the channel's name.
      {
        audience: realtimeKeys.actor(f.orgA, f.alice),
        domain: "messaging",
        scope: "members",
        conversationId: channel.id,
      },
    ]),
  );
  expect(renamed.hints.some((hint) => hint.audience[0] === "organization")).toBe(false);
});
