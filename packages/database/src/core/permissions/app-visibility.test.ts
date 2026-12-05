import {
  optionalAppIds,
  requiredAppsForEntityType,
  type OptionalAppId,
} from "@substrate/contracts/apps";

import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { organizationApps } from "../apps/schema";
import { entityType } from "../entities/type";
import { entityAppsEnabled } from "./app-visibility";
import { entityAccessLevel, entityReaders, readableCondition } from "./visibility";
import { expect, test } from "bun:test";
import { eq, sql, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";

const f = setupDatabase();
const dialect = new PgDialect();

type AppState = "enabled" | "disabled" | "missing";
type Seen = { readable: boolean; typed: boolean; level: string | null };
const states: AppState[] = ["enabled", "disabled", "missing"];

async function setApps(organizationId: string, apps: Record<OptionalAppId, AppState>) {
  await f.db.delete(organizationApps).where(eq(organizationApps.organizationId, organizationId));
  const rows = optionalAppIds.flatMap((appId) =>
    apps[appId] === "missing"
      ? []
      : [{ organizationId, appId, enabled: apps[appId] === "enabled" }],
  );
  if (rows.length) await f.db.insert(organizationApps).values(rows);
}

const expected = (apps: Record<OptionalAppId, AppState>) =>
  Object.fromEntries(
    entityType.enumValues.map((type) => [
      type,
      requiredAppsForEntityType(type).every((app) => apps[app] === "enabled"),
    ]),
  );

const stateAt = (index: number) => states[index % states.length]!;
const appStates = (shift: number): Record<OptionalAppId, AppState> => ({
  tasks: stateAt(shift),
  crm: stateAt(shift + 1),
  calendar: stateAt(shift + 2),
  tables: stateAt(shift + 3),
  interfaces: stateAt(shift + 4),
});

test("every entity type follows its apps: enabled, disabled, or without a row, per organization", async () => {
  // Over three rounds, each app takes each state in each organization, and the two organizations
  // differ in every round.
  for (let round = 0; round < states.length; round++) {
    const settings = { [f.orgA]: appStates(round), [f.orgB]: appStates(round + 1) };
    for (const [organizationId, apps] of Object.entries(settings))
      await setApps(organizationId, apps);

    for (const [organizationId, apps] of Object.entries(settings)) {
      const rows = await f.db.execute<{ type: string; enabled: boolean }>(
        sql`SELECT t.type::text AS type, ${entityAppsEnabled(organizationId, sql`t.type`)} AS enabled
          FROM unnest(enum_range(NULL::entity_type)) t(type)`,
      );
      expect(Object.fromEntries(rows.map((row) => [row.type, row.enabled]))).toEqual(
        expected(apps),
      );
    }

    // One statement, the organization taken from each row.
    const rows = await f.db.execute<{ organization_id: string; type: string; enabled: boolean }>(
      sql`SELECT o.id AS organization_id, t.type::text AS type,
          ${entityAppsEnabled(sql`o.id`, sql`t.type`)} AS enabled
        FROM organization o CROSS JOIN unnest(enum_range(NULL::entity_type)) t(type)
        WHERE o.id IN (${f.orgA}, ${f.orgB})`,
    );
    for (const [organizationId, apps] of Object.entries(settings))
      expect(
        Object.fromEntries(
          rows
            .filter((row) => row.organization_id === organizationId)
            .map((row) => [row.type, row.enabled]),
        ),
      ).toEqual(expected(apps));
  }
});

test("a disabled app hides a record alike from reads, access levels, readers, lists and backlinks", async () => {
  await f.verifyEmails();
  const alice = f.forActor(f.alice);
  const project = await alice.projects.create({ name: "Launch" });
  const task = await alice.tasks.create({ projectEntityId: project.entityId, title: "Ship" });
  const contact = await alice.contacts.create({ displayName: "Buyer" });
  const [stage] = await alice.crm.ensurePipeline();
  const deal = await alice.crm.createDeal({
    title: "Sale",
    stageId: stage!.id,
    contactEntityIds: [contact.entityId],
  });
  // Bob reads the task through its project's grant and edits the deal through a direct grant.
  await alice.permissions.grant({
    entityId: project.entityId,
    actorEntityId: f.bob,
    level: "view",
  });
  await alice.permissions.grant({ entityId: deal.entityId, actorEntityId: f.bob, level: "edit" });
  for (const other of [task.entityId, deal.entityId])
    await alice.links.create({ entityId: contact.entityId, otherEntityId: other });
  const agent = await ownedAgent(f, "bob");
  // Each record with its type, its app, and Bob's level while the app is on.
  const records = [
    { type: "project", id: project.entityId, app: "tasks", level: "view" },
    { type: "task", id: task.entityId, app: "tasks", level: "view" },
    { type: "deal", id: deal.entityId, app: "crm", level: "edit" },
    { type: "contact", id: contact.entityId, app: null, level: "edit" },
  ] as const;

  async function seenBy(actorEntityId: string) {
    const scope = { organizationId: f.orgA, actorEntityId };
    const seen: Record<string, Seen | undefined> = {};
    for (const { type, id } of records) {
      const [row] = await f.db.execute<Seen>(
        sql`SELECT ${readableCondition(scope, sql`${id}::uuid`)} AS readable,
          ${readableCondition(scope, sql`${id}::uuid`, "view", type)} AS typed,
          ${entityAccessLevel(scope, sql`${id}::uuid`)} AS level`,
      );
      seen[type] = row;
    }
    return seen;
  }
  async function readers(id: string) {
    const rows = await f.db.execute<{ id: string }>(
      sql`SELECT entity_id AS id FROM (${entityReaders(f.orgA, sql`${id}::uuid`)}) r`,
    );
    return rows.map((row) => row.id).sort();
  }

  for (const apps of [
    { tasks: "enabled", crm: "enabled" },
    { tasks: "disabled", crm: "enabled" },
    { tasks: "enabled", crm: "missing" },
    { tasks: "missing", crm: "disabled" },
  ] as const) {
    await setApps(f.orgA, {
      calendar: "missing",
      tables: "missing",
      interfaces: "missing",
      ...apps,
    });
    const shown = (app: "tasks" | "crm" | null) => app === null || apps[app] === "enabled";
    const want = Object.fromEntries(
      records.map(({ type, app, level }) => [
        type,
        { readable: shown(app), typed: shown(app), level: shown(app) ? level : null },
      ]),
    );
    // Bob's agent uses Bob's grants.
    expect(await seenBy(f.bob)).toEqual(want);
    expect(await seenBy(agent.actorId)).toEqual(want);
    for (const { id, app } of records)
      expect(await readers(id)).toEqual(shown(app) ? [f.alice, f.bob].sort() : []);

    const bob = f.forActor(f.bob);
    expect((await bob.projects.list()).map((row) => row.entityId)).toEqual(
      apps.tasks === "enabled" ? [project.entityId] : [],
    );
    expect(
      (await bob.links.list(contact.entityId))
        .map((link) =>
          link.sourceEntityId === contact.entityId ? link.targetEntityId : link.sourceEntityId,
        )
        .sort(),
    ).toEqual(
      [
        ...(apps.tasks === "enabled" ? [task.entityId] : []),
        ...(apps.crm === "enabled" ? [deal.entityId] : []),
      ].sort(),
    );
  }
});

test("each access check names organization_apps once, in text that does not depend on the data", () => {
  const scope = { organizationId: f.orgA, actorEntityId: crypto.randomUUID() };
  const other = { organizationId: f.orgB, actorEntityId: crypto.randomUUID() };
  const statement = (fragment: SQL) => dialect.sqlToQuery(sql`SELECT ${fragment}`);
  const uses = (text: string) => text.match(/organization_apps/g)?.length ?? 0;

  const app = statement(entityAppsEnabled(scope.organizationId, sql`t`));
  expect(uses(app.sql)).toBe(1);
  // The gated types and their apps are part of the text, not parameters.
  expect(app.params).toEqual([scope.organizationId]);

  // A readable check has two branches, grants and member-edited containers, with one check each.
  const readable = statement(readableCondition(scope, sql`x`));
  expect(uses(readable.sql)).toBe(2);
  expect(readable.sql).toBe(statement(readableCondition(other, sql`x`)).sql);
  expect(uses(statement(entityAccessLevel(scope, sql`x`)).sql)).toBe(1);
  expect(uses(statement(entityReaders(scope.organizationId, sql`x`)).sql)).toBe(1);
});
