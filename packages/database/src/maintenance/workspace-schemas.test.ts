import { createDatabase } from "../client";
import { rootEntityValues } from "../core/entities/identity";
import { entities } from "../core/entities/schema";
import type { Database } from "../core/executor";
import { workspaceSchemaName } from "../core/objects/storage/names";
import { organization } from "../core/organizations/schema";
import { copyWorkspaceTables } from "../features/workspace-schema/copy";
import { createTestDatabases } from "../testing/database/databases";
import { rejection } from "../testing/rejection";
import {
  maintenanceOptions,
  requireShutdown,
  runMaintenance,
  verifyFinalInventory,
} from "./workspace-schemas";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const url = "postgres://operator@localhost:5433/example_test";
const flags = [
  "--apply",
  "--writers-stopped",
  "--backup-verified",
  "--confirm-target=localhost:5433/example_test",
];

test("apply requires every acknowledgement and the exact target", () => {
  expect(maintenanceOptions(url, [])).toEqual({
    target: "localhost:5433/example_test",
    database: "example_test",
    apply: false,
  });
  expect(maintenanceOptions(url, flags).apply).toBe(true);
  for (const flag of flags)
    expect(() =>
      maintenanceOptions(
        url,
        flags.filter((value) => value !== flag),
      ),
    ).toThrow("Apply requires");
  for (const other of [
    "remote:5433/example_test",
    "localhost:5432/example_test",
    "localhost:5433/other_test",
  ])
    expect(() => maintenanceOptions(`postgres://${other}`, flags)).toThrow("Apply requires");
  expect(() => maintenanceOptions(url, [...flags, "--force"])).toThrow("Apply requires");
});

async function isolatedDatabase() {
  const databases = await createTestDatabases(1);
  const connectionString = databases.connections[0]!;
  const { target } = maintenanceOptions(connectionString, []);
  const maintenanceURL = new URL(connectionString);
  maintenanceURL.searchParams.set("search_path", "pg_catalog");
  return {
    [Symbol.asyncDispose]: databases.close,
    inspect: () => runMaintenance(maintenanceURL.href, []),
    apply: () =>
      runMaintenance(maintenanceURL.href, [
        "--apply",
        "--writers-stopped",
        "--backup-verified",
        `--confirm-target=${target}`,
      ]),
    async connect<T>(work: (db: Database) => Promise<T>) {
      const { db, close } = createDatabase({ connectionString });
      try {
        return await work(db);
      } finally {
        await close();
      }
    },
  };
}

const first = { id: "first", name: "First", slug: "first" };
const second = { id: "second", name: "Second", slug: "second" };

async function seedLegacy(db: Database) {
  const project = rootEntityValues(first.id, "project");
  const task = { ...rootEntityValues(first.id, "task"), accessEntityId: project.entityId };
  await db.insert(entities).values([project, task]);
  await db.execute(sql`INSERT INTO public.projects (organization_id, entity_id)
    VALUES (${first.id}, ${project.entityId})`);
  await db.execute(sql`INSERT INTO public.tasks (organization_id, entity_id, project_entity_id)
    VALUES (${first.id}, ${task.entityId}, ${project.entityId})`);
  return task.entityId;
}

async function seedContacts(db: Database) {
  const contact = rootEntityValues(first.id, "contact");
  const company = rootEntityValues(first.id, "company");
  await db.insert(entities).values([contact, company]);
  await db.execute(sql`INSERT INTO public.contacts (organization_id, entity_id, given_name)
    VALUES (${first.id}, ${contact.entityId}, 'Ada')`);
  await db.execute(sql`INSERT INTO public.companies (organization_id, entity_id, entity_type)
    VALUES (${first.id}, ${company.entityId}, 'company')`);
  await db.execute(sql`INSERT INTO public.contact_affiliations (id, organization_id, contact_entity_id, company_entity_id)
    VALUES (${crypto.randomUUID()}, ${first.id}, ${contact.entityId}, ${company.entityId})`);
  return contact.entityId;
}

test("inventory works with another connected session but apply refuses even an idle client", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values([first, second]);
    await seedLegacy(db);
    await seedContacts(db);
    const result = await fixture.inspect();
    expect(result.applied).toBe(false);
    expect(result.organizations).toMatchObject([
      {
        organizationId: first.id,
        legacy: { projects: 1, tasks: 1 },
        status: "bound",
        contactLegacy: {
          contacts: 1,
          companies: 1,
          contact_affiliations: 1,
          contact_identifiers: 0,
          contact_addresses: 0,
          contact_urls: 0,
          contact_interactions: 0,
          interaction_participants: 0,
          payloads: 0,
        },
      },
      {
        organizationId: second.id,
        legacy: { projects: 0, tasks: 0 },
        status: "bound",
        contactLegacy: { contacts: 0, companies: 0, contact_affiliations: 0 },
      },
    ]);
    expect((await rejection(fixture.apply())).message).toContain("Other database sessions");
    expect(await fixture.inspect()).toEqual(result);
    expect(await db.select().from(organization)).toHaveLength(2);
  });
});

test("shutdown guard rejects read committed and detects a new writer before commit", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    const weak = await rejection(
      db.transaction(requireShutdown, { isolationLevel: "read committed" }),
    );
    expect(weak.message).toContain("repeatable read");
    await db.insert(organization).values([first, second]);
    const interrupted = await rejection(
      db.transaction(
        async (tx) => {
          await requireShutdown(tx);
          await tx.execute(
            sql`UPDATE public.organization SET name = 'Rollback' WHERE id = ${first.id}`,
          );
          await fixture.connect(async (other) => {
            await other.execute(
              sql`UPDATE public.organization SET name = 'Writer' WHERE id = ${second.id}`,
            );
            await requireShutdown(tx);
          });
        },
        { isolationLevel: "repeatable read" },
      ),
    );
    expect(interrupted.message).toContain("Other database sessions");
    expect(
      await db.select({ name: organization.name }).from(organization).orderBy(organization.id),
    ).toEqual([{ name: first.name }, { name: "Writer" }]);
  });
});

test("inventory distrusts occupied namespaces, incorrect registry bindings and foreign owners", async () => {
  await using fixture = await isolatedDatabase();
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  await fixture.connect(async (db) => {
    await db.insert(organization).values([first, second]);
    await db.execute(sql`ALTER SCHEMA ${schema} OWNER TO pg_database_owner`);
    await db.execute(
      sql`UPDATE public.workspace_schemas SET schema_name = 'wrong' WHERE organization_id = ${second.id}`,
    );
  });
  expect((await fixture.inspect()).organizations.map((org) => org.status)).toEqual([
    "untrusted",
    "untrusted",
  ]);
  expect((await rejection(fixture.apply())).message).toContain("untrusted");
  await fixture.connect(async (db) => {
    await db.execute(sql`ALTER SCHEMA ${schema} OWNER TO CURRENT_USER`);
    await db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${first.id}`);
    await db.execute(sql`CREATE SCHEMA ${schema}`);
  });
  expect((await fixture.inspect()).organizations[0]?.status).toBe("untrusted");
});

test("readiness distinguishes a task-only identity upgrade from an untrusted key relation", async () => {
  await using fixture = await isolatedDatabase();
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${first.id}`);
    await db.execute(
      sql`SELECT public.provision_workspace_tables(${first.id}, public.workspace_schema_name(${first.id}))`,
    );
    await db.execute(sql`ALTER TABLE IF EXISTS ${schema}.entity_keys RENAME TO previous_keys`);
  });
  expect((await fixture.inspect()).organizations[0]).toMatchObject({
    status: "bound",
    contactStatus: "absent",
    identityStatus: "upgrade-required",
  });
  await fixture.connect((db) =>
    db.execute(sql`CREATE VIEW ${schema}.entity_keys AS SELECT 1 AS id`),
  );
  expect((await fixture.inspect()).organizations[0]?.identityStatus).toBe("untrusted");
  expect((await rejection(fixture.apply())).message).toContain("identity is untrusted");
});

test("maintenance rejects public schemas writable by arbitrary roles", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect((db) => db.execute(sql`GRANT CREATE ON SCHEMA public TO PUBLIC`));
  expect((await rejection(fixture.inspect())).message).toContain("Unsafe CREATE grants");
  expect((await rejection(fixture.apply())).message).toContain("Unsafe CREATE grants");
});

test("final inventory rejects residual rows, payloads, missing tables and organization changes", () => {
  const org = {
    organizationId: first.id,
    schema: workspaceSchemaName({ organizationId: first.id }),
    legacy: { projects: 0, tasks: 0, payloads: 0 },
    destination: { projects: true, tasks: true },
    status: "bound" as const,
    identityStatus: "bound" as const,
    contactStatus: "bound" as const,
    contactDestination: [],
    contactLegacy: {
      contacts: 0,
      companies: 0,
      contact_affiliations: 0,
      contact_identifiers: 0,
      contact_addresses: 0,
      contact_urls: 0,
      contact_interactions: 0,
      interaction_participants: 0,
      payloads: 0,
    },
  };
  for (const key of ["projects", "tasks", "payloads"])
    expect(() =>
      verifyFinalInventory([org], [{ ...org, legacy: { ...org.legacy, [key]: 1 } }]),
    ).toThrow("Incomplete cutover");
  for (const status of ["absent", "incomplete", "untrusted"] as const)
    expect(() => verifyFinalInventory([org], [{ ...org, status }])).toThrow("Incomplete cutover");
  for (const identityStatus of ["absent", "incomplete", "untrusted", "upgrade-required"] as const)
    expect(() => verifyFinalInventory([org], [{ ...org, identityStatus }])).toThrow(
      "Incomplete cutover",
    );
  for (const key of Object.keys(org.contactLegacy))
    expect(() =>
      verifyFinalInventory([org], [{ ...org, contactLegacy: { ...org.contactLegacy, [key]: 1 } }]),
    ).toThrow("Incomplete contact cutover");
  for (const contactStatus of ["absent", "incomplete", "untrusted"] as const)
    expect(() => verifyFinalInventory([org], [{ ...org, contactStatus }])).toThrow(
      "Incomplete contact cutover",
    );
  expect(() => verifyFinalInventory([org], [])).toThrow("Organizations changed");
  expect(() => verifyFinalInventory([org], [{ ...org, organizationId: second.id }])).toThrow(
    "Organizations changed",
  );
});

test("a task-only binding accepts an absent contact group but rejects an occupied relation", async () => {
  await using fixture = await isolatedDatabase();
  const name = workspaceSchemaName({ organizationId: first.id });
  const schema = sql.identifier(name);
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${first.id}`);
    await db.execute(sql`SELECT public.provision_workspace_tables(${first.id}, ${name})`);
    await seedContacts(db);
  });
  expect((await fixture.inspect()).organizations[0]).toMatchObject({
    status: "bound",
    contactStatus: "absent",
    contactDestination: [],
  });
  await fixture.connect((db) => db.execute(sql`CREATE VIEW ${schema}.contacts AS SELECT 1 AS id`));
  expect((await fixture.inspect()).organizations[0]).toMatchObject({
    status: "bound",
    contactStatus: "untrusted",
  });
  expect((await rejection(fixture.apply())).message).toContain("Contact destination is untrusted");
  expect((await fixture.inspect()).organizations[0]?.contactLegacy.contacts).toBe(1);
});

test("maintenance rejects a lost contact group and an unregistered set of existing tables", async () => {
  await using fixture = await isolatedDatabase();
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  await fixture.connect(async (db) => {
    await db.insert(organization).values([first, second]);
    await db.execute(sql`DROP TABLE ${schema}.contacts, ${schema}.companies,
      ${schema}.contact_interactions, ${schema}.contact_affiliations, ${schema}.contact_urls,
      ${schema}.contact_addresses, ${schema}.contact_identifiers, ${schema}.interaction_participants`);
    await db.execute(sql`UPDATE public.workspace_schemas SET contacts_provisioned = false
      WHERE organization_id = ${second.id}`);
  });
  const before = await fixture.inspect();
  expect(before.organizations).toMatchObject([
    { organizationId: first.id, contactStatus: "incomplete", contactDestination: [] },
    { organizationId: second.id, contactStatus: "untrusted" },
  ]);
  expect((await rejection(fixture.apply())).message).toContain("Contact destination is incomplete");
  expect(await fixture.inspect()).toEqual(before);
});

test("contact cutover can follow task migration and recheck both groups without overwriting edits", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${first.id}`);
    await db.execute(
      sql`SELECT public.provision_workspace_tables(${first.id}, public.workspace_schema_name(${first.id}))`,
    );
    await seedLegacy(db);
    await copyWorkspaceTables(db, first.id);
  });
  const contactId = await fixture.connect(seedContacts);
  expect((await fixture.inspect()).organizations[0]).toMatchObject({
    status: "bound",
    legacy: { projects: 0, tasks: 0 },
    contactStatus: "absent",
    contactLegacy: { contacts: 1 },
  });
  const result = await fixture.apply();
  expect(result.organizations[0]).toMatchObject({
    status: "bound",
    contactStatus: "bound",
    contactLegacy: { contacts: 0, companies: 0, contact_affiliations: 0 },
  });
  expect(result.organizations[0]?.contactDestination).toHaveLength(8);
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  await fixture.connect((db) =>
    db.execute(
      sql`UPDATE ${schema}.contacts SET given_name = 'Edited' WHERE entity_id = ${contactId}`,
    ),
  );
  await fixture.apply();
  await fixture.connect(async (db) => {
    const [contact] = await db.execute(
      sql`SELECT given_name FROM ${schema}.contacts WHERE entity_id = ${contactId}`,
    );
    expect(contact?.given_name).toBe("Edited");
    await db.execute(
      sql`ALTER TABLE ${schema}.interaction_participants RENAME TO interrupted_participants`,
    );
  });
  expect((await fixture.inspect()).organizations[0]).toMatchObject({
    status: "bound",
    contactStatus: "incomplete",
  });
  expect((await rejection(fixture.apply())).message).toContain("Contact destination is incomplete");
});

test("a contact copy failure rolls back task cleanup in the same organization", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await seedLegacy(db);
    await db.insert(entities).values(rootEntityValues(first.id, "contact"));
  });
  expect((await rejection(fixture.apply())).message).toMatch(/organization "first".*retry/);
  expect((await fixture.inspect()).organizations[0]?.legacy).toMatchObject({
    projects: 1,
    tasks: 1,
  });
});

test("apply moves legacy rows into pre-provisioned tables and verifies retries without overwriting edits", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect((db) => db.insert(organization).values(first));
  await fixture.apply();
  const taskId = await fixture.connect(seedLegacy);
  const result = await fixture.apply();
  expect(result.organizations[0]?.legacy).toEqual({ projects: 0, tasks: 0, payloads: 0 });
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  await fixture.connect((db) =>
    db.execute(
      sql`UPDATE ${schema}.tasks SET description = 'Local edit' WHERE entity_id = ${taskId}`,
    ),
  );
  await fixture.apply();
  await fixture.connect(async (db) => {
    const [task] = await db.execute(
      sql`SELECT description FROM ${schema}.tasks WHERE entity_id = ${taskId}`,
    );
    expect(task?.description).toBe("Local edit");
    await db.execute(sql`INSERT INTO public.projects (organization_id, entity_id)
      SELECT organization_id, entity_id FROM ${schema}.projects`);
  });
  expect((await rejection(fixture.apply())).message).toMatch(/organization "first".*retry/);
  expect((await fixture.inspect()).organizations[0]?.legacy.projects).toBe(1);
});

test("cutover commits earlier organizations, stops at a partial destination and resumes after repair", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect((db) => db.insert(organization).values(second));
  const initial = await fixture.apply();
  const schema = sql.identifier(initial.organizations[0]!.schema);
  await fixture.connect(async (db) => {
    await db.execute(sql`ALTER TABLE ${schema}.tasks RENAME TO interrupted_tasks`);
    await db.insert(organization).values(first);
    await db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${first.id}`);
  });
  expect((await fixture.inspect()).organizations.map((org) => org.status)).toEqual([
    "absent",
    "incomplete",
  ]);
  expect((await rejection(fixture.apply())).message).toMatch(/organization "second".*retry/);
  expect((await fixture.inspect()).organizations).toMatchObject([
    { organizationId: "first", status: "bound", destination: { projects: true, tasks: true } },
    {
      organizationId: "second",
      status: "incomplete",
      destination: { projects: true, tasks: false },
    },
  ]);
  await fixture.connect((db) =>
    db.execute(sql`ALTER TABLE ${schema}.interrupted_tasks RENAME TO tasks`),
  );
  const resumed = await fixture.apply();
  expect(resumed.applied).toBe(true);
  expect(resumed.organizations.map((org) => org.status)).toEqual(["bound", "bound"]);
});
