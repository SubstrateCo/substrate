import { user } from "../authentication/schema";
import { idColumn } from "../ids";
import { sql } from "drizzle-orm";
import { boolean, check, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

export const desktopDevices = pgTable(
  "desktop_devices",
  {
    id: idColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    installationId: uuid("installation_id").notNull(),
    name: text("name").notNull(),
    platform: text("platform").notNull(),
    backgroundPaused: boolean("background_paused").notNull().default(false),
    oneTaskAtATime: boolean("one_task_at_a_time").notNull().default(false),
    automaticFullAt: timestamp("automatic_full_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    unique("desktop_devices_user_installation_unique").on(table.userId, table.installationId),
    unique("desktop_devices_user_id_unique").on(table.userId, table.id),
    check("desktop_devices_name_check", sql`length(trim(${table.name})) BETWEEN 1 AND 200`),
    check("desktop_devices_platform_check", sql`length(${table.platform}) BETWEEN 1 AND 40`),
  ],
);
