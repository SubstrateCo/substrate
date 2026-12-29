import { member } from "../organizations/schema";
import { desktopDevices } from "./schema";
import { foreignKey, index, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

/** Structural delegation by the owner, constrained to the owner's current memberships. */
export const deviceOrganizationGrants = pgTable(
  "device_organization_grants",
  {
    organizationId: text("organization_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    userId: text("user_id").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.deviceId] }),
    foreignKey({
      columns: [table.organizationId, table.userId],
      foreignColumns: [member.organizationId, member.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.userId, table.deviceId],
      foreignColumns: [desktopDevices.userId, desktopDevices.id],
    }).onDelete("cascade"),
    index("device_organization_grants_device_idx").on(table.deviceId),
  ],
);
