import { idColumn } from "../ids";
import { desktopDevices } from "./schema";
import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

export const deviceCredentials = pgTable(
  "device_credentials",
  {
    id: idColumn(),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => desktopDevices.id, { onDelete: "cascade" }),
    familyId: uuid("family_id").notNull(),
    accessTokenHash: text("access_token_hash").notNull().unique(),
    refreshTokenHash: text("refresh_token_hash").notNull().unique(),
    accessExpiresAt: timestamp("access_expires_at", { withTimezone: true }).notNull(),
    refreshExpiresAt: timestamp("refresh_expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
  },
  (table) => [
    index("device_credentials_device_idx").on(table.deviceId),
    index("device_credentials_family_idx").on(table.familyId),
  ],
);
