import { realtimeKeys } from "@substrate/contracts/realtime";

import { AccessDeniedError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { unexpectedFileReader } from "../../../testing/agent-work/tool-execution";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { executeOwnerInstruction } from "../execution/execution";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("an agent opens its owner's private channel without changing its name or members", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Launch",
    private: true,
  });
  const members = await x.alice.listMembers(channel.id);
  await x.alice.sendMessage(channel.id, "Existing launch plan");
  expect((await x.bob.listConversations()).some((row) => row.id === channel.id)).toBe(false);
  expect(await rejection(x.bob.listMessages(channel.id))).toBeInstanceOf(AccessDeniedError);
  const input = {
    requestId: crypto.randomUUID(),
    conversationId: channel.id,
    private: false as const,
  };
  const opened = await executeOwnerInstruction(
    f.db,
    x.owner,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "update_channels",
    input,
    await x.turn(dmTurn(x.dm.id)),
    unexpectedFileReader,
  );
  expect(opened.result).toMatchObject({
    output: { conversationId: channel.id, name: "Launch", private: false },
  });
  expect(opened.hints).toContainEqual({
    audience: realtimeKeys.conversation(channel.id),
    domain: "access",
  });
  expect((await x.bob.listConversations()).find((row) => row.id === channel.id)).toMatchObject({
    name: "Launch",
    private: false,
    joined: false,
  });
  expect(await x.alice.listMembers(channel.id)).toEqual(members);
  expect(await x.bob.listMessages(channel.id)).toMatchObject([{ body: "Existing launch plan" }]);
  expect(await x.call("update_channels", input, dmTurn(x.dm.id))).toMatchObject({
    conversationId: channel.id,
    private: false,
  });
});

test("opening channels and replaying the change require current ownership", async () => {
  const x = await mcpFixture(f);
  const channel = await x.alice.createConversation({
    kind: "channel",
    name: "Launch",
    private: true,
    emails: ["bob@example.com"],
  });
  const turn = dmTurn(x.dm.id);
  const input = {
    requestId: crypto.randomUUID(),
    conversationId: channel.id,
    name: "Product",
    private: false as const,
  };
  expect(await x.call("update_channels", input, turn)).toMatchObject({
    name: "Product",
    private: false,
  });
  await x.alice.transferOwnership(channel.id, "bob");
  for (const requestId of [input.requestId, crypto.randomUUID()])
    expect(
      await rejection(x.call("update_channels", { ...input, requestId }, turn)),
    ).toBeInstanceOf(AccessDeniedError);
});

test("privacy batches reject unowned channels without exposing earlier targets", async () => {
  const x = await mcpFixture(f);
  const own = await x.alice.createConversation({
    kind: "channel",
    name: "Own",
    private: true,
  });
  const other = await x.bob.createConversation({
    kind: "channel",
    name: "Other",
    private: true,
  });
  expect(
    await rejection(
      x.call(
        "update_channels",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { conversationId: own.id, name: "Changed", private: false },
            { conversationId: other.id, private: false },
          ],
        },
        dmTurn(x.dm.id),
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await x.alice.listConversations()).find((row) => row.id === own.id)).toMatchObject({
    name: "Own",
    private: true,
  });
  expect((await x.bob.listConversations()).some((row) => row.id === own.id)).toBe(false);
});
