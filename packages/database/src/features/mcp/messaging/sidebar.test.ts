import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { RepositoryContext } from "../../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { unexpectedFileReader } from "../../../testing/agent-work/tool-execution";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { recordFixtures } from "../../../testing/records";
import { rejection } from "../../../testing/rejection";
import { ensureDiscussion } from "../../messaging/discussions";
import { messagingSidebarSections } from "../../messaging/sidebar/sidebar.schema";
import { executeOwnerInstruction } from "../execution/execution";
import { expect, test } from "bun:test";

const f = setupDatabase();

type GroupUpdate = Exclude<
  McpInput<"update_sidebar_sections">["updates"][number],
  { action: "move" }
>;

const placement = async (
  service: Awaited<ReturnType<typeof mcpFixture>>["alice"],
  conversationId: string,
) => (await service.listConversations()).find((row) => row.id === conversationId)?.sidebarSectionId;

test("an agent groups its owner's conversations by name, creating the group only once", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const acme = await x.alice.createConversation({ kind: "channel", name: "acme" });
  const globex = await x.alice.createConversation({ kind: "channel", name: "globex" });
  const dm = await x.alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });

  const first = await executeOwnerInstruction(
    f.db,
    x.owner,
    { ...x.agentIdentity, installationId: x.agent.identity.installationId },
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      updates: [{ action: "move", conversationIds: [acme.id, globex.id], section: " Clients " }],
    },
    await x.turn(turn),
    unexpectedFileReader,
  );
  expect(first.result).toMatchObject({
    output: {
      records: [
        {
          action: "move",
          section: { name: "Clients", created: true },
          conversationIds: [acme.id, globex.id],
        },
      ],
    },
  });
  // The owner's devices refresh their sidebar.
  expect(first.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.alice),
    domain: "messaging",
    scope: "sidebar",
  });
  const again = await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      updates: [{ action: "move", conversationIds: [dm.id], section: "clients" }],
    },
    turn,
  );
  const moved = again.records[0]!;
  if (moved.action !== "move") throw new Error("Expected move result");
  expect(moved.section).toMatchObject({ name: "Clients", created: false });
  expect(await f.db.select().from(messagingSidebarSections)).toHaveLength(1);

  const sectionId = moved.section!.id;
  for (const id of [acme.id, globex.id, dm.id])
    expect(await placement(x.alice, id)).toBe(sectionId);
  // Only the owner's sidebar changes.
  expect(await x.bob.listSidebarSections()).toEqual([]);
  expect(await x.call("list_sidebar_sections", {}, turn)).toEqual({
    sections: [
      {
        id: sectionId,
        name: "Clients",
        conversations: [
          { id: acme.id, kind: "channel", name: "acme" },
          { id: globex.id, kind: "channel", name: "globex" },
          { id: dm.id, kind: "dm", name: "Bob" },
        ],
      },
    ],
  });
  const listed = await x.call("list_conversations", {}, turn);
  expect(listed.items.find((item) => item.id === acme.id)?.sidebarSection).toEqual({
    id: sectionId,
    name: "Clients",
  });
  expect(listed.items.find((item) => item.id === x.dm.id)?.sidebarSection).toBeNull();

  await x.call(
    "update_sidebar_sections",
    {
      requestId: crypto.randomUUID(),
      updates: [{ action: "move", conversationIds: [acme.id], section: null }],
    },
    turn,
  );
  expect(await placement(x.alice, acme.id)).toBeNull();
});

test("an agent renames, reorders and deletes its owner's groups by name", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const acme = await x.alice.createConversation({ kind: "channel", name: "acme" });
  for (const name of ["Clients", "Launch", "Hiring"]) await x.alice.createSidebarSection({ name });
  await x.alice.moveToSidebarSection(
    acme.id,
    (await x.alice.listSidebarSections()).find((section) => section.name === "Clients")!.id,
  );
  const update = async (input: GroupUpdate) => {
    const result = await x.call(
      "update_sidebar_sections",
      { requestId: crypto.randomUUID(), updates: [input] },
      turn,
    );
    const record = result.records[0]!;
    if (record.action === "move") throw new Error("Expected group update");
    return record;
  };
  const names = (result: { sections: { name: string }[] }) =>
    result.sections.map((section) => section.name);

  expect(
    names(await update({ action: "rename", section: "hiring", name: "Recruiting", position: 1 })),
  ).toEqual(["Recruiting", "Clients", "Launch"]);
  // A position past the end moves the group last.
  expect(names(await update({ action: "reorder", section: "Recruiting", position: 9 }))).toEqual([
    "Clients",
    "Launch",
    "Recruiting",
  ]);
  const deleted = await update({ action: "delete", section: "CLIENTS" });
  expect(deleted).toMatchObject({ deleted: true });
  expect(names(deleted)).toEqual(["Launch", "Recruiting"]);
  // Its conversation goes back to the built-in sections.
  expect(await placement(x.alice, acme.id)).toBeNull();
  expect((await x.alice.listSidebarSections()).map((section) => section.name)).toEqual([
    "Launch",
    "Recruiting",
  ]);
});

test("group updates explain what to fix and change nothing", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  await x.alice.createSidebarSection({ name: "Launch" });
  await x.alice.createSidebarSection({ name: "Clients" });
  const update = (input: GroupUpdate) =>
    rejection(
      x.call("update_sidebar_sections", { requestId: crypto.randomUUID(), updates: [input] }, turn),
    );

  const unknown = await update({ action: "rename", section: "Sales", name: "Leads" });
  expect(unknown).toBeInstanceOf(ValidationError);
  expect(unknown.message).toContain("Launch, Clients");
  expect(await update({ action: "rename", section: "Launch", name: "clients" })).toBeInstanceOf(
    ConflictError,
  );
  // Another person's groups are out of reach.
  await x.bob.createSidebarSection({ name: "Bobs" });
  expect(await update({ action: "delete", section: "Bobs" })).toBeInstanceOf(ValidationError);
  expect((await x.alice.listSidebarSections()).map((section) => section.name)).toEqual([
    "Launch",
    "Clients",
  ]);
  expect(await x.bob.listSidebarSections()).toHaveLength(1);
});

test("nothing moves when the owner is not in a conversation, or the agent cannot open it", async () => {
  const x = await mcpFixture(f);
  const turn = dmTurn(x.dm.id);
  const own = await x.alice.createConversation({ kind: "channel", name: "own" });
  const bobs = await x.bob.createConversation({ kind: "channel", name: "bobs", private: false });
  const foreign = await f.messaging("outsider", f.orgB).createConversation({
    kind: "channel",
    name: "outside",
  });
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const discussion = await ensureDiscussion(ctx, (await recordFixtures.task(ctx)).entityId);
  await x.alice.sendMessage(discussion, "comment");
  const move = (conversationIds: string[]) =>
    rejection(
      x.call(
        "update_sidebar_sections",
        {
          requestId: crypto.randomUUID(),
          updates: [{ action: "move", conversationIds, section: "New group" }],
        },
        turn,
      ),
    );

  // Alice sees Bob's public channel but has not joined it; a discussion is not in the sidebar.
  for (const other of [bobs.id, discussion]) {
    const error = await move([own.id, other]);
    expect(error).toBeInstanceOf(ValidationError);
    expect(error.message).toContain("must be a member");
  }
  for (const hidden of [foreign.id, crypto.randomUUID()])
    expect(await move([own.id, hidden])).toBeInstanceOf(AccessDeniedError);
  expect(await placement(x.alice, own.id)).toBeNull();
  expect(await f.db.select().from(messagingSidebarSections)).toEqual([]);
});
