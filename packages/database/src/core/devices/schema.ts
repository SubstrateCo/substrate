import type {
  DeviceCapabilities,
  DeviceDirectEndpoint,
  DeviceKind,
} from "@substrate/contracts/device-api";

import { user } from "../authentication/schema";
import { idColumn } from "../ids";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export const desktopDevices = pgTable(
  "desktop_devices",
  {
    id: idColumn(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    installationId: uuid("installation_id").notNull(),
    name: text("name").notNull(),
    customName: text("custom_name"),
    platform: text("platform").notNull(),
    deviceKind: text("device_kind").$type<DeviceKind>().notNull().default("desktop_bundled"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    protocolVersion: integer("protocol_version").notNull().default(1),
    runtimeVersion: text("runtime_version"),
    runtimeEpoch: integer("runtime_epoch").notNull().default(1),
    publicKeyThumbprint: text("public_key_thumbprint"),
    capabilities: jsonb("capabilities")
      .$type<DeviceCapabilities>()
      .notNull()
      .default({ harnesses: [], interfacePreview: false, filesystemBrowse: false }),
    directEndpoints: jsonb("direct_endpoints")
      .$type<DeviceDirectEndpoint[]>()
      .notNull()
      .default([]),
    endpointsObservedAt: timestamp("endpoints_observed_at", { withTimezone: true }),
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
    check(
      "desktop_devices_custom_name_check",
      sql`${table.customName} is null or length(trim(${table.customName})) BETWEEN 1 AND 200`,
    ),
    check("desktop_devices_platform_check", sql`length(${table.platform}) BETWEEN 1 AND 40`),
  ],
);
