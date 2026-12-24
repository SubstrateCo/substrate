import { workspaceSchemaName } from "../../core/objects/storage/names";
import { freshDatabase, setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { provisionWorkspaceTables } from "./provision";
import { provisionWorkspaceContacts } from "./provision-contacts";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();
const name = (organizationId: string) => workspaceSchemaName({ organizationId });
const a = sql.identifier(name(f.orgA));
const tables = sql`('contacts', 'companies', 'contact_interactions', 'contact_identifiers',
  'contact_addresses', 'contact_urls', 'contact_affiliations', 'interaction_participants')`;

test("a bound workspace upgrades atomically without replacing its identity keys", async () => {
  await f.db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${f.orgA}`);
  await provisionWorkspaceTables(f.db, f.orgA);
  const count = () =>
    f.db.execute(
      sql`SELECT FROM pg_tables WHERE schemaname = ${name(f.orgA)} AND tablename IN ${tables}`,
    );
  expect(await count()).toHaveLength(0);
  const error = await rejection(
    f.db.transaction(async (tx) => {
      await provisionWorkspaceContacts(tx, f.orgA);
      await tx.execute(sql`SELECT FROM ${a}.companies LIMIT 0`);
      expect(
        await tx.execute(sql`SELECT FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
          WHERE l.pid = pg_backend_pid() AND l.granted
            AND c.relnamespace = ${name(f.orgB)}::regnamespace`),
      ).toHaveLength(0);
      throw new Error("cancel upgrade");
    }),
  );
  expect(error.message).toBe("cancel upgrade");
  expect(await count()).toHaveLength(0);
  await provisionWorkspaceContacts(f.db, f.orgA);
  expect(await count()).toHaveLength(8);
  expect(
    await f.db.execute(sql`SELECT FROM ${a}.entity_keys WHERE actor_entity_id = ${f.alice}`),
  ).toHaveLength(1);
});

test("organization creation preserves contact index names, expressions, predicates and ordering", async () => {
  const org = `new ' " 会社`;
  await f.db.execute(sql`INSERT INTO organization (id, name, slug) VALUES (${org}, 'Org', 'new')`);
  const indexes = (ns: string) =>
    f.db.execute(sql`SELECT tablename, indexname, indexdef LIKE 'CREATE UNIQUE%' AS is_unique,
      split_part(indexdef, ' USING ', 2) AS definition
      FROM pg_indexes WHERE schemaname = ${ns} AND tablename IN ${tables} ORDER BY indexname`);
  expect([...(await indexes(name(org)))]).toEqual([...(await indexes("public"))]);
  const keys = await f.db.execute(sql`SELECT parent.relname AS target, count(*)::int AS n
    FROM pg_constraint fk JOIN pg_class child ON child.oid = fk.conrelid
    JOIN pg_class parent ON parent.oid = fk.confrelid
    WHERE child.relnamespace = ${name(org)}::regnamespace AND child.relname IN ${tables}
      AND fk.contype = 'f' AND parent.relnamespace = child.relnamespace
    GROUP BY parent.relname ORDER BY parent.relname`);
  expect([...keys]).toEqual([
    { target: "companies", n: 1 },
    { target: "contact_interactions", n: 1 },
    { target: "contacts", n: 5 },
    { target: "entity_keys", n: 4 },
  ]);
  expect(
    await f.db
      .execute(sql`SELECT FROM pg_constraint fk JOIN pg_class child ON child.oid = fk.conrelid
      JOIN pg_class parent ON parent.oid = fk.confrelid
      WHERE child.relnamespace = ${name(org)}::regnamespace AND child.relname IN ${tables}
        AND fk.contype = 'f' AND parent.relnamespace <> child.relnamespace`),
  ).toHaveLength(0);
});

test("local contacts enforce scope, root type, creator membership and normalized uniqueness", async () => {
  const contact = crypto.randomUUID();
  const interaction = crypto.randomUUID();
  const bareActor = crypto.randomUUID();
  await f.db
    .execute(sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
    VALUES (${f.orgA}, ${contact}, 'contact', ${contact}),
           (${f.orgA}, ${interaction}, 'contact_interaction', ${interaction}),
           (${f.orgA}, ${bareActor}, 'actor', ${bareActor})`);
  const addContact = (org: string, id: string) =>
    f.db.execute(sql`INSERT INTO ${a}.contacts (organization_id, entity_id)
      VALUES (${org}, ${id}) RETURNING extension_version`);
  const fk = { cause: { code: "23503" } };
  expect(await rejection(addContact(f.orgB, contact))).toMatchObject({ cause: { code: "23514" } });
  expect(await rejection(addContact(f.orgA, interaction))).toMatchObject(fk);
  expect((await addContact(f.orgA, contact))[0]).toEqual({ extension_version: 0 });
  const addInteraction = (creator: string) =>
    f.db.execute(sql`INSERT INTO ${a}.contact_interactions
      (organization_id, entity_id, entity_type, kind, occurred_at, summary, origin, created_by_actor_entity_id)
      VALUES (${f.orgA}, ${interaction}, 'contact_interaction', 'note', now(), 'Call', 'manual', ${creator})
      RETURNING extension_version`);
  expect(await rejection(addInteraction(f.outsider))).toMatchObject(fk);
  expect(await rejection(addInteraction(bareActor))).toMatchObject(fk);
  expect(await rejection(addInteraction(contact))).toMatchObject(fk);
  expect((await addInteraction(f.alice))[0]).toEqual({ extension_version: 0 });
  const email = (value: string) =>
    f.db.execute(sql`INSERT INTO ${a}.contact_identifiers
      (id, organization_id, contact_entity_id, type, value, normalized_value)
      VALUES (${crypto.randomUUID()}, ${f.orgA}, ${contact}, 'email', ${value}, 'a@example.org')`);
  await email("A@example.org");
  await provisionWorkspaceContacts(f.db, f.orgA);
  expect(await rejection(email("a@example.org"))).toMatchObject({
    cause: { code: "23505", constraint_name: "contact_identifiers_value_unique" },
  });
  await f.db.execute(sql`DELETE FROM public.entities WHERE entity_id = ${contact}`);
  expect(await f.db.execute(sql`SELECT FROM ${a}.contact_identifiers`)).toHaveLength(0);
});

test("contact cleanup refuses external dependencies and rolls back the binding deletion", async () => {
  await f.db.transaction(async (tx) => {
    await tx.execute(
      sql`CREATE VIEW public.contact_dependency AS SELECT entity_id FROM ${a}.contacts`,
    );
    const remove = sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${f.orgA}`;
    expect(await rejection(tx.transaction((sp) => sp.execute(remove)))).toMatchObject({
      cause: { code: "2BP01" },
    });
    await tx.execute(sql`SELECT FROM public.contact_dependency LIMIT 0`);
    await tx.execute(sql`DROP VIEW public.contact_dependency`);
    await tx.execute(remove);
    expect(
      await tx.execute(sql`SELECT FROM pg_namespace WHERE nspname = ${name(f.orgA)}`),
    ).toHaveLength(0);
  });
});

test("losing the entire contact group cannot turn a retry into first provisioning", async () => {
  const error = await rejection(
    f.db.transaction(async (tx) => {
      await tx.execute(sql`DROP TABLE ${a}.contacts, ${a}.companies, ${a}.contact_interactions,
        ${a}.contact_identifiers, ${a}.contact_addresses, ${a}.contact_urls,
        ${a}.contact_affiliations, ${a}.interaction_participants RESTRICT`);
      expect(
        await rejection(tx.transaction((sp) => provisionWorkspaceContacts(sp, f.orgA))),
      ).toMatchObject({ cause: { message: "Invalid workspace contact group" } });
      expect(
        await tx.execute(sql`SELECT FROM pg_tables WHERE schemaname = ${name(f.orgA)}
          AND tablename IN ${tables}`),
      ).toHaveLength(0);
      throw new Error("restore dropped tables");
    }),
  );
  expect(error.message).toBe("restore dropped tables");
});

test("an unexpected contact table blocks both provisioning and cleanup", async () => {
  await f.db.transaction(async (tx) => {
    const remove = sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${f.orgA}`;
    await tx.execute(remove);
    await provisionWorkspaceTables(tx, f.orgA);
    await tx.execute(sql`CREATE TABLE ${a}.contacts (unrelated text)`);
    for (const action of [
      () => tx.transaction((sp) => provisionWorkspaceContacts(sp, f.orgA)),
      () => tx.transaction((sp) => sp.execute(remove)),
    ]) {
      expect(await rejection(action())).toMatchObject({
        cause: { message: "Invalid workspace contact group" },
      });
    }
    await tx.execute(sql`DROP TABLE ${a}.contacts`);
    await provisionWorkspaceContacts(tx, f.orgA);
  });
});

test("fixture reset clears public and workspace contact data without rebuilding the baseline", async () => {
  const contact = crypto.randomUUID();
  const company = crypto.randomUUID();
  const interaction = crypto.randomUUID();
  await f.db
    .execute(sql`INSERT INTO entities (organization_id, entity_id, entity_type, access_entity_id)
    VALUES (${f.orgA}, ${contact}, 'contact', ${contact}),
           (${f.orgA}, ${company}, 'company', ${company}),
           (${f.orgA}, ${interaction}, 'contact_interaction', ${interaction})`);
  for (const schema of [sql.identifier("public"), a]) {
    await f.db.execute(sql`WITH c AS (
      INSERT INTO ${schema}.contacts (organization_id, entity_id) VALUES (${f.orgA}, ${contact})
    ), business AS (
      INSERT INTO ${schema}.companies (organization_id, entity_id, entity_type)
      VALUES (${f.orgA}, ${company}, 'company')
    ), note AS (
      INSERT INTO ${schema}.contact_interactions
        (organization_id, entity_id, entity_type, kind, occurred_at, summary, origin, created_by_actor_entity_id)
      VALUES (${f.orgA}, ${interaction}, 'contact_interaction', 'note', now(), 'Call', 'manual', ${f.alice})
    ), email AS (
      INSERT INTO ${schema}.contact_identifiers (organization_id, contact_entity_id, type, value)
      VALUES (${f.orgA}, ${contact}, 'email', 'alice@example.org')
    ), address AS (
      INSERT INTO ${schema}.contact_addresses (organization_id, contact_entity_id, city)
      VALUES (${f.orgA}, ${contact}, 'Oslo')
    ), url AS (
      INSERT INTO ${schema}.contact_urls (organization_id, contact_entity_id, url)
      VALUES (${f.orgA}, ${contact}, 'https://example.org')
    ), affiliation AS (
      INSERT INTO ${schema}.contact_affiliations (organization_id, contact_entity_id, company_entity_id)
      VALUES (${f.orgA}, ${contact}, ${company})
    ) INSERT INTO ${schema}.interaction_participants
      (organization_id, contact_entity_id, interaction_entity_id, occurred_at)
      VALUES (${f.orgA}, ${contact}, ${interaction}, now())`);
  }
  const relations = () =>
    f.db.execute(sql`SELECT oid FROM pg_class WHERE relnamespace = ${name(f.orgA)}::regnamespace
      AND relname IN ${tables} ORDER BY relname`);
  const before = await relations();
  await freshDatabase();
  expect([...(await relations())]).toEqual([...before]);
  for (const schema of [sql.identifier("public"), a]) {
    expect(
      await f.db.execute(sql`SELECT 1 FROM ${schema}.contacts
      UNION ALL SELECT 1 FROM ${schema}.companies
      UNION ALL SELECT 1 FROM ${schema}.contact_interactions
      UNION ALL SELECT 1 FROM ${schema}.contact_identifiers
      UNION ALL SELECT 1 FROM ${schema}.contact_addresses
      UNION ALL SELECT 1 FROM ${schema}.contact_urls
      UNION ALL SELECT 1 FROM ${schema}.contact_affiliations
      UNION ALL SELECT 1 FROM ${schema}.interaction_participants`),
    ).toHaveLength(0);
  }
});
