import { AccessDeniedError, ValidationError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("channel batches roll back a valid first creation when a later member is invalid", async () => {
  const x = await mcpFixture(f);
  const error = await rejection(
    x.call(
      "create_channel",
      {
        requestId: crypto.randomUUID(),
        channels: [
          { name: "Batch first" },
          { name: "Batch second", memberActorIds: [x.agent.actorId] },
        ],
      },
      dmTurn(x.dm.id),
    ),
  );
  expect(error).toBeInstanceOf(ValidationError);
  const names = (await x.alice.listConversations()).map((item) => item.name);
  expect(names).not.toContain("Batch first");
  expect(names).not.toContain("Batch second");
});

test("channel batches return ordered results and replay checks every created channel", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const input = {
    requestId: crypto.randomUUID(),
    channels: [
      { name: "Batch public", private: false, memberActorIds: [] },
      { name: "Batch private", private: true, memberActorIds: [f.bob] },
    ],
  };
  const created = await x.call("create_channel", input, turn);
  expect(created.results?.map((item) => item.name)).toEqual(["Batch public", "Batch private"]);
  expect(await x.call("create_channel", input, turn)).toEqual(created);
  const second = created.results![1]!;
  await x.alice.transferOwnership(second.conversationId, "bob");
  await x.alice.leaveConversation(second.conversationId);
  expect(await rejection(x.call("create_channel", input, turn))).toBeInstanceOf(AccessDeniedError);
});

test("rename batches preserve all names on a denied target and recheck later ownership on replay", async () => {
  const x = await mcpFixture(f);
  const first = await x.alice.createConversation({ kind: "channel", name: "First" });
  const second = await x.alice.createConversation({
    kind: "channel",
    name: "Second",
    emails: ["bob@example.com"],
  });
  const denied = await x.bob.createConversation({ kind: "channel", name: "Not owned" });
  const turn = dmTurn(x.dm.id);
  expect(
    await rejection(
      x.call(
        "update_channel",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { conversationId: first.id, name: "Changed" },
            { conversationId: denied.id, name: "Denied" },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await x.alice.listConversations()).find((item) => item.id === first.id)?.name).toBe(
    "First",
  );
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      { conversationId: first.id, name: "One" },
      { conversationId: second.id, name: "Two" },
    ],
  };
  const result = await x.call("update_channel", input, turn);
  expect(result.results?.map((item) => item.name)).toEqual(["One", "Two"]);
  await x.alice.transferOwnership(second.id, "bob");
  expect(await rejection(x.call("update_channel", input, turn))).toBeInstanceOf(AccessDeniedError);
});

test("message edit batches roll back earlier edits when a later message has another author", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const root = await x.alice.sendMessage(x.dm.id, "Owner message");
  const posted = await x.call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Original",
      to: { conversationId: x.dm.id, threadId: root.id },
    },
    turn,
  );
  expect(
    await rejection(
      x.call(
        "edit_message",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { messageId: posted.messageId, body: "Changed" },
            { messageId: root.id, body: "Not mine" },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  const read = await x.call("read_thread", { messageId: posted.messageId }, turn);
  expect([read.root, ...read.replies.items]).toContainEqual(
    expect.objectContaining({ id: posted.messageId, body: "Original" }),
  );
  const other = await x.call(
    "reply",
    {
      requestId: crypto.randomUUID(),
      body: "Second original",
      to: { conversationId: x.dm.id, threadId: root.id },
    },
    turn,
  );
  const input = {
    requestId: crypto.randomUUID(),
    updates: [
      { messageId: posted.messageId, body: "First corrected" },
      { messageId: other.messageId, body: "Second corrected" },
    ],
  };
  const edited = await x.call("edit_message", input, turn);
  expect(edited.results?.map((item) => item.messageId)).toEqual([
    posted.messageId,
    other.messageId,
  ]);
  expect(await x.call("edit_message", input, turn)).toEqual(edited);
  const corrected = await x.call("read_thread", { messageId: posted.messageId }, turn);
  expect([corrected.root, ...corrected.replies.items]).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ id: posted.messageId, body: "First corrected" }),
      expect.objectContaining({ id: other.messageId, body: "Second corrected" }),
    ]),
  );
});

test("thread batches settle and reopen independently and reject two aliases of one thread atomically", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const first = await x.alice.sendMessage(x.dm.id, "First topic");
  const reply = await x.alice.sendMessage(x.dm.id, "First reply", first.id);
  expect(reply.threadId).toBe(first.id);
  const second = await x.alice.sendMessage(x.dm.id, "Second topic");
  const input = {
    requestId: crypto.randomUUID(),
    threads: [
      { messageId: first.id, settled: true },
      { messageId: second.id, settled: false },
    ],
  };
  const result = await x.call("settle_thread", input, turn);
  expect(result.results?.map((item) => [item.messageId, !!item.settled])).toEqual([
    [first.id, true],
    [second.id, false],
  ]);
  expect(await x.call("settle_thread", input, turn)).toEqual(result);
  expect(
    await rejection(
      x.call(
        "settle_thread",
        {
          requestId: crypto.randomUUID(),
          threads: [
            { messageId: first.id, settled: false },
            { messageId: reply.id, settled: true },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await x.call("read_thread", { messageId: first.id }, turn)).root.settled).toEqual(
    result.results![0]!.settled,
  );
});

test("sidebar move batches roll back all new groups and placements when later membership is missing", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const first = await x.alice.createConversation({ kind: "channel", name: "Own" });
  const second = await x.bob.createConversation({ kind: "channel", name: "Not a member" });
  expect(
    await rejection(
      x.call(
        "move_to_sidebar_section",
        {
          requestId: crypto.randomUUID(),
          moves: [
            { conversationIds: [first.id], section: "Work" },
            { conversationIds: [second.id], section: "Other" },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect(await x.call("list_sidebar_sections", {}, turn)).toEqual({ sections: [] });
  expect(
    (await x.alice.listConversations()).find((item) => item.id === first.id)?.sidebarSectionId,
  ).toBeNull();
  const input = {
    requestId: crypto.randomUUID(),
    moves: [
      { conversationIds: [first.id], section: "Work" },
      { conversationIds: [x.dm.id], section: "Personal" },
    ],
  };
  const moved = await x.call("move_to_sidebar_section", input, turn);
  expect(moved.results?.map((item) => item.section?.name)).toEqual(["Work", "Personal"]);
  expect(await x.call("move_to_sidebar_section", input, turn)).toEqual(moved);
});

test("sidebar update batches roll back an earlier rename and reject renamed aliases of one group", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  await x.alice.createSidebarSection({ name: "Work" });
  await x.alice.createSidebarSection({ name: "Personal" });
  expect(
    await rejection(
      x.call(
        "update_sidebar_section",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { section: "Work", name: "Team" },
            { section: "Missing", name: "Other" },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  expect((await x.alice.listSidebarSections()).map((item) => item.name)).toEqual([
    "Work",
    "Personal",
  ]);
  expect(
    await rejection(
      x.call(
        "update_sidebar_section",
        {
          requestId: crypto.randomUUID(),
          updates: [
            { section: "Work", name: "Team" },
            { section: "Team", name: "Again" },
          ],
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(ValidationError);
  const result = await x.call(
    "update_sidebar_section",
    {
      requestId: crypto.randomUUID(),
      updates: [
        { section: "Work", name: "Team" },
        { section: "Personal", name: "Home" },
      ],
    },
    turn,
  );
  expect(result.results?.at(-1)?.sections.map((item) => item.name)).toEqual(["Team", "Home"]);
});
