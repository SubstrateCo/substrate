import { organizationApps } from "../../../core/apps/schema";
import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentRequests } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn, threadTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { messageEntityReferences } from "../../context/schema";
import { messagingMessages } from "../../messaging/schema";
import { needsLiveTurn } from "../handlers";
import { beforeEach, expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "interfaces", enabled: true });
});

const definition = {
  spec: {
    root: "page",
    elements: {
      page: { type: "Stack", children: ["title"] },
      title: { type: "Heading", props: { text: "Launch" } },
    },
  },
};

test("an interface keeps its source and reply mention without duplicating links on retry", async () => {
  const fixture = await mcpFixture(f);
  const source = await fixture.alice.sendMessage(fixture.dm.id, "Build a launch board");
  const turn = threadTurn(fixture.dm.id, source.id);
  const input = {
    requestId: crypto.randomUUID(),
    name: "Launch board",
    definition,
    sourceMessageId: source.id,
  };
  const created = await fixture.call("create_interface", input, turn);
  expect(await fixture.call("create_interface", input, turn)).toEqual(created);
  expect((await f.context().messagePage([source.id]))[0]!.links).toMatchObject([
    { entityId: created.entityId, entityType: "interface", purpose: "source" },
  ]);
  const reply = await fixture.call(
    "reply",
    { requestId: crypto.randomUUID(), body: `Created @[interface:${created.entityId}].` },
    turn,
  );
  expect((await f.context().messagePage([reply.messageId]))[0]!.links).toMatchObject([
    { entityId: created.entityId, entityType: "interface", purpose: "mention" },
  ]);
  const references = await f.db
    .select({
      messageId: messageEntityReferences.messageId,
      purpose: messageEntityReferences.purpose,
    })
    .from(messageEntityReferences)
    .where(eq(messageEntityReferences.entityId, created.entityId));
  expect(references).toHaveLength(2);

  await f.db
    .update(messagingMessages)
    .set({ deletedAt: new Date(), body: "" })
    .where(eq(messagingMessages.id, source.id));
  expect(await rejection(fixture.call("create_interface", input, turn))).toBeInstanceOf(
    AccessDeniedError,
  );
});

test("an interface cannot be created from an inaccessible or foreign source message", async () => {
  const fixture = await mcpFixture(f);
  const privateConversation = await fixture.bob.createConversation({
    kind: "channel",
    name: "Private",
    private: true,
  });
  const hidden = await fixture.bob.sendMessage(privateConversation.id, "Private source");
  const outsider = f.messaging("outsider", f.orgB);
  const foreignConversation = await outsider.createConversation({
    kind: "channel",
    name: "Foreign",
  });
  const foreign = await outsider.sendMessage(foreignConversation.id, "Foreign source");
  for (const source of [hidden, foreign]) {
    expect(
      await rejection(
        fixture.call(
          "create_interface",
          {
            requestId: crypto.randomUUID(),
            name: "Launch board",
            definition,
            sourceMessageId: source.id,
          },
          dmTurn(fixture.dm.id),
        ),
      ),
    ).toBeInstanceOf(AccessDeniedError);
  }
  expect(
    (
      await fixture.call(
        "search",
        { query: "Launch board", match: "name", type: "interface" },
        dmTurn(fixture.dm.id),
      )
    ).items,
  ).toEqual([]);
});

test("an agent builds an interface that its owner owns, and edits it by version", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const input = { requestId: crypto.randomUUID(), name: "Launch board", definition };
  const created = await fixture.call("create_interface", input, turn);
  expect(await fixture.call("create_interface", input, turn)).toEqual(created);
  expect(await f.accessLevel(f.alice, created.entityId)).toBe("owner");
  const listed = await fixture.call(
    "search",
    { query: "Launch board", match: "name", type: "interface" },
    turn,
  );
  expect(listed.items.map((item) => item.id)).toEqual([created.entityId]);
  const updated = await fixture.call(
    "update_interface",
    {
      requestId: crypto.randomUUID(),
      interfaceId: created.entityId,
      expectedVersion: 1,
      description: "Launch work",
    },
    turn,
  );
  expect(updated).toMatchObject({
    version: 2,
    description: "Launch work",
    definition: created.definition,
  });
});

test("invalid interfaces return actionable feedback before requesting approval", async () => {
  const fixture = await mcpFixture(f);
  const error = await rejection(
    fixture.propose(
      "create_interface",
      {
        requestId: crypto.randomUUID(),
        name: "Broken",
        definition: { spec: { root: "page", elements: { page: { type: "Hero" } } } },
      },
      dmTurn(fixture.dm.id),
    ),
  );
  expect(error.message).toContain("spec.elements.page.type");
  expect(await f.db.select().from(agentRequests)).toHaveLength(0);
});

test("an invalid definition tells the agent each element to fix", async () => {
  const fixture = await mcpFixture(f);
  const error = await rejection(
    fixture.call(
      "create_interface",
      {
        requestId: crypto.randomUUID(),
        name: "Broken",
        definition: {
          spec: {
            root: "page",
            elements: {
              page: { type: "Button", props: { label: "Go" }, on: { press: { action: "ship" } } },
            },
          },
        },
      },
      dmTurn(fixture.dm.id),
    ),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toContain('spec.elements.page.on.press: Unknown action "ship"');
});

test("sharing an interface runs at once in a live turn and never in a background turn", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const board = await fixture.call(
    "create_interface",
    { requestId: crypto.randomUUID(), name: "Launch board", definition },
    turn,
  );
  const share = { recordId: board.entityId, actorId: f.bob, level: "view" as const };
  const background = await rejection(
    fixture.call(
      "share_record",
      { requestId: crypto.randomUUID(), ...share },
      dmTurn(fixture.dm.id, "unattended"),
    ),
  );
  expect(background).toBeInstanceOf(ValidationError);
  expect(background.message).toBe(needsLiveTurn);
  expect(await rejection(f.accessLevel(f.bob, board.entityId))).toBeDefined();
  expect(
    await fixture.call(
      "share_record",
      { requestId: crypto.randomUUID(), ...share },
      dmTurn(fixture.dm.id),
    ),
  ).toEqual(share);
  expect(await f.accessLevel(f.bob, board.entityId)).toBe("view");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
});
