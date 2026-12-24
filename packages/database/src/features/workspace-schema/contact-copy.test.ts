import { setArchived } from "../../core/entities/archive";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { workspaceValues } from "../../core/objects/storage/fields";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { RepositoryContext } from "../../core/repository-context";
import {
  companies,
  contactAddresses,
  contactAffiliations,
  contactIdentifiers,
  contactInteractions,
  contacts,
  contactUrls,
  entities,
  entityActivity,
  interactionParticipants,
  messageEntityReferences,
  objectExtensionFields,
  objectExtensionReferences,
  objectExtensionSchemas,
  objectExtensionValues,
} from "../../schema";
import { contextConversation } from "../../testing/context";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { copyWorkspaceContacts } from "./contact-copy";
import type { ContactKey } from "./contact-copy-schema";
import { provisionWorkspaceTables } from "./provision";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";

const f = setupDatabase();
const org = f.orgA;
const schema = workspaceSchemaName({ organizationId: org });
const local = sql.identifier(schema);
const option = { id: "018fa81e-FF00-7000-8000-000000000001", name: "A" };
const tags: ExtensionColumn = {
  id: crypto.randomUUID(),
  type: "multi_select",
  name: "Tags",
  options: [option],
};
const customer: ExtensionColumn = {
  id: crypto.randomUUID(),
  type: "record",
  name: "Client",
  types: ["company"],
  multiple: false,
};
const verified: ExtensionColumn = { id: crypto.randomUUID(), type: "checkbox", name: "Verified" };
const when: ExtensionColumn = { id: crypto.randomUUID(), type: "datetime", name: "When" };
type RowValues = (typeof objectExtensionValues.$inferSelect)["values"];
const counts = {
  contacts: 1,
  companies: 1,
  contact_interactions: 1,
  contact_identifiers: 1,
  contact_addresses: 1,
  contact_urls: 1,
  contact_affiliations: 1,
  interaction_participants: 1,
};

async function seed() {
  const ctx = new RepositoryContext(f.db, { organizationId: org, actorEntityId: f.alice });
  const contact = await ctx.createEntity("contact", { title: "Sam" });
  const company = await ctx.createEntity("company", { title: "Example" });
  const interaction = await ctx.createEntity("contact_interaction", { title: "Meet" });
  const detail = { organizationId: org, contactEntityId: contact.entityId };
  const occurredAt = new Date("2026-03-05T10:00:00Z");
  await f.db
    .insert(contacts)
    .values({ organizationId: org, entityId: contact.entityId, notes: "Full notes" });
  await f.db.insert(companies).values({
    organizationId: org,
    entityId: company.entityId,
    entityType: "company",
    summary: "Customer",
  });
  await f.db.insert(contactInteractions).values({
    organizationId: org,
    entityId: interaction.entityId,
    entityType: "contact_interaction",
    summary: "Details",
    kind: "meeting",
    occurredAt,
    origin: "calendar_event",
    sourceKey: "event:123",
    createdByActorEntityId: f.alice,
  });
  await f.db.insert(contactIdentifiers).values({
    ...detail,
    type: "phone",
    value: "+14155550123",
    extension: "321",
    isPrimary: true,
  });
  await f.db.insert(contactAddresses).values({ ...detail, city: "Montréal", countryCode: "CA" });
  await f.db.insert(contactUrls).values({ ...detail, url: "https://example.org/" });
  await f.db.insert(contactAffiliations).values({
    ...detail,
    companyEntityId: company.entityId,
    title: "Manager",
    isPrimary: true,
  });
  await f.db.insert(interactionParticipants).values({
    ...detail,
    interactionEntityId: interaction.entityId,
    role: "organizer",
    occurredAt,
  });
  for (const [objectKey, entityId, fields, values] of [
    ["contact", contact.entityId, [tags, customer], { [tags.id]: [option.id] }],
    ["company", company.entityId, [verified], { [verified.id]: false }],
    [
      "contact_interaction",
      interaction.entityId,
      [when],
      { [when.id]: "2026-01-01T02:00:00+02:00" },
    ],
  ] satisfies [ContactKey, string, ExtensionColumn[], RowValues][]) {
    const scope = { organizationId: org, objectKey };
    await f.db.insert(objectExtensionSchemas).values({
      ...scope,
      revision: 3,
      retiredFieldIds: objectKey === "contact" ? [tags.id, customer.id] : [],
    });
    await f.db.insert(objectExtensionFields).values(
      fields.map((definition) => ({
        ...scope,
        fieldId: definition.id,
        definition,
        owner: "workspace",
      })),
    );
    await f.db.insert(objectExtensionValues).values({ ...scope, entityId, version: 4, values });
  }
  await f.db.insert(objectExtensionReferences).values({
    organizationId: org,
    objectKey: "contact",
    entityId: contact.entityId,
    fieldId: customer.id,
    referencedEntityId: company.entityId,
    position: 0,
  });
  const { root } = await contextConversation(f);
  await f.context().attach(root.id, contact.entityId);
  await setArchived(ctx, { entity: contact }, true);
  return { contact, company, interaction };
}

async function shared() {
  return {
    entities: await f.db.select().from(entities).orderBy(entities.entityId),
    activity: await f.db.select().from(entityActivity).orderBy(entityActivity.id),
    references: await f.db.select().from(objectExtensionReferences),
    messages: await f.db.select().from(messageEntityReferences),
    schemas: await f.db
      .select()
      .from(objectExtensionSchemas)
      .orderBy(objectExtensionSchemas.objectKey),
    definitions: await f.db
      .select()
      .from(objectExtensionFields)
      .orderBy(objectExtensionFields.fieldId),
  };
}

async function native(namespace: string) {
  const result: Record<string, string[]> = {};
  for (const table of Object.keys(counts)) {
    const rows = await f.db.execute<{ value: string }>(sql`
      SELECT (to_jsonb(t) - ${sql.param(["extension_version", ...[tags, verified, when].map((item) => fieldColumnName(item.id))])}::text[])::text AS value
      FROM ${sql.identifier(namespace)}.${sql.identifier(table)} t WHERE organization_id = ${org}
    `);
    result[table] = rows.map((row) => row.value);
  }
  return result;
}

test("one copy preserves all eight native rows, retired fields, references and archived identities", async () => {
  const { contact } = await seed();
  const other = await new RepositoryContext(f.db, {
    organizationId: f.orgB,
    actorEntityId: f.outsider,
  }).createEntity("contact");
  await f.db.insert(contacts).values({ organizationId: f.orgB, entityId: other.entityId });
  const before = await native("public");
  const history = await shared();
  expect(history.messages).toContainEqual(
    expect.objectContaining({ entityId: contact.entityId, purpose: "association" }),
  );
  const copied = await copyWorkspaceContacts(f.db, org);
  const retried = await copyWorkspaceContacts(f.db, org);
  expect(copied).toEqual(counts);
  expect(Object.values(retried).every((n) => n === 0)).toBe(true);
  expect(await shared()).toEqual(history);
  expect(await native(schema)).toEqual(before);
  expect(Object.values(await native("public")).flat()).toHaveLength(0);
  expect(await f.db.select({ id: contacts.entityId }).from(contacts)).toEqual([
    { id: other.entityId },
  ]);
  const anchors = await f.db.select().from(objectExtensionValues);
  expect(anchors).toHaveLength(3);
  for (const anchor of anchors) expect(anchor).toMatchObject({ values: {}, version: 4 });
  for (const [key, table, definition, expected] of [
    ["contact", "contacts", tags, [option.id]],
    ["company", "companies", verified, false],
    ["contact_interaction", "contact_interactions", when, "2026-01-01T00:00:00.000Z"],
  ] as const) {
    const [row] = await f.db.execute(sql`SELECT extension_version,
      ${workspaceValues(org, key, [definition])} AS cells FROM ${local}.${sql.identifier(table)}`);
    expect(row).toEqual({ extension_version: 4, cells: { [definition.id]: expected } });
  }
});

test("bad interaction cells roll back the whole group and preserve provenance for repair", async () => {
  const { interaction } = await seed();
  const source = eq(objectExtensionValues.entityId, interaction.entityId);
  await f.db
    .update(objectExtensionValues)
    .set({ values: { [crypto.randomUUID()]: 0 } })
    .where(source);
  const before = await native("public");
  const history = await shared();
  const error = await rejection(copyWorkspaceContacts(f.db, org));
  expect(error.message).toContain(interaction.entityId);
  expect(await native("public")).toEqual(before);
  expect(await shared()).toEqual(history);
  expect(Object.values(await native(schema)).flat()).toHaveLength(0);
  await f.db
    .update(objectExtensionValues)
    .set({ values: { [when.id]: "2026-01-01T00:00:00Z" } })
    .where(source);
  expect(await copyWorkspaceContacts(f.db, org)).toEqual(counts);
});

test("new workspaces can repeat the check without overwriting local contact records", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: org, actorEntityId: f.alice });
  const { entityId } = await ctx.createEntity("contact");
  await f.db
    .execute(sql`INSERT INTO ${local}.contacts (entity_id, organization_id, notes, extension_version)
    VALUES (${entityId}, ${org}, 'Already local', 2)`);
  const before = await native(schema);
  const result = await copyWorkspaceContacts(f.db, org);
  expect(Object.values(result).every((count) => count === 0)).toBe(true);
  expect(await native(schema)).toEqual(before);
  const company = await ctx.createEntity("company");
  await f.db
    .insert(companies)
    .values({ organizationId: org, entityId: company.entityId, entityType: "company" });
  expect((await rejection(copyWorkspaceContacts(f.db, org))).message).toContain("Cannot combine");
  expect(await f.db.select().from(companies)).toHaveLength(1);
});

test("an unprovisioned organization gains local contacts without changing its entity IDs", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: org, actorEntityId: f.alice });
  const { entityId } = await ctx.createEntity("contact");
  await f.db.insert(contacts).values({ organizationId: org, entityId, nickname: "Sue" });
  await f.db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${org}`);
  const result = await copyWorkspaceContacts(f.db, org);
  expect(result.contacts).toBe(1);
  const [moved] = await f.db.execute(sql`SELECT entity_id, nickname FROM ${local}.contacts`);
  expect(moved).toEqual({ entity_id: entityId, nickname: "Sue" });
  expect(await f.db.select().from(contacts)).toHaveLength(0);
});

test("an unexpected detail default aborts even for an empty workspace", async () => {
  await f.db.transaction(
    async (tx) => {
      await tx.execute(
        sql`ALTER TABLE ${local}.contact_urls ALTER COLUMN url SET DEFAULT 'https://example.org'`,
      );
      const error = await rejection(copyWorkspaceContacts(tx, org));
      expect(error.message).toContain("contact_urls column: url");
      await tx.execute(sql`ALTER TABLE ${local}.contact_urls ALTER COLUMN url DROP DEFAULT`);
    },
    { isolationLevel: "repeatable read" },
  );
});

test("an empty workspace can provision a retired field once but a retry cannot recreate it", async () => {
  const scope = { organizationId: org, objectKey: "contact" as const };
  await f.db.insert(objectExtensionSchemas).values({ ...scope, retiredFieldIds: [tags.id] });
  await f.db.insert(objectExtensionFields).values({
    ...scope,
    fieldId: tags.id,
    definition: tags,
    owner: "workspace",
  });
  await f.db.execute(sql`DELETE FROM public.workspace_schemas WHERE organization_id = ${org}`);
  await provisionWorkspaceTables(f.db, org);
  await copyWorkspaceContacts(f.db, org);
  const [binding] = await f.db.execute(sql`SELECT contacts_provisioned FROM public.workspace_schemas
    WHERE organization_id = ${org}`);
  expect(binding?.contacts_provisioned).toBe(true);
  const column = fieldColumnName(tags.id);
  await f.db.execute(sql`ALTER TABLE ${local}.contacts DROP COLUMN ${sql.identifier(column)}`);
  const error = await rejection(copyWorkspaceContacts(f.db, org));
  expect(error.message).toContain(column);
  expect(
    await f.db.execute(sql`SELECT FROM information_schema.columns
    WHERE table_schema = ${schema} AND table_name = 'contacts' AND column_name = ${column}`),
  ).toHaveLength(0);
  const [metadata] = await f.db.select().from(objectExtensionSchemas);
  expect(metadata?.retiredFieldIds).toEqual([tags.id]);
});

test("a cascade from an unapproved column pair cannot clear related records", async () => {
  await seed();
  await f.db.transaction(
    async (tx) => {
      await tx.execute(sql`ALTER TABLE ${local}.contact_urls ADD CONSTRAINT wrong_parent
      FOREIGN KEY (organization_id, contact_entity_id)
      REFERENCES ${local}.companies (organization_id, entity_id) ON DELETE CASCADE`);
      const error = await rejection(copyWorkspaceContacts(tx, org));
      expect(error.message).toContain("foreign keys");
      await tx.execute(sql`ALTER TABLE ${local}.contact_urls DROP CONSTRAINT wrong_parent`);
    },
    { isolationLevel: "repeatable read" },
  );
  expect(await f.db.select().from(contactUrls)).toHaveLength(1);
});

test("an external cascade into project storage blocks contact cleanup", async () => {
  const ctx = new RepositoryContext(f.db, { organizationId: org, actorEntityId: f.alice });
  const { entityId } = await ctx.createEntity("contact");
  await f.db.insert(contacts).values({ organizationId: org, entityId });
  await f.db.transaction(
    async (tx) => {
      await tx.execute(sql`ALTER TABLE ${local}.projects ADD CONSTRAINT external_dependency
      FOREIGN KEY (entity_id) REFERENCES public.contacts (entity_id) ON DELETE CASCADE`);
      const error = await rejection(copyWorkspaceContacts(tx, org));
      expect(error.message).toContain("foreign keys");
      await tx.execute(sql`ALTER TABLE ${local}.projects DROP CONSTRAINT external_dependency`);
    },
    { isolationLevel: "repeatable read" },
  );
  expect(await f.db.select({ id: contacts.entityId }).from(contacts)).toEqual([{ id: entityId }]);
});

test("a retry never clears a payload that appeared after an earlier successful copy", async () => {
  const { company } = await seed();
  await copyWorkspaceContacts(f.db, org);
  const localBefore = await native(schema);
  const target = eq(objectExtensionValues.entityId, company.entityId);
  const values = { [verified.id]: true };
  await f.db.update(objectExtensionValues).set({ values }).where(target);
  const error = await rejection(copyWorkspaceContacts(f.db, org));
  expect(error.message).toContain(company.entityId);
  expect(await native(schema)).toEqual(localBefore);
  const [source] = await f.db.select().from(objectExtensionValues).where(target);
  expect(source?.values).toEqual(values);
});
