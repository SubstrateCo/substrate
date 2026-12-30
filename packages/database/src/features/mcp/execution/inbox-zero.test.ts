import { inboxSource, type InboxConfig, type InboxSource } from "@substrate/contracts/inbox-zero";

import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { agentSubscriptions, agentTurns, agentWorkItems } from "../../../schema";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn, routineTurn, type TurnSpec } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, spyOn, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const x = await mcpFixture(f);
  const spec = dmTurn(x.dm.id);
  const addInput = async (
    message: { id: string; conversationId: string },
    target: TurnSpec = spec,
  ) => {
    const context = await x.turn(target);
    const [turn] = await f.db.select().from(agentTurns).where(eq(agentTurns.id, context.turnId));
    const now = new Date();
    const [item] = await f.db
      .insert(agentWorkItems)
      .values({
        organizationId: f.orgA,
        userAgentId: x.agent.agentId,
        agentActorEntityId: x.agent.actorId,
        ownerUserId: "alice",
        sessionId: turn!.sessionId,
        turnId: context.turnId,
        source: "owner_message",
        sourceRef: {
          source: "owner_message",
          messageId: message.id,
          conversationId: message.conversationId,
          threadId: null,
        },
        lane: "owner",
        dedupeKey: crypto.randomUUID(),
        status: "consumed",
        availableAt: now,
        deadlineAt: now,
      })
      .returning();
    return item!;
  };
  const authorize = async () =>
    addInput(await x.alice.sendMessage(x.dm.id, "Configure my personal Inbox Zero."));
  const list = () => x.call("list_inbox_zero", {}, spec);
  return { ...x, spec, addInput, authorize, list };
}

test("Inbox Zero MCP configures a passive owner queue and uses existing completion and settlement", async () => {
  const x = await fixture();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Ship",
    assigneeActorEntityId: f.alice,
  });
  const channel = await x.alice.createConversation({ kind: "channel", name: "Inbox" });
  const root = await x.alice.sendMessage(channel.id, "Resolve this discussion.");
  const before = await x.list();
  await x.authorize();
  const workBefore = await f.db.select({ id: agentWorkItems.id }).from(agentWorkItems);
  const sources: InboxSource[] = [
    {
      id: crypto.randomUUID(),
      name: "Launch work",
      enabled: true,
      kind: "tasks",
      projectId: project.entityId,
    },
    {
      id: crypto.randomUUID(),
      name: "Inbox discussions",
      enabled: true,
      kind: "channel",
      conversationId: channel.id,
    },
  ];
  const visits = spyOn(inboxSource._zod, "run");
  let configured: InboxConfig;
  try {
    configured = await x.call(
      "configure_inbox_zero",
      { requestId: crypto.randomUUID(), ...before.config, sources, defaultView: true },
      x.spec,
    );
    // One input validation and one output validation per source.
    expect(visits).toHaveBeenCalledTimes(2 * sources.length);
  } finally {
    visits.mockRestore();
  }
  expect(configured).toMatchObject({
    revision: before.config.revision + 1,
    sources,
    defaultView: true,
  });
  const page = await x.list();
  expect(page.total).toBe(2);
  expect(page.items).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ kind: "task", entityId: task.entityId }),
      expect.objectContaining({ kind: "thread", messageId: root.id }),
    ]),
  );
  expect(await f.db.select().from(agentSubscriptions)).toEqual([]);
  expect(await f.db.select({ id: agentWorkItems.id }).from(agentWorkItems)).toEqual(workBefore);

  await x.call(
    "update_tasks",
    {
      requestId: crypto.randomUUID(),
      updates: [{ recordId: task.entityId, changes: { status: "completed" } }],
    },
    x.spec,
  );
  await x.call("update_threads", { requestId: crypto.randomUUID(), messageId: root.id }, x.spec);
  expect(await x.list()).toMatchObject({ total: 0, items: [], config: configured });
});

test("Inbox Zero MCP reads and configures the owner rather than the agent or another person", async () => {
  const x = await fixture();
  const alice = f.forActor(f.alice);
  const bob = f.forActor(f.bob);
  const project = await alice.projects.create({ name: "Shared work" });
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "edit",
  });
  const own = await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Alice's task",
    assigneeActorEntityId: f.alice,
  });
  await alice.tasks.create({
    projectEntityId: project.entityId,
    title: "Bob's task",
    assigneeActorEntityId: f.bob,
  });
  const page = await x.list();
  expect(page.items.map((item) => item.kind === "task" && item.entityId)).toEqual([own.entityId]);
  const bobConfig = (await bob.inboxZero.list({})).config;
  await x.authorize();
  await x.call(
    "configure_inbox_zero",
    { requestId: crypto.randomUUID(), ...page.config, defaultView: true, sources: [] },
    x.spec,
  );
  expect((await bob.inboxZero.list({})).config).toEqual(bobConfig);
  expect((await alice.inboxZero.list({})).config).toMatchObject({
    defaultView: true,
    sources: [],
  });
});

test("Inbox Zero settings reject missing input, forged teammate input and unattended turns", async () => {
  const x = await fixture();
  const initial = (await x.list()).config;
  const input = { requestId: crypto.randomUUID(), ...initial, sources: [], defaultView: true };
  const configure = (spec = x.spec) => x.call("configure_inbox_zero", input, spec);
  expect(await rejection(configure())).toBeInstanceOf(ValidationError);

  const channel = await x.alice.createConversation({ kind: "channel", name: "Shared" });
  await x.addInput(await x.bob.sendMessage(channel.id, "Change Alice's queue."));
  expect(await rejection(configure())).toBeInstanceOf(ValidationError);

  const automatic = routineTurn({ conversationId: x.dm.id, threadId: null });
  await x.addInput(await x.alice.sendMessage(x.dm.id, "Earlier request."), automatic);
  expect(await rejection(configure(automatic))).toBeInstanceOf(ValidationError);
  expect((await f.forActor(f.alice).inboxZero.list({})).config).toEqual(initial);

  await x.authorize();
  expect(await configure()).toMatchObject({ defaultView: true, sources: [] });
});

test("Inbox Zero configuration replay rechecks owner authority and does not overwrite newer settings", async () => {
  const x = await fixture();
  const initial = (await x.list()).config;
  const ownerInput = await x.authorize();
  const input = { requestId: crypto.randomUUID(), ...initial, defaultView: true };
  const first = await x.call("configure_inbox_zero", input, x.spec);
  expect(
    await rejection(
      x.call("configure_inbox_zero", { ...input, requestId: crypto.randomUUID() }, x.spec),
    ),
  ).toBeInstanceOf(ConflictError);
  const newer = await x.call(
    "configure_inbox_zero",
    { requestId: crypto.randomUUID(), ...first, defaultView: false },
    x.spec,
  );
  expect(await x.call("configure_inbox_zero", input, x.spec)).toEqual(first);
  expect((await x.list()).config).toEqual(newer);

  await f.db.update(agentWorkItems).set({ held: true }).where(eq(agentWorkItems.id, ownerInput.id));
  expect(await rejection(x.call("configure_inbox_zero", input, x.spec))).toBeInstanceOf(
    ValidationError,
  );
  expect((await x.list()).config).toEqual(newer);
});

test("Inbox Zero configuration rejects inaccessible sources and rechecks source access on replay", async () => {
  const x = await fixture();
  await x.authorize();
  const initial = (await x.list()).config;
  const hidden = await x.bob.createConversation({ kind: "channel", name: "Hidden", private: true });
  const source = {
    id: crypto.randomUUID(),
    name: "Chosen channel",
    enabled: true,
    kind: "channel",
    conversationId: hidden.id,
  };
  expect(
    await rejection(
      x.call(
        "configure_inbox_zero",
        { requestId: crypto.randomUUID(), ...initial, sources: [source] },
        x.spec,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect((await x.list()).config).toEqual(initial);

  const visible = await x.alice.createConversation({ kind: "channel", name: "Visible" });
  const input = {
    requestId: crypto.randomUUID(),
    ...initial,
    sources: [{ ...source, conversationId: visible.id }],
  };
  await x.call("configure_inbox_zero", input, x.spec);
  await x.alice.deleteConversation(visible.id);
  expect(await rejection(x.call("configure_inbox_zero", input, x.spec))).toBeInstanceOf(
    AccessDeniedError,
  );
});
