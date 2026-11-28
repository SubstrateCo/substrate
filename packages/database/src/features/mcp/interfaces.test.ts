import { organizationApps } from "../../core/apps/schema";
import { ValidationError } from "../../errors";
import { ownerAgentWork } from "../../testing/agent-work";
import { setupDatabase } from "../../testing/database";
import { mcpFixture } from "../../testing/mcp";
import { rejection } from "../../testing/rejection";
import { dmTurn } from "../../testing/turns";
import { beforeEach, expect, test } from "bun:test";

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

test("an agent builds an interface that its owner owns, and edits it by version", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const input = { requestId: crypto.randomUUID(), name: "Launch board", definition };
  const created = await fixture.call("create_interface", input, turn);
  expect(await fixture.call("create_interface", input, turn)).toEqual(created);
  expect(await f.accessLevel(f.alice, created.entityId)).toBe("owner");
  const listed = await fixture.call("list_interfaces", {}, turn);
  expect(listed.interfaces.map((item) => item.entityId)).toEqual([created.entityId]);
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

test("sharing an interface waits for the owner's approval", async () => {
  const fixture = await mcpFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const board = await fixture.call(
    "create_interface",
    { requestId: crypto.randomUUID(), name: "Launch board", definition },
    turn,
  );
  const approval = await fixture.pending(
    "share_interface",
    {
      requestId: crypto.randomUUID(),
      interfaceId: board.entityId,
      actorEntityId: f.bob,
      level: "view",
    },
    turn,
  );
  expect(await rejection(f.accessLevel(f.bob, board.entityId))).toBeDefined();
  await (await ownerAgentWork(f.db, fixture.owner)).approveProposal(approval);
  expect(await f.accessLevel(f.bob, board.entityId)).toBe("view");
});
