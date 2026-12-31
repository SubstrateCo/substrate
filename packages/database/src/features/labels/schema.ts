import type { HexColor } from "@substrate/contracts/colors";

import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { foreignKey, index, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";

export const labels = pgTable(
  "labels",
  {
    ...entityIdentity("label"),
    color: text("color").$type<HexColor>().notNull(),
  },
  (table) => [
    foreignKey({
      name: "labels_entity_fk",
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    unique("labels_organization_entity_unique").on(table.organizationId, table.entityId),
  ],
);

export const entityLabels = pgTable(
  "entity_labels",
  {
    organizationId: text("organization_id").notNull(),
    entityId: uuid("entity_id").notNull(),
    labelEntityId: uuid("label_entity_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.entityId, table.labelEntityId] }),
    foreignKey({
      name: "entity_labels_entity_fk",
      columns: [table.organizationId, table.entityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "entity_labels_label_fk",
      columns: [table.organizationId, table.labelEntityId],
      foreignColumns: [labels.organizationId, labels.entityId],
    }).onDelete("cascade"),
    index("entity_labels_label_idx").on(table.organizationId, table.labelEntityId, table.entityId),
  ],
);
