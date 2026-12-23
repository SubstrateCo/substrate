import { BODY_EYES, decodeAvatarCode, withAvatarChoices } from "@substrate/agent-avatars/config";
import { proposalActionHash } from "@substrate/contracts/agent-work";
import { createInterface } from "@substrate/contracts/interfaces/definition";

import { createActor } from "./core/actors/provisioning/provisioning";
import {
  actors,
  agentRequests,
  interfaces,
  interfaceVersions,
  organizationApps,
  userAgents,
} from "./schema";
import { agentWorkFixture, ownerAgentWork } from "./testing/agent-work/agent-work";
import { dmTurn } from "./testing/agent-work/turns";
import { setupDatabase } from "./testing/database/database";
import { expect, test } from "bun:test";
import { eq, isNotNull, sql, TransactionRollbackError } from "drizzle-orm";
import { readFileSync } from "node:fs";

const f = setupDatabase();

test("renamed contact and interaction tools keep their receipts, proposals and interface calls", async () => {
  const statements = readFileSync(
    new URL("../migrations/0009_core_contacts.sql", import.meta.url),
    "utf8",
  ).split("--> statement-breakpoint");
  // The archive copy reads a table this schema no longer has; run the tool renames.
  const renames = statements.slice(
    statements.findIndex((statement) =>
      statement.includes('CREATE TEMPORARY TABLE "renamed_tools"'),
    ),
  );
  expect(renames.length).toBeGreaterThan(4);

  const fixture = await agentWorkFixture(f);
  const alice = f.forActor(f.alice);
  const ada = await alice.contacts.create({ displayName: "Ada Park" });
  const interaction = await alice.contactInteractions.createInteraction({
    participants: [ada.entityId],
    kind: "call",
    occurredAt: new Date("2026-11-12T10:00:00Z"),
    summary: "Intro call",
  });
  // The proposal row is made with a current tool, then given the name it had before 0009.
  const proposalId = await fixture.propose(
    "delete_records",
    {
      requestId: crypto.randomUUID(),
      recordType: "contact_interaction",
      recordIds: [interaction.entityId],
    },
    dmTurn(fixture.dm.id),
  );
  const oldAction = { tool: "delete_crm_interaction", input: { entityId: interaction.entityId } };
  await f.db
    .update(agentRequests)
    .set({ proposedAction: oldAction, actionHash: await proposalActionHash(oldAction) })
    .where(eq(agentRequests.id, proposalId));
  const requestId = crypto.randomUUID();
  const load = "return await substrate.list_crm_interactions({ entityId: input.contactId })";
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "interfaces", enabled: true })
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: true },
    });
  const page = await alice.interfaces.create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Ada history",
      definition: {
        spec: {
          root: "heading",
          elements: { heading: { type: "Heading", props: { text: "Ada" } } },
        },
        scripts: { load: load.replace("list_crm_interactions", "list_interactions") },
      },
    }),
  );
  // An interface saved before the rename calls the old name; saving now would refuse it.
  const [saved] = await f.db
    .select({ definition: interfaceVersions.definition })
    .from(interfaceVersions)
    .where(eq(interfaceVersions.interfaceEntityId, page.entityId));
  await f.db
    .update(interfaceVersions)
    .set({ definition: { ...saved!.definition, scripts: { ...saved!.definition.scripts, load } } })
    .where(eq(interfaceVersions.interfaceEntityId, page.entityId));

  let receipts: { tool: string }[] = [];
  let proposal: Pick<typeof agentRequests.$inferSelect, "proposedAction" | "actionHash">[] = [];
  let current: { version: number }[] = [];
  let versions: { load?: string }[] = [];
  // The request ledger replaced agent_tool_requests, so the test runs in a transaction that
  // recreates it and rolls back.
  await f.db
    .transaction(async (tx) => {
      await tx.execute(sql`CREATE TABLE agent_tool_requests (organization_id text,
        actor_entity_id uuid, tool text, request_id uuid, fingerprint text)`);
      await tx.execute(sql`INSERT INTO agent_tool_requests VALUES (${f.orgA},
        ${fixture.agent.actorId}, 'create_crm_interaction', ${requestId}, '{}')`);
      for (const statement of renames) await tx.execute(sql.raw(statement));
      receipts = [
        ...(await tx.execute<{ tool: string }>(
          sql`SELECT tool FROM agent_tool_requests WHERE request_id = ${requestId}`,
        )),
      ];
      proposal = await tx
        .select({
          proposedAction: agentRequests.proposedAction,
          actionHash: agentRequests.actionHash,
        })
        .from(agentRequests)
        .where(eq(agentRequests.id, proposalId));
      current = await tx
        .select({ version: interfaces.currentVersion })
        .from(interfaces)
        .where(eq(interfaces.entityId, page.entityId));
      versions = (
        await tx
          .select({ definition: interfaceVersions.definition })
          .from(interfaceVersions)
          .where(eq(interfaceVersions.interfaceEntityId, page.entityId))
          .orderBy(interfaceVersions.version)
      ).map((row) => ({ load: row.definition.scripts.load }));
      tx.rollback();
    })
    .catch((error: Error) => {
      if (!(error instanceof TransactionRollbackError)) throw error;
    });

  expect(receipts).toEqual([{ tool: "create_interaction" }]);
  // delete_interaction later merged into delete_record; 0015 expires such pending proposals.
  const renamed = { tool: "delete_interaction", input: { entityId: interaction.entityId } };
  expect(proposal).toEqual([
    { proposedAction: renamed, actionHash: await proposalActionHash(renamed) },
  ]);
  expect(current).toEqual([{ version: 2 }]);
  expect(versions).toEqual([
    { load },
    { load: "return await substrate.list_interactions({ entityId: input.contactId })" },
  ]);
});

test.each([
  ["0015_retired_tool_proposals", "delete_task"],
  ["0023_typed_delete_proposals", "delete_record"],
  ["0097_record_batches", "archive_record"],
  ["0097_record_batches", "update_tasks"],
])("%s expires only pending proposals for retired tools", async (migrationName, oldTool) => {
  const migration = readFileSync(
    new URL(`../migrations/${migrationName}.sql`, import.meta.url),
    "utf8",
  );
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Work" });
  const propose = async (title: string) => {
    const task = await alice.tasks.create({ projectEntityId: project.entityId, title });
    const id = await fixture.propose(
      "delete_records",
      { requestId: crypto.randomUUID(), recordType: "task", recordIds: [task.entityId] },
      turn,
    );
    return { id, taskId: task.entityId };
  };
  const retired = await propose("Retired");
  const current = await propose("Current");
  const decided = await propose("Decided");
  await (await ownerAgentWork(f.db, fixture.owner)).declineProposal(decided.id);
  // Proposals saved before the merge name the old tool.
  for (const { id, taskId } of [retired, decided]) {
    const oldAction =
      oldTool === "update_tasks"
        ? { tool: oldTool, input: { updates: [{ taskId, changes: { title: "Earlier" } }] } }
        : {
            tool: oldTool!,
            input: { [oldTool === "delete_task" ? "taskId" : "recordId"]: taskId },
          };
    await f.db
      .update(agentRequests)
      .set({ proposedAction: oldAction, actionHash: await proposalActionHash(oldAction) })
      .where(eq(agentRequests.id, id));
  }
  const statusOf = async (id: string) =>
    (
      await f.db
        .select({ status: agentRequests.status })
        .from(agentRequests)
        .where(eq(agentRequests.id, id))
    )[0]!.status;
  const decidedStatus = await statusOf(decided.id);
  expect(decidedStatus).not.toBe("pending");
  if (oldTool === "update_tasks") {
    const action = {
      tool: oldTool,
      input: { updates: [{ recordId: current.taskId, changes: { title: "Current" } }] },
    };
    await f.db
      .update(agentRequests)
      .set({ proposedAction: action, actionHash: await proposalActionHash(action) })
      .where(eq(agentRequests.id, current.id));
  }

  await f.db.transaction(async (tx) => {
    for (const statement of migration.split("--> statement-breakpoint"))
      await tx.execute(sql.raw(statement));
  });

  expect(await statusOf(retired.id)).toBe("expired");
  expect(await statusOf(current.id)).toBe("pending");
  expect(await statusOf(decided.id)).toBe(decidedStatus);
});

test("interfaces that read CRM activity call the core activity tool after the rename", async () => {
  const statements = readFileSync(
    new URL("../migrations/0010_record_activity.sql", import.meta.url),
    "utf8",
  ).split("--> statement-breakpoint");
  // The preload already renamed the table; run the interface rewrite.
  const rewrite = statements.find((statement) => statement.includes("list_crm_activity"))!;
  const alice = f.forActor(f.alice);
  await f.db
    .insert(organizationApps)
    .values({ organizationId: f.orgA, appId: "interfaces", enabled: true })
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: true },
    });
  const load = "return await substrate.list_crm_activity({ entityId: input.accountId })";
  const definition = (script: string) => ({
    spec: { root: "heading", elements: { heading: { type: "Heading", props: { text: "Log" } } } },
    scripts: { load: script },
  });
  const reads = await alice.interfaces.create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Account log",
      definition: definition(load.replace("list_crm_activity", "list_activity")),
    }),
  );
  const other = await alice.interfaces.create(
    createInterface.parse({
      requestId: crypto.randomUUID(),
      name: "Unrelated",
      definition: definition("return await substrate.list_contacts({})"),
    }),
  );
  // An interface saved before the rename calls the old name; saving now would refuse it.
  const [saved] = await f.db
    .select({ definition: interfaceVersions.definition })
    .from(interfaceVersions)
    .where(eq(interfaceVersions.interfaceEntityId, reads.entityId));
  await f.db
    .update(interfaceVersions)
    .set({ definition: { ...saved!.definition, scripts: { ...saved!.definition.scripts, load } } })
    .where(eq(interfaceVersions.interfaceEntityId, reads.entityId));

  await f.db.execute(sql.raw(rewrite));

  const versions = await f.db
    .select({ version: interfaceVersions.version, definition: interfaceVersions.definition })
    .from(interfaceVersions)
    .where(eq(interfaceVersions.interfaceEntityId, reads.entityId))
    .orderBy(interfaceVersions.version);
  expect(versions.map((row) => row.definition.scripts.load)).toEqual([
    load,
    "return await substrate.list_activity({ entityId: input.accountId })",
  ]);
  const current = await f.db
    .select({ entityId: interfaces.entityId, version: interfaces.currentVersion })
    .from(interfaces)
    .where(eq(interfaces.organizationId, f.orgA));
  expect(current).toContainEqual({ entityId: reads.entityId, version: 2 });
  expect(current).toContainEqual({ entityId: other.entityId, version: 1 });
});

test("Inbox removal preserves agents and their remaining app preferences", async () => {
  const migration = readFileSync(
    new URL("../migrations/0004_minor_skaar.sql", import.meta.url),
    "utf8",
  );
  const backfill = migration
    .split("--> statement-breakpoint")
    .find((statement) => statement.includes('UPDATE "user_agents"'));
  expect(backfill).toBeDefined();
  const preferences = [["inbox", "tasks"], ["inbox"], ["tasks"], []];
  await f.db.insert(userAgents).values(
    preferences.map((disabledApps, index) => ({
      userId: "alice",
      organizationId: f.orgA,
      name: `Agent ${index}`,
      instructions: "Keep these instructions.",
      avatarCode: "100000",
      harness: "claude" as const,
      // SAFETY: This seeds the historical app ID that the migration removes.
      disabledApps: disabledApps as (typeof userAgents.$inferInsert)["disabledApps"],
    })),
  );
  await f.db.execute(sql.raw(backfill!));
  const remaining: (typeof userAgents.$inferSelect)["disabledApps"][] = [
    ["tasks"],
    [],
    ["tasks"],
    [],
  ];
  expect(
    await f.db
      .select({
        name: userAgents.name,
        instructions: userAgents.instructions,
        disabledApps: userAgents.disabledApps,
      })
      .from(userAgents)
      .orderBy(userAgents.name),
  ).toEqual(
    remaining.map((disabledApps, index) => ({
      name: `Agent ${index}`,
      instructions: "Keep these instructions.",
      disabledApps,
    })),
  );
});

test("the avatar migration gives existing agents valid looks with readable eyes", async () => {
  const migration = readFileSync(
    new URL("../migrations/0001_agent_avatars.sql", import.meta.url),
    "utf8",
  );
  const backfill = migration
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .find((statement) => statement.includes('UPDATE "user_agents" SET "avatar_code"'));
  expect(backfill).toBeDefined();
  await f.db.insert(userAgents).values(
    Array.from({ length: 500 }, (_, index) => ({
      userId: "alice",
      organizationId: f.orgA,
      name: `Agent ${index}`,
      instructions: "",
      avatarCode: "100000",
      harness: "claude" as const,
    })),
  );
  await f.db.execute(sql.raw(backfill!));
  const codes = (await f.db.select({ code: userAgents.avatarCode }).from(userAgents)).map(
    (row) => row.code,
  );
  expect(codes).toHaveLength(500);
  for (const code of codes) {
    const look = decodeAvatarCode(code);
    expect(look).not.toBeNull();
    if (!look) throw new Error("Expected a valid avatar code.");
    // Choosing nothing keeps the eye colour only when it is readable on the body colour. The
    // stored eye style is not shown: every surface draws the body shape's eyes.
    expect(decodeAvatarCode(withAvatarChoices(code, {}) ?? "")).toEqual({
      ...look,
      eyes: BODY_EYES[look.body],
    });
  }
  // The look depends on the agent ID, so existing agents do not all look alike.
  expect(new Set(codes).size).toBeGreaterThan(20);
});

test("the one-workspace agent migration disables only agent actors outside the agent's workspace", async () => {
  const migration = readFileSync(
    new URL("../migrations/0031_furry_lester.sql", import.meta.url),
    "utf8",
  );
  const disable = migration
    .split("--> statement-breakpoint")
    .map((statement) => statement.trim())
    .find((statement) => statement.startsWith('UPDATE "actors"'));
  expect(disable).toBeDefined();
  const [agent] = await f.db
    .insert(userAgents)
    .values({
      userId: "alice",
      organizationId: f.orgA,
      name: "Helper",
      instructions: "",
      avatarCode: "100000",
      harness: "claude",
    })
    .returning();
  const home = await createActor(f.db, {
    organizationId: f.orgA,
    type: "agent",
    userAgentId: agent!.id,
  });
  const stale = await createActor(f.db, {
    organizationId: f.orgB,
    type: "agent",
    userAgentId: agent!.id,
  });
  await f.db.execute(sql.raw(disable!));
  const rows = await f.db
    .select({ entityId: actors.entityId, disabledAt: actors.disabledAt })
    .from(actors)
    .where(eq(actors.userAgentId, agent!.id));
  expect(rows).toEqual(
    expect.arrayContaining([
      { entityId: home.entityId, disabledAt: null },
      { entityId: stale.entityId, disabledAt: expect.any(Date) },
    ]),
  );
  expect(rows).toHaveLength(2);
  expect(
    (await f.db.select().from(actors).where(isNotNull(actors.disabledAt))).map(
      (actor) => actor.entityId,
    ),
  ).toEqual([stale.entityId]);
});

test("the agent actor backfill gives each agent without one an actor in its own workspace", async () => {
  const backfill = readFileSync(
    new URL("../migrations/0032_agent_actors.sql", import.meta.url),
    "utf8",
  );
  const values = (name: string, organizationId: string, enabled = true) => ({
    userId: "alice",
    organizationId,
    name,
    instructions: "",
    avatarCode: "100000",
    harness: "claude" as const,
    enabled,
  });
  const [withActor, missing, disabled, elsewhere] = await f.db
    .insert(userAgents)
    .values([
      values("Has one", f.orgA),
      values("Missing", f.orgA),
      values("Disabled", f.orgA, false),
      values("Elsewhere", f.orgB),
    ])
    .returning();
  const home = await createActor(f.db, {
    organizationId: f.orgA,
    type: "agent",
    userAgentId: withActor!.id,
  });
  const stale = await createActor(f.db, {
    organizationId: f.orgA,
    type: "agent",
    userAgentId: elsewhere!.id,
  });
  await f.db.execute(sql.raw(backfill));
  await f.db.execute(sql.raw(backfill));
  const rows = await f.db
    .select({
      entityId: actors.entityId,
      organizationId: actors.organizationId,
      userAgentId: actors.userAgentId,
    })
    .from(actors)
    .where(eq(actors.type, "agent"));
  const byAgent = (id: string) => rows.filter((row) => row.userAgentId === id);
  expect(byAgent(withActor!.id)).toEqual([
    { entityId: home.entityId, organizationId: f.orgA, userAgentId: withActor!.id },
  ]);
  for (const agent of [missing!, disabled!])
    expect(byAgent(agent.id)).toEqual([
      { entityId: expect.any(String), organizationId: f.orgA, userAgentId: agent.id },
    ]);
  const moved = byAgent(elsewhere!.id);
  expect(moved).toEqual(
    expect.arrayContaining([
      { entityId: stale.entityId, organizationId: f.orgA, userAgentId: elsewhere!.id },
      { entityId: expect.any(String), organizationId: f.orgB, userAgentId: elsewhere!.id },
    ]),
  );
  expect(moved).toHaveLength(2);
});
