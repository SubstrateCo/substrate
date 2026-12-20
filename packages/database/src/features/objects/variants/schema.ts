import type { VariantCatalog } from "@substrate/contracts/objects/variants";
import type { VariantObjectKey } from "@substrate/contracts/records";

import { entities } from "../../../core/entities/schema";
import { entityType } from "../../../core/entities/type";
import { organization } from "../../../core/organizations/schema";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";

export const objectVariantCatalogs = pgTable(
  "object_variant_catalogs",
  {
    organizationId: text("organization_id").notNull(),
    objectKey: entityType("object_key").$type<VariantObjectKey>().notNull(),
    scopeId: uuid("scope_id").notNull(),
    revision: integer("revision").default(1).notNull(),
    writeRevision: integer("write_revision").default(0).notNull(),
    catalog: jsonb("catalog").$type<VariantCatalog>().notNull(),
    scopeEntityId: uuid("scope_entity_id").generatedAlwaysAs(sql`CASE
      WHEN object_key = 'deal' THEN NULL::uuid ELSE scope_id END`),
    scopeEntityType: entityType("scope_entity_type").generatedAlwaysAs(sql`CASE
      WHEN object_key = 'task' THEN 'project'::entity_type
      WHEN object_key = 'table_row' THEN 'table'::entity_type ELSE NULL::entity_type END`),
  },
  (table) => [
    primaryKey({
      name: "obj_variant_catalogs_pk",
      columns: [table.organizationId, table.objectKey, table.scopeId],
    }),
    foreignKey({
      name: "obj_variant_catalogs_org_fk",
      columns: [table.organizationId],
      foreignColumns: [organization.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_variant_catalogs_scope_fk",
      columns: [table.organizationId, table.scopeEntityId, table.scopeEntityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    index("object_variant_catalogs_scope_idx").on(table.organizationId, table.scopeEntityId),
    check(
      "object_variant_catalogs_scope_check",
      sql`(${table.objectKey} = 'deal' AND ${table.scopeId} = '00000000-0000-0000-0000-000000000000'::uuid)
        OR (${table.scopeEntityType} IS NOT NULL AND ${table.scopeId} <> '00000000-0000-0000-0000-000000000000'::uuid)`,
    ),
    check(
      "object_variant_catalogs_revision_check",
      sql`${table.revision} > 0 AND ${table.writeRevision} >= 0`,
    ),
  ],
);

/** Variant attributes share the existing entity's identity, header, and access container. */
export const objectVariantRecords = pgTable(
  "object_variant_records",
  {
    organizationId: text("organization_id").notNull(),
    objectKey: entityType("object_key").$type<VariantObjectKey>().notNull(),
    scopeId: uuid("scope_id").notNull(),
    entityId: uuid("entity_id").primaryKey(),
    variantId: uuid("variant_id").notNull(),
    stateId: uuid("state_id"),
    revision: integer("revision").notNull(),
    version: integer("version").default(0).notNull(),
    accessEntityId: uuid("access_entity_id").generatedAlwaysAs(sql`CASE
      WHEN object_key = 'deal' THEN entity_id ELSE scope_id END`),
  },
  (table) => [
    foreignKey({
      name: "obj_variant_records_catalog_fk",
      columns: [table.organizationId, table.objectKey, table.scopeId],
      foreignColumns: [
        objectVariantCatalogs.organizationId,
        objectVariantCatalogs.objectKey,
        objectVariantCatalogs.scopeId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_variant_records_entity_fk",
      columns: [table.organizationId, table.entityId, table.objectKey],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_variant_records_scope_fk",
      columns: [table.organizationId, table.entityId, table.accessEntityId],
      foreignColumns: [entities.organizationId, entities.entityId, entities.accessEntityId],
    }),
    index("object_variant_records_catalog_idx").on(
      table.organizationId,
      table.objectKey,
      table.scopeId,
      table.variantId,
      table.stateId,
    ),
    index("object_variant_records_entity_idx").on(table.organizationId, table.entityId),
    check(
      "object_variant_records_revision_check",
      sql`${table.revision} > 0 AND ${table.version} >= 0`,
    ),
  ],
);
