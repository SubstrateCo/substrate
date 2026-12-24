import { companies, contactAffiliations } from "../../core/contacts/companies.schema";
import { contactAddresses, contactUrls } from "../../core/contacts/details/details.schema";
import {
  contactInteractions,
  interactionParticipants,
} from "../../core/contacts/interactions/interactions.schema";
import { contactIdentifiers, contacts } from "../../core/contacts/schema";
import type { Transaction } from "../../core/executor";
import type { ExtensionColumn } from "../../core/objects/extensions/types";
import { scalarColumn } from "../../core/objects/storage/columns";
import { applyWorkspaceFields } from "../../core/objects/storage/migrations/apply";
import { fieldColumnName, workspaceSchemaName } from "../../core/objects/storage/names";
import { getTableColumns, sql } from "drizzle-orm";

export const contactTables = {
  contacts: "contact",
  companies: "company",
  contact_interactions: "contact_interaction",
  contact_identifiers: null,
  contact_addresses: null,
  contact_urls: null,
  contact_affiliations: null,
  interaction_participants: null,
} as const;
export type ContactTable = keyof typeof contactTables;
export type ContactKey = NonNullable<(typeof contactTables)[ContactTable]>;

const templates = {
  contacts,
  companies,
  contact_interactions: contactInteractions,
  contact_identifiers: contactIdentifiers,
  contact_addresses: contactAddresses,
  contact_urls: contactUrls,
  contact_affiliations: contactAffiliations,
  interaction_participants: interactionParticipants,
};

/** Check both ends and the ordered column pairs, including organization, before allowing deletes. */
export async function checkContactDependencies(tx: Transaction, schema: string) {
  const names = Object.keys(contactTables);
  const [unsafe] = await tx.execute<{ name: string }>(sql`
    WITH tables AS (
      SELECT ns.nspname AS namespace, c.relname, c.oid
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace ns ON ns.oid = c.relnamespace
      WHERE ns.nspname IN ('public', ${schema}) AND c.relname = ANY(${sql.param(names)}::text[])
    ), expected AS (
      SELECT child.oid AS child_id, parent.oid AS parent_id,
        ARRAY['organization_id', edge.column_name] AS child_columns,
        ARRAY['organization_id', 'entity_id'] AS parent_columns, 'c'::text AS on_delete
      FROM (VALUES
        ('contact_identifiers', 'contact_entity_id', 'contacts'),
        ('contact_addresses', 'contact_entity_id', 'contacts'),
        ('contact_urls', 'contact_entity_id', 'contacts'),
        ('contact_affiliations', 'contact_entity_id', 'contacts'),
        ('contact_affiliations', 'company_entity_id', 'companies'),
        ('interaction_participants', 'contact_entity_id', 'contacts'),
        ('interaction_participants', 'interaction_entity_id', 'contact_interactions')
      ) edge(child, column_name, parent)
      JOIN tables child ON child.relname = edge.child
      JOIN tables parent ON parent.relname = edge.parent AND parent.namespace = child.namespace
      UNION ALL
      SELECT oid, CASE WHEN namespace = 'public' THEN 'public.entities'::regclass
        ELSE ${`${schema}.entity_keys`}::regclass END,
        ARRAY['organization_id', 'entity_id', 'entity_type'],
        ARRAY['organization_id', 'entity_id', 'entity_type'], 'c'
      FROM tables WHERE relname IN ('contacts', 'companies', 'contact_interactions')
      UNION ALL
      SELECT oid, CASE WHEN namespace = 'public' THEN 'public.actors'::regclass
        ELSE ${`${schema}.entity_keys`}::regclass END,
        ARRAY['organization_id', 'created_by_actor_entity_id'],
        ARRAY['organization_id', CASE WHEN namespace = 'public' THEN 'entity_id' ELSE 'actor_entity_id' END], 'a'
      FROM tables WHERE relname = 'contact_interactions'
    ), actual AS (
      SELECT f.conrelid, f.confrelid,
        ARRAY(SELECT a.attname::text FROM unnest(f.conkey) WITH ORDINALITY k(num, pos)
          JOIN pg_attribute a ON a.attrelid = f.conrelid AND a.attnum = k.num ORDER BY pos),
        ARRAY(SELECT a.attname::text FROM unnest(f.confkey) WITH ORDINALITY k(num, pos)
          JOIN pg_attribute a ON a.attrelid = f.confrelid AND a.attnum = k.num ORDER BY pos),
        CASE WHEN f.confupdtype = 'a' AND f.convalidated AND NOT f.condeferrable
          THEN f.confdeltype::text END
      FROM pg_catalog.pg_constraint f
      WHERE f.contype = 'f' AND (f.confrelid IN (SELECT oid FROM tables)
        OR f.conrelid IN (SELECT oid FROM tables))
    ), changed AS (
      (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
      UNION ALL (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)
    ), affected AS (
      SELECT oid FROM tables UNION ALL SELECT 'public.object_extension_values'::regclass
    )
    SELECT 'foreign keys' AS name FROM changed
    UNION ALL SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgenabled <> 'D'
      AND tgrelid IN (SELECT oid FROM affected)
    UNION ALL SELECT relname FROM pg_class WHERE oid IN (SELECT oid FROM affected)
      AND (relkind <> 'r' OR relpersistence <> 'p' OR relrowsecurity OR relhasrules
        OR relhassubclass OR relispartition)
    LIMIT 1
  `);
  if (unsafe) throw new Error(`Unsafe contact copy dependency: ${unsafe.name}`);
}

/** Native columns come from the public templates. Dynamic columns must be nullable without defaults. */
export async function contactColumns(
  tx: Transaction,
  organizationId: string,
  table: ContactTable,
  fields: readonly ExtensionColumn[],
  initial: boolean,
) {
  const key = contactTables[table];
  const template = `public.${table}`;
  const target = `${workspaceSchemaName({ organizationId })}.${table}`;
  const additions = fields.map((field) => {
    const column = scalarColumn(field);
    return sql`(${fieldColumnName(field.id)}::text, pg_typeof(NULL::${column.type})::oid, false, NULL::text)`;
  });
  if (key) additions.push(sql`('extension_version', 'integer'::regtype::oid, true, '0')`);
  const attributes = await tx.execute<{
    name: string;
    native: boolean;
    expression: string | null;
    missing: boolean;
    valid: boolean;
  }>(sql`
    WITH inventory AS (
      SELECT a.attrelid, a.attname::text AS name, a.atttypid, a.atttypmod, a.attcollation,
        a.attnotnull, a.attgenerated::text, a.attidentity::text,
        pg_get_expr(d.adbin, d.adrelid) AS expression
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attrelid IN (${template}::regclass, ${target}::regclass)
        AND a.attnum > 0 AND NOT a.attisdropped
    ), expected AS (
      SELECT name, atttypid, atttypmod, attcollation, attnotnull, attgenerated, attidentity, expression
      FROM inventory WHERE attrelid = ${template}::regclass
      ${
        additions.length
          ? sql`UNION ALL
        SELECT name, type_id, -1, typcollation, required, '', '', expression
        FROM (VALUES ${sql.join(additions, sql`, `)}) extras(name, type_id, required, expression)
        JOIN pg_type ON oid = type_id`
          : sql``
      }
    ), actual AS (
      SELECT name, atttypid, atttypmod, attcollation, attnotnull, attgenerated, attidentity, expression
      FROM inventory WHERE attrelid = ${target}::regclass
    )
    SELECT name, name IN (SELECT name FROM inventory WHERE attrelid = ${template}::regclass) AS native,
      expected.expression, actual.name IS NULL AS missing,
      expected IS NOT DISTINCT FROM actual AS valid
    FROM expected FULL JOIN actual USING (name)
  `);
  const native = Object.values(getTableColumns(templates[table]));
  const missing = [];
  const defaults = new Map([
    ["id", "uuidv7()"],
    ["created_at", "now()"],
    ["updated_at", "now()"],
    ["is_primary", "false"],
    ["role", "'participant'::interaction_participant_role"],
    ["title", "''::text"],
    ["summary", "''::text"],
    ["entity_type", "'contact'::entity_type"],
  ]);
  if (attributes.filter((column) => column.native).length !== native.length)
    throw new Error(`Unexpected public ${table} columns.`);
  for (const column of attributes) {
    if (column.native) {
      const definition = native.find((candidate) => candidate.name === column.name);
      const expression =
        definition?.hasDefault || definition?.generated ? defaults.get(column.name) : null;
      if (!definition || column.expression !== expression)
        throw new Error(`Unexpected public ${table} column: ${column.name}`);
    }
    if (column.valid) continue;
    const field = fields.find((candidate) => fieldColumnName(candidate.id) === column.name);
    const canAdd = initial && !column.native && column.missing;
    if (!canAdd || !field) throw new Error(`Unexpected ${table} column: ${column.name}`);
    missing.push(field);
  }
  if (key && missing.length) await applyWorkspaceFields(tx, organizationId, key, missing);
  return {
    writable: sql.join(
      native.filter((column) => !column.generated).map(({ name }) => sql.identifier(name)),
      sql`, `,
    ),
    all: sql.join(
      native.map(({ name }) => sql.identifier(name)),
      sql`, `,
    ),
  };
}
