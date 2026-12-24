import { createDatabase } from "../client";
import { rootEntityValues } from "../core/entities/identity";
import { entities } from "../core/entities/schema";
import type { Database } from "../core/executor";
import { fieldColumnName, workspaceSchemaName } from "../core/objects/storage/names";
import { organization } from "../core/organizations/schema";
import { copyWorkspaceTables } from "../features/workspace-schema/copy";
import { sharedTables } from "../features/workspace-schema/runtime-access";
import { testDatabase } from "../testing/database/connection";
import { createTestDatabases } from "../testing/database/databases";
import { withMigrationUpgrade } from "../testing/database/migration-upgrade";
import { rejection } from "../testing/rejection";
import { grantRepository, runtimeLogin } from "../testing/workspace-runtime";
import { assertWorkspaceRuntimeReady, verifyWorkspaceRuntime } from "../trusted";
import {
  type MaintenanceConnection,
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

async function isolatedDatabase(configured = true) {
  const databases = await createTestDatabases(1);
  const connectionString = databases.connections[0]!;
  const { target } = maintenanceOptions(connectionString, []);
  const maintenanceURL = new URL(connectionString);
  maintenanceURL.searchParams.set("search_path", "pg_catalog");
  const { name, role, create, startup } = runtimeLogin();
  const other = sql.identifier(`${name}_old`);
  const fixture = {
    name,
    role,
    other,
    startup,
    async [Symbol.asyncDispose]() {
      await databases.close();
      await testDatabase.execute(sql`DROP ROLE IF EXISTS ${role}, ${other}`);
    },
    inspect: (connection?: MaintenanceConnection) =>
      runMaintenance(maintenanceURL.href, [], connection),
    apply: (connection?: MaintenanceConnection) =>
      runMaintenance(
        maintenanceURL.href,
        ["--apply", "--writers-stopped", "--backup-verified", `--confirm-target=${target}`],
        connection,
      ),
    async connect<T>(work: (db: Database) => Promise<T>) {
      const { db, close } = createDatabase({ connectionString, maxConnections: 1 });
      try {
        return await work(db);
      } finally {
        await close();
      }
    },
  };
  try {
    await fixture.connect(async (db) => {
      await create(db);
      if (configured) {
        await grantRepository(db, role);
        await db.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`);
      }
    });
    return fixture;
  } catch (error) {
    await fixture[Symbol.asyncDispose]();
    throw error;
  }
}

const first = { id: "first", name: "First", slug: "first" };
const second = { id: "second", name: "Second", slug: "second" };

test("0106 inventory and guarded apply still work without ACL helpers", async () => {
  await withMigrationUpgrade(
    async (client, upgrade) => {
      await upgrade();
      await client`INSERT INTO organization(id,name,slug) VALUES ('first','First','first')`;
      await client`DELETE FROM public.workspace_schemas WHERE organization_id = 'first'`;
    },
    "0106_project_audience",
    async (connection) => {
      const result = await runMaintenance(connection, []);
      expect(result.runtime.status).toBe("pre-0107");
      expect(result.organizations[0]?.status).toBe("absent");
      const applied = await runMaintenance(connection, [
        "--apply",
        "--writers-stopped",
        "--backup-verified",
        `--confirm-target=${result.target}`,
      ]);
      expect(applied.organizations[0]).toMatchObject({
        status: "bound",
        contactStatus: "bound",
        runtimeAcl: "pre-0107",
      });
    },
  );
}, 180_000);

test("0107 requires explicit owner configuration and repairs only missing workspace grants", async () => {
  await using fixture = await isolatedDatabase(false);
  const { role, name } = fixture;
  expect((await fixture.inspect()).runtime.status).toBe("unconfigured");
  expect((await rejection(fixture.apply())).message).toContain("unconfigured");
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  expect((await rejection(fixture.apply())).message).toContain("unsafe");
  await fixture.connect((db) => grantRepository(db, role));
  const before = await fixture.inspect();
  expect(before.runtime).toMatchObject({ status: "configured", role: name });
  expect(before.organizations[0]?.runtimeAcl).toBe("missing");
  expect(await fixture.inspect()).toEqual(before);
  const applied = await fixture.apply();
  expect(applied.organizations[0]?.runtimeAcl).toBe("safe");
  const schema = sql.identifier(applied.organizations[0]!.schema);
  await fixture.connect(async (db) => {
    expect((await verifyWorkspaceRuntime(db, first.id)).status).toBe("unsafe");
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE ${role}`);
      expect(await verifyWorkspaceRuntime(tx, first.id)).toMatchObject({
        status: "safe",
        role: name,
      });
      expect((await verifyWorkspaceRuntime(tx, second.id)).status).toBe("absent");
      await tx.execute(sql`SELECT FROM ${schema}.contacts LIMIT 0`);
      await tx.execute(
        sql`SELECT organization_id, parent_task_entity_id, project_entity_id FROM public.tasks LIMIT 0`,
      );
      await tx.execute(sql`UPDATE ${schema}.tasks SET description = NULL WHERE false`);
      expect(
        await rejection(tx.transaction((sp) => sp.execute(sql`SELECT FROM ${schema}.entity_keys`))),
      ).toMatchObject({ cause: { code: "42501" } });
    });
    await db.execute(sql`REVOKE DELETE ON ${schema}.contact_urls FROM ${role}`);
  });
  const missing = await fixture.inspect();
  expect(missing.organizations[0]?.runtimeAcl).toBe("missing");
  expect(() => verifyFinalInventory(applied.organizations, missing.organizations)).toThrow("ACL");
  expect(await fixture.apply()).toEqual(applied);
});

test("startup checks every workspace and purge distinguishes a missing binding from deletion", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values([first, second]);
    await db.execute(
      sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${second.id}`,
    );
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE ${fixture.role}`);
      expect((await verifyWorkspaceRuntime(tx, first.id)).status).toBe("safe");
      expect((await verifyWorkspaceRuntime(tx, second.id)).status).toBe("missing");
    });
    expect((await rejection(fixture.startup())).message).toContain("missing");
  });
  await fixture.apply();
  await fixture.connect(async (db) => {
    await db.execute(sql`REVOKE DELETE ON public.organization FROM ${fixture.role}`);
    await db.transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE ${fixture.role}`);
      expect((await verifyWorkspaceRuntime(tx, second.id)).status).toBe("unsafe");
    });
  });
});

test("startup rejects an owner session using SET ROLE while owner maintenance remains available", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.startup();
  await fixture.connect(async (db) => {
    await db.execute(sql`SET ROLE ${fixture.role}`);
    expect((await rejection(assertWorkspaceRuntimeReady(db))).message).toContain("unsafe");
  });
  expect((await fixture.inspect()).runtime.status).toBe("configured");
});

test("startup rejects unexpected shared table and column grants", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.execute(sql`GRANT SELECT ON drizzle.__drizzle_migrations TO ${fixture.role}`);
    expect((await rejection(fixture.startup())).message).toContain("unsafe");
    await db.execute(sql`REVOKE SELECT ON drizzle.__drizzle_migrations FROM ${fixture.role}`);
    // Simulate a new shared table outside the API manifest without creating a fixture table.
    await db.execute(sql`ALTER TABLE drizzle.__drizzle_migrations SET SCHEMA public`);
    await fixture.startup();
    await db.execute(sql`GRANT SELECT (id) ON public.__drizzle_migrations TO ${fixture.role}`);
    expect((await rejection(fixture.startup())).message).toContain("unsafe");
    await db.execute(sql`REVOKE SELECT (id) ON public.__drizzle_migrations FROM ${fixture.role}`);
    await db.execute(sql`GRANT SELECT ON public.__drizzle_migrations TO PUBLIC`);
    expect((await rejection(fixture.startup())).message).toContain("unsafe");
  });
});

test("startup rejects owner fallback, residual data, lost identity enforcement and missing runtime access", async () => {
  await using fixture = await isolatedDatabase();
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  const { startup } = fixture;
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    expect((await rejection(assertWorkspaceRuntimeReady(db))).message).toContain("not ready");
    await seedLegacy(db);
  });
  expect((await rejection(startup())).message).toContain("not ready");
  await fixture.apply();
  await startup();
  await fixture.connect((db) =>
    db.execute(sql`ALTER TABLE ${schema}.entity_keys DISABLE TRIGGER protect_identity`),
  );
  expect((await rejection(startup())).message).toContain("not ready");
  await fixture.connect(async (db) => {
    await db.execute(sql`ALTER TABLE ${schema}.entity_keys ENABLE TRIGGER protect_identity`);
    await db.execute(
      sql`REVOKE UPDATE (write_revision) ON public.object_extension_schemas FROM ${fixture.role}`,
    );
  });
  expect((await rejection(startup())).message).toContain("not ready");
});

test("startup rejects an activated workspace with a missing typed catalog column", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    const id = crypto.randomUUID();
    const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
    await db.insert(organization).values(first);
    await db.execute(
      sql`INSERT INTO public.object_extension_schemas (organization_id,object_key) VALUES (${first.id},'contact')`,
    );
    await db.execute(sql`INSERT INTO public.object_extension_fields (organization_id,object_key,field_id,owner,definition)
      VALUES (${first.id},'contact',${id},'workspace',jsonb_build_object('id',${id}::text,'type','date'))`);
    await fixture.startup();
    await db.execute(
      sql`ALTER TABLE ${schema}.contacts DROP COLUMN ${sql.identifier(fieldColumnName(id))}`,
    );
    expect((await rejection(fixture.startup())).message).toContain("not ready");
  });
});

test("disabled lifecycle triggers and unsafe default privileges prevent new grants", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`ALTER TABLE public.organization DISABLE TRIGGER provision_workspace`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`ALTER TABLE public.organization ENABLE TRIGGER provision_workspace`);
    await db.execute(sql`ALTER DEFAULT PRIVILEGES GRANT SELECT ON TABLES TO PUBLIC`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  expect((await rejection(fixture.apply())).message).toContain("unsafe");
});

test("stale access in a later workspace blocks all new grants before cutover", async () => {
  await using fixture = await isolatedDatabase(false);
  const { role, other } = fixture;
  const schema = sql.identifier(workspaceSchemaName({ organizationId: second.id }));
  await fixture.connect(async (db) => {
    await db.insert(organization).values([first, second]);
    await db.execute(sql`CREATE ROLE ${other} NOLOGIN`);
    await db.execute(sql`GRANT SELECT (description) ON ${schema}.tasks TO ${other}`);
    await grantRepository(db, role);
    await db.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${role}`);
  });
  const before = await fixture.inspect();
  expect(before.organizations.map((o) => o.runtimeAcl)).toEqual(["missing", "unsafe"]);
  expect((await rejection(fixture.apply())).message).toContain("unsafe");
  expect(await fixture.inspect()).toEqual(before);
});

test("rotation, column leaks, delegation and unsafe role grants stop apply without revoking access", async () => {
  await using fixture = await isolatedDatabase();
  const { role, other } = fixture;
  const schema = sql.identifier(workspaceSchemaName({ organizationId: first.id }));
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`GRANT SELECT (entity_id) ON ${schema}.entity_keys TO ${role}`);
  });
  expect((await fixture.inspect()).organizations[0]?.runtimeAcl).toBe("unsafe");
  expect((await rejection(fixture.apply())).message).toContain("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`REVOKE SELECT (entity_id) ON ${schema}.entity_keys FROM ${role}`);
    await db.execute(sql`GRANT UPDATE ON ${schema}.tasks TO ${role} WITH GRANT OPTION`);
  });
  expect((await fixture.inspect()).organizations[0]?.runtimeAcl).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`REVOKE GRANT OPTION FOR UPDATE ON ${schema}.tasks FROM ${role}`);
    await db.execute(sql`CREATE ROLE ${other} NOLOGIN`);
    await db.execute(sql`GRANT EXECUTE ON FUNCTION public.workspace_runtime_role() TO ${other}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`REVOKE EXECUTE ON FUNCTION public.workspace_runtime_role() FROM ${role}`);
    const shared = [...Object.values(sharedTables).flat(), "meeting_usage_sessions"];
    await db.execute(
      sql`REVOKE ALL ON ${sql.join(
        shared.map((table) => sql`public.${sql.identifier(table)}`),
        sql`, `,
      )} FROM ${role}`,
    );
    await grantRepository(db, other);
    await db.execute(
      sql`REVOKE SELECT (parent_task_entity_id, project_entity_id) ON public.tasks FROM ${role}`,
    );
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect((db) =>
    db.execute(sql`REVOKE SELECT (organization_id) ON public.projects,
    public.tasks, public.contacts, public.companies, public.contact_interactions, public.contact_identifiers,
    public.contact_urls, public.contact_addresses, public.contact_affiliations,
    public.interaction_participants FROM ${role}`),
  );
  const rotated = await fixture.inspect();
  expect(rotated.runtime.status).toBe("configured");
  expect(rotated.organizations[0]?.runtimeAcl).toBe("unsafe");
  expect((await rejection(fixture.apply())).message).toContain("unsafe");
  expect(await fixture.inspect()).toEqual(rotated);
  await fixture.connect(async (db) => {
    const [row] =
      await db.execute(sql`SELECT has_schema_privilege(${fixture.name}, ${rotated.organizations[0]!.schema}, 'USAGE') AS old_access,
      has_schema_privilege(${fixture.name + "_old"}, ${rotated.organizations[0]!.schema}, 'USAGE') AS new_access`);
    expect(row).toEqual({ old_access: true, new_access: false });
    await db.execute(sql`DROP FUNCTION public.grant_workspace_runtime(text)`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
});

test("catalog revision, registry, role membership and lifecycle ownership drift block reconciliation", async () => {
  await using fixture = await isolatedDatabase();
  const { role, other } = fixture;
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await db.execute(sql`CREATE ROLE ${other} NOLOGIN`);
    await db.execute(sql`REVOKE UPDATE (revision) ON public.object_extension_schemas FROM ${role}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`GRANT UPDATE (revision) ON public.object_extension_schemas TO ${role}`);
    await db.execute(sql`REVOKE SELECT ON public.workspace_schemas FROM ${role}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`GRANT SELECT ON public.workspace_schemas TO ${role}`);
    await db.execute(sql`GRANT ${role} TO ${other}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`REVOKE ${role} FROM ${other}`);
    await db.execute(sql`GRANT ${other} TO ${role}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  await fixture.connect(async (db) => {
    await db.execute(sql`REVOKE ${other} FROM ${role}`);
    await db.execute(sql`ALTER FUNCTION public.drop_workspace_contacts() OWNER TO ${other}`);
  });
  expect((await fixture.inspect()).runtime.status).toBe("unsafe");
  expect((await rejection(fixture.apply())).message).toContain("unsafe");
});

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

test("injected maintenance verifies the caller session and still refuses competing sessions", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    const [session] = await db.execute(sql`SELECT pg_backend_pid() AS pid`);
    const connection: MaintenanceConnection = {
      db,
      async verify(tx) {
        const [current] = await tx.execute(sql`SELECT pg_backend_pid() AS pid`);
        if (current?.pid !== session?.pid) throw new Error("Unexpected session");
      },
    };
    const wrongIdentity: MaintenanceConnection = {
      db,
      async verify() {
        throw new Error("Wrong identity");
      },
    };
    expect((await rejection(fixture.inspect(wrongIdentity))).message).toBe("Wrong identity");
    expect((await rejection(fixture.apply(wrongIdentity))).message).toBe("Wrong identity");
    expect(await fixture.inspect(connection)).toEqual(await fixture.inspect());
    await fixture.connect(async (other) => {
      await other.execute(sql`SELECT 1`);
      expect((await rejection(fixture.apply(connection))).message).toContain(
        "Other database sessions",
      );
    });
    expect((await fixture.apply(connection)).applied).toBe(true);
    expect(await db.select().from(organization)).toHaveLength(1);
  });
});

test("the injected fence can stop a copy before work or roll it back before commit and retry", async () => {
  await using fixture = await isolatedDatabase();
  await fixture.connect(async (db) => {
    await db.insert(organization).values(first);
    await seedLegacy(db);
    const before = await fixture.inspect();
    for (const remaining of [1, 0]) {
      let interrupted = false;
      const error = await rejection(
        fixture.apply({
          db,
          async verify(tx) {
            const [state] = await tx.execute(sql`
              SELECT current_setting('transaction_read_only') = 'off' AS copying,
                (SELECT count(*)::int FROM public.tasks) AS remaining
            `);
            if (state?.copying && state.remaining === remaining) {
              interrupted = true;
              throw new Error("Fence lost");
            }
          },
        }),
      );
      expect(interrupted).toBe(true);
      expect(error.message).toMatch(/organization "first".*retry/);
      expect(await fixture.inspect()).toEqual(before);
    }
    let verifiedFinalInventory = false;
    const applied = await fixture.apply({
      db,
      async verify(tx) {
        const [state] = await tx.execute(sql`
          SELECT current_setting('transaction_read_only') = 'on'
            AND NOT EXISTS (SELECT FROM public.tasks) AS finished
        `);
        if (state?.finished) verifiedFinalInventory = true;
      },
    });
    expect(verifiedFinalInventory).toBe(true);
    expect(applied.organizations[0]?.legacy.tasks).toBe(0);
  });
  expect((await fixture.apply()).organizations[0]?.legacy.tasks).toBe(0);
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
    runtimeAcl: "safe" as const,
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
    // Isolate a structural interruption. A grant on an unexpected table blocks the whole run.
    await db.execute(sql`REVOKE ALL ON ${schema}.tasks FROM ${fixture.role}`);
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
