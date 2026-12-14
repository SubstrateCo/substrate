import { entityIdentity } from "../../core/entities/identity";
import { entities } from "../../core/entities/schema";
import { foreignKey, pgTable, unique } from "drizzle-orm/pg-core";

export const messagingChannels = pgTable(
  "messaging_channels",
  { ...entityIdentity("channel") },
  (table) => [
    foreignKey({
      columns: [table.organizationId, table.entityId, table.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    unique("messaging_channels_organization_entity_unique").on(
      table.organizationId,
      table.entityId,
    ),
  ],
);
