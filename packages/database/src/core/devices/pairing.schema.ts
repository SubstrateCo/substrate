import type { CreatePairingInput } from "@substrate/contracts/device-api";

import { user } from "../authentication/schema";
import { idColumn } from "../ids";
import { desktopDevices } from "./schema";
import { jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";

/** Pending authorization handshake, not record history or a work request ledger. */
export const devicePairingRequests = pgTable("device_pairing_requests", {
  id: idColumn(),
  userCode: text("user_code").notNull().unique(),
  deviceCodeHash: text("device_code_hash").notNull().unique(),
  descriptor: jsonb("descriptor").$type<CreatePairingInput>().notNull(),
  status: text("status")
    .$type<"pending" | "approved" | "rejected" | "consumed">()
    .notNull()
    .default("pending"),
  userId: text("user_id").references(() => user.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id").references(() => desktopDevices.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  consumedAt: timestamp("consumed_at", { withTimezone: true }),
});
