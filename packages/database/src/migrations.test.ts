import { decodeAvatarCode, withAvatarChoices } from "@substrate/agent-avatars/config";
import { proposalActionHash } from "@substrate/contracts/agent-work";
import { createInterface } from "@substrate/contracts/interfaces/definition";

import {
  agentRequests,
  agentToolRequests,
  interfaces,
  interfaceVersions,
  organizationApps,
  userAgents,
} from "./schema";
import { agentWorkFixture, ownerAgentWork } from "./testing/agent-work";
import { setupDatabase } from "./testing/database";
import { dmTurn } from "./testing/turns";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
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
  const interaction = await alice.contactInteractions.createManual({
    contactEntityId: ada.entityId,
    kind: "call",
    occurredAt: new Date("2026-11-12T10:00:00Z"),
    summary: "Intro call",
  });
  const proposalId = await fixture.propose(
    "delete_interaction",
    { requestId: crypto.randomUUID(), entityId: interaction.entityId },
    dmTurn(fixture.dm.id),
  );
  const oldAction = { tool: "delete_crm_interaction", input: { entityId: interaction.entityId } };
  await f.db
    .update(agentRequests)
    .set({ proposedAction: oldAction, actionHash: await proposalActionHash(oldAction) })
    .where(eq(agentRequests.id, proposalId));
  const requestId = crypto.randomUUID();
  await f.db.insert(agentToolRequests).values({
    organizationId: f.orgA,
    actorEntityId: fixture.agent.actorId,
    tool: "create_crm_interaction",
    requestId,
    fingerprint: "{}",
  });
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

  for (const statement of renames) await f.db.execute(sql.raw(statement));

  expect(
    await f.db
      .select({ tool: agentToolRequests.tool })
      .from(agentToolRequests)
      .where(eq(agentToolRequests.requestId, requestId)),
  ).toEqual([{ tool: "create_interaction" }]);
  const work = await ownerAgentWork(f.db, fixture.owner);
  expect((await work.approveProposal(proposalId)).result.outcome).toMatchObject({
    status: "executed",
    receipt: { kind: "deleted", entityType: "contact_interaction", id: interaction.entityId },
  });
  const [current] = await f.db
    .select({ version: interfaces.currentVersion })
    .from(interfaces)
    .where(eq(interfaces.entityId, page.entityId));
  expect(current?.version).toBe(2);
  const versions = await f.db
    .select({ version: interfaceVersions.version, definition: interfaceVersions.definition })
    .from(interfaceVersions)
    .where(eq(interfaceVersions.interfaceEntityId, page.entityId))
    .orderBy(interfaceVersions.version);
  expect(versions.map((row) => row.definition.scripts.load)).toEqual([
    load,
    "return await substrate.list_interactions({ entityId: input.contactId })",
  ]);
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
  const preferences = [["inbox", "crm", "tasks"], ["inbox"], ["crm"], []];
  await f.db.insert(userAgents).values(
    preferences.map((disabledApps, index) => ({
      userId: "alice",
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
    ["crm", "tasks"],
    [],
    ["crm"],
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
    expect(decodeAvatarCode(code)).not.toBeNull();
    // Choosing nothing keeps the code only when its eyes are readable on its colour.
    expect(withAvatarChoices(code, {})).toBe(code);
  }
  // The look depends on the agent ID, so existing agents do not all look alike.
  expect(new Set(codes).size).toBeGreaterThan(20);
});
