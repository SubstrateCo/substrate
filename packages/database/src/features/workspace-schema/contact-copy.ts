import type { DatabaseExecutor, Transaction } from "../../core/executor";
import { parseExtensionFields } from "../../core/objects/extensions/definition";
import { objectExtensionFields } from "../../core/objects/extensions/schema";
import { workspaceSchemaName } from "../../core/objects/storage/names";
import { copyContactCells, verifyContactCells } from "./contact-copy-cells";
import {
  checkContactDependencies,
  contactColumns,
  contactTables,
  type ContactTable,
} from "./contact-copy-schema";
import { provisionWorkspaceContacts } from "./provision-contacts";
import { and, eq, sql } from "drizzle-orm";

// SAFETY: The fixed manifest lists roots before their children.
const tables = Object.keys(contactTables) as ContactTable[];

/** Trusted one-time maintenance. Keep writers stopped through verification and cutover. */
export function copyWorkspaceContacts(db: DatabaseExecutor, organizationId: string) {
  return db.transaction(
    async (tx) => {
      const [snapshot] = await tx.execute(sql`SHOW transaction_isolation`);
      if (
        snapshot?.transaction_isolation !== "repeatable read" &&
        snapshot?.transaction_isolation !== "serializable"
      )
        throw new Error("Contact copy requires a repeatable read or serializable transaction.");
      const name = workspaceSchemaName({ organizationId });
      // Read the durable marker before provisioning. Provisioning rejects missing or
      // partial tables when this binding already owns a contact group.
      const [prior] = await tx.execute<{ contacts_provisioned: boolean }>(sql`
        SELECT contacts_provisioned FROM public.workspace_schemas
        WHERE organization_id = ${organizationId}
      `);
      await provisionWorkspaceContacts(tx, organizationId);
      await checkContactDependencies(tx, name);
      const schema = sql.identifier(name);
      const [state] = await tx.execute<{ source: boolean; destination: boolean }>(sql`
        SELECT bool_or(source) AS source, bool_or(destination) AS destination FROM (
          ${sql.join(
            tables.map(
              (table) => sql`
            SELECT EXISTS (SELECT FROM public.${sql.identifier(table)}
              WHERE organization_id = ${organizationId}) AS source,
              EXISTS (SELECT FROM ${schema}.${sql.identifier(table)}) AS destination
          `,
            ),
            sql` UNION ALL `,
          )}
        ) inventory
      `);
      if (!state || (state.source && state.destination))
        throw new Error("Cannot combine public and local contact records.");

      const counts = {
        contacts: 0,
        companies: 0,
        contact_interactions: 0,
        contact_identifiers: 0,
        contact_addresses: 0,
        contact_urls: 0,
        contact_affiliations: 0,
        interaction_participants: 0,
      };
      // No public rows and an existing group is verification, even if every local table is empty.
      const initial = state.source || !prior?.contacts_provisioned;
      for (const table of tables)
        counts[table] = await copyTable(tx, organizationId, table, state.source, initial);

      // No cleanup until all eight tables have passed both directions of comparison.
      if (state.source) {
        for (const table of tables.toReversed()) {
          const key = contactTables[table];
          const target = sql`${schema}.${sql.identifier(table)}`;
          if (key) {
            // The shared row remains the FK parent for ordered reference cells.
            await tx.execute(sql`
              UPDATE public.object_extension_values a SET values = '{}'::jsonb FROM ${target} dest
              WHERE a.organization_id = ${organizationId} AND a.object_key = ${key}
                AND a.organization_id = dest.organization_id AND a.entity_id = dest.entity_id
                AND a.version = dest.extension_version AND a.values <> '{}'::jsonb
            `);
          }
          let identity = sql`src.id = dest.id`;
          if (key) identity = sql`src.entity_id = dest.entity_id`;
          if (table === "interaction_participants")
            identity = sql`src.interaction_entity_id = dest.interaction_entity_id AND src.contact_entity_id = dest.contact_entity_id`;
          const deleted = await tx.execute(sql`
            DELETE FROM public.${sql.identifier(table)} src USING ${target} dest
            WHERE src.organization_id = ${organizationId}
              AND src.organization_id = dest.organization_id AND ${identity}
          `);
          if (deleted.count !== counts[table]) throw new Error(`Cleanup mismatch: ${table}`);
        }
      }
      return counts;
    },
    { isolationLevel: "repeatable read" },
  );
}

async function copyTable(
  tx: Transaction,
  organizationId: string,
  table: ContactTable,
  copying: boolean,
  initial: boolean,
) {
  const key = contactTables[table];
  // Read the complete catalog, including retired fields, without changing their availability.
  const rows = key
    ? await tx
        .select({ definition: objectExtensionFields.definition })
        .from(objectExtensionFields)
        .where(
          and(
            eq(objectExtensionFields.organizationId, organizationId),
            eq(objectExtensionFields.objectKey, key),
          ),
        )
    : [];
  const fields = parseExtensionFields(rows.map((row) => row.definition)).filter(
    (field) => field.type !== "record",
  );
  const { writable, all } = await contactColumns(tx, organizationId, table, fields, initial);
  const target = sql`${sql.identifier(workspaceSchemaName({ organizationId }))}.${sql.identifier(table)}`;
  const source = sql`public.${sql.identifier(table)} WHERE organization_id = ${organizationId}`;
  let count = 0;
  if (copying) {
    const inserted = await tx.execute(sql`
      INSERT INTO ${target} (${writable}) SELECT ${writable} FROM ${source}
    `);
    count = inserted.count;
    if (key) await copyContactCells(tx, organizationId, key, target, fields);
    const mismatch = await tx.execute(sql`
      WITH original AS (SELECT ${all} FROM ${source}), copied AS (SELECT ${all} FROM ${target})
      SELECT FROM (
        (TABLE original EXCEPT ALL TABLE copied)
        UNION ALL (TABLE copied EXCEPT ALL TABLE original)
      ) differences LIMIT 1
    `);
    if (mismatch.length) throw new Error(`Contact copy mismatch: ${table}`);
  } else {
    const other = await tx.execute(sql`SELECT FROM ${target}
      WHERE organization_id IS DISTINCT FROM ${organizationId} LIMIT 1`);
    if (other.length) throw new Error(`Foreign organization in ${table}`);
  }
  if (key) await verifyContactCells(tx, organizationId, key, target, fields, copying);
  return count;
}
