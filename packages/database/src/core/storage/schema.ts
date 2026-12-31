import type { FilePurpose } from "@substrate/contracts/files/input";
import type { MimeType } from "@substrate/contracts/files/mime";
import type {
  FinalObjectKey,
  StorageObjectKey,
  TemporaryObjectKey,
} from "@substrate/contracts/files/object-keys";

import { actors } from "../actors/schema";
import { user } from "../authentication/schema";
import { organization } from "../organizations/schema";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const ownership = () => ({
  ownerUserId: text("owner_user_id").references(() => user.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").references(() => organization.id, {
    onDelete: "cascade",
  }),
});

export const fileUploads = pgTable(
  "file_uploads",
  {
    id: uuid("id").primaryKey(),
    ...ownership(),
    uploadedBy: text("uploaded_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    purpose: text("purpose").$type<FilePurpose>().notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").$type<MimeType>().notNull(),
    size: integer("size").notNull(),
    temporaryKey: text("temporary_key").$type<TemporaryObjectKey>().notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    check(
      "file_upload_owner",
      sql`(${t.purpose} = 'avatar' AND ${t.ownerUserId} IS NOT NULL AND ${t.organizationId} IS NULL AND ${t.uploadedBy} = ${t.ownerUserId}) OR (${t.purpose} IN ('organization-logo', 'file') AND ${t.organizationId} IS NOT NULL AND ${t.ownerUserId} IS NULL)`,
    ),
    check(
      "file_upload_size",
      sql`${t.size} > 0 AND ${t.size} <= CASE WHEN ${t.purpose} = 'file' THEN 1073741824 ELSE 5242880 END`,
    ),
    index("file_upload_expiry_idx").on(t.expiresAt),
    index("file_upload_uploader_idx")
      .on(t.uploadedBy, t.expiresAt)
      .where(sql`${t.purpose} = 'file' AND ${t.deletedAt} IS NULL`),
  ],
);

export const storedFiles = pgTable(
  "stored_files",
  {
    id: uuid("id").primaryKey(),
    ...ownership(),
    uploadedByActorEntityId: uuid("uploaded_by_actor_entity_id"),
    uploadedBy: text("uploaded_by").references(() => user.id, { onDelete: "set null" }),
    purpose: text("purpose").$type<FilePurpose>().notNull(),
    filename: text("filename").notNull(),
    contentType: text("content_type").$type<MimeType>().notNull(),
    size: integer("size").notNull(),
    objectKey: text("object_key").$type<FinalObjectKey>().notNull().unique(),
    sha256: text("sha256").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "stored_file_upload_actor_fk",
      columns: [t.organizationId, t.uploadedByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    check(
      "stored_file_owner",
      sql`(${t.purpose} = 'avatar' AND ${t.ownerUserId} IS NOT NULL AND ${t.organizationId} IS NULL AND ${t.uploadedBy} IS NOT DISTINCT FROM ${t.ownerUserId}) OR (${t.purpose} IN ('organization-logo', 'file') AND ${t.organizationId} IS NOT NULL AND ${t.ownerUserId} IS NULL)`,
    ),
    check(
      "stored_file_size",
      sql`${t.size} > 0 AND ${t.size} <= CASE WHEN ${t.purpose} = 'file' THEN 1073741824 ELSE 5242880 END`,
    ),
    check("stored_file_image_type", sql`${t.purpose} = 'file' OR ${t.contentType} = 'image/webp'`),
    unique("stored_file_user_purpose").on(t.id, t.ownerUserId, t.purpose),
    unique("stored_file_organization_purpose").on(t.organizationId, t.id, t.purpose),
  ],
);

/**
 * The bytes of an organization's stored files. Every insert and delete of an organization's
 * `stored_files` row changes it in the same transaction, so a quota check reads one row.
 */
export const organizationStorage = pgTable("organization_storage", {
  organizationId: text("organization_id")
    .primaryKey()
    .references(() => organization.id, { onDelete: "cascade" }),
  usedBytes: bigint("used_bytes", { mode: "number" }).notNull(),
});

export const storageCandidates = pgTable("storage_candidates", {
  objectKey: text("object_key").$type<StorageObjectKey>().primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
