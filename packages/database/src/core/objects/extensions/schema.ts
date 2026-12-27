import type { RowValues } from "@substrate/contracts/objects/fields";

import { entities } from "../../entities/schema";
import { entityType } from "../../entities/type";
import { organization } from "../../organizations/schema";
import type { ExtensionColumn } from "./types";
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
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const objectExtensionSchemas = pgTable(
  "object_extension_schemas",
  {
    organizationId: text("organization_id").notNull(),
    objectKey: entityType("object_key").notNull(),
    revision: integer("revision").default(1).notNull(),
    retiredFieldIds: text("retired_field_ids").array().default([]).notNull(),
    /** Serializes definition validation against value writes without changing its revision. */
    writeRevision: integer("write_revision").default(0).notNull(),
  },
  (table) => [
    primaryKey({ name: "obj_ext_schemas_pk", columns: [table.organizationId, table.objectKey] }),
    foreignKey({
      name: "obj_ext_schemas_org_fk",
      columns: [table.organizationId],
      foreignColumns: [organization.id],
    }).onDelete("cascade"),
    check(
      "object_extension_schemas_revision_check",
      sql`${table.revision} > 0 AND ${table.writeRevision} >= 0`,
    ),
  ],
);

export const objectExtensionFields = pgTable(
  "object_extension_fields",
  {
    organizationId: text("organization_id").notNull(),
    objectKey: entityType("object_key").notNull(),
    fieldId: uuid("field_id").notNull(),
    owner: text("owner").notNull(),
    definition: jsonb("definition").$type<ExtensionColumn>().notNull(),
    kind: text("kind").generatedAlwaysAs(sql`CASE
      WHEN definition->>'type' = 'record'
        AND definition->'reference'->'target'->>'type' = 'table'
      THEN 'record:' || (definition->'reference'->'target'->>'tableId')
      ELSE definition->>'type' END`),
  },
  (table) => [
    primaryKey({
      name: "obj_ext_fields_pk",
      columns: [table.organizationId, table.objectKey, table.fieldId],
    }),
    unique("object_extension_fields_kind_unique").on(
      table.organizationId,
      table.objectKey,
      table.fieldId,
      table.kind,
    ),
    foreignKey({
      name: "obj_ext_fields_schema_fk",
      columns: [table.organizationId, table.objectKey],
      foreignColumns: [objectExtensionSchemas.organizationId, objectExtensionSchemas.objectKey],
    }).onDelete("cascade"),
    check(
      "object_extension_fields_id_check",
      sql`${table.definition}->>'id' = ${table.fieldId}::text`,
    ),
  ],
);

/** Child attributes of an existing entity, never a second entity or record header. */
export const objectExtensionValues = pgTable(
  "object_extension_values",
  {
    entityId: uuid("entity_id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    objectKey: entityType("object_key").notNull(),
    values: jsonb("values").$type<RowValues>().default({}).notNull(),
    version: integer("version").default(0).notNull(),
  },
  (table) => [
    unique("object_extension_values_object_entity_unique").on(
      table.organizationId,
      table.objectKey,
      table.entityId,
    ),
    foreignKey({
      name: "obj_ext_values_entity_fk",
      columns: [table.organizationId, table.entityId, table.objectKey],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_ext_values_schema_fk",
      columns: [table.organizationId, table.objectKey],
      foreignColumns: [objectExtensionSchemas.organizationId, objectExtensionSchemas.objectKey],
    }).onDelete("cascade"),
    index("object_extension_values_entity_idx").on(table.organizationId, table.entityId),
    check("object_extension_values_object_check", sql`jsonb_typeof(${table.values}) = 'object'`),
    check("object_extension_values_version_check", sql`${table.version} >= 0`),
  ],
);

export const objectExtensionReferences = pgTable(
  "object_extension_references",
  {
    organizationId: text("organization_id").notNull(),
    objectKey: entityType("object_key").notNull(),
    entityId: uuid("entity_id").notNull(),
    fieldId: uuid("field_id").notNull(),
    kind: text("kind").default("record").notNull(),
    referencedEntityId: uuid("referenced_entity_id").notNull(),
    /** The source-field discriminator fixes these values; a caller cannot omit the target. */
    referencedTableEntityId: uuid("referenced_table_entity_id").generatedAlwaysAs(sql`CASE
      WHEN kind = 'record' THEN NULL ELSE substring(kind from 8)::uuid END`),
    referencedEntityType: entityType("referenced_entity_type").generatedAlwaysAs(
      sql`CASE WHEN kind <> 'record' THEN 'table_row'::entity_type END`,
    ),
    position: integer("position").notNull(),
  },
  (table) => [
    primaryKey({
      name: "obj_ext_refs_pk",
      columns: [
        table.organizationId,
        table.objectKey,
        table.entityId,
        table.fieldId,
        table.referencedEntityId,
      ],
    }),
    foreignKey({
      name: "obj_ext_refs_source_fk",
      columns: [table.organizationId, table.objectKey, table.entityId],
      foreignColumns: [
        objectExtensionValues.organizationId,
        objectExtensionValues.objectKey,
        objectExtensionValues.entityId,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_ext_refs_field_fk",
      columns: [table.organizationId, table.objectKey, table.fieldId, table.kind],
      foreignColumns: [
        objectExtensionFields.organizationId,
        objectExtensionFields.objectKey,
        objectExtensionFields.fieldId,
        objectExtensionFields.kind,
      ],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_ext_refs_target_fk",
      columns: [table.organizationId, table.referencedEntityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "obj_ext_refs_target_container_fk",
      columns: [table.organizationId, table.referencedEntityId, table.referencedTableEntityId],
      foreignColumns: [entities.organizationId, entities.entityId, entities.accessEntityId],
    }),
    foreignKey({
      name: "obj_ext_refs_target_type_fk",
      columns: [table.organizationId, table.referencedEntityId, table.referencedEntityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }),
    check(
      "object_extension_references_kind_check",
      sql`${table.kind} = 'record' OR
      ${table.kind} ~ '^record:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'`,
    ),
    check("object_extension_references_position_check", sql`${table.position} >= 0`),
    index("object_extension_references_field_idx").on(
      table.organizationId,
      table.objectKey,
      table.fieldId,
      table.kind,
    ),
    index("object_extension_references_target_idx").on(
      table.organizationId,
      table.referencedEntityId,
    ),
  ],
);
