import type { Transcription } from "@substrate/contracts/files/transcription";

import { actors } from "../../core/actors/schema";
import { user } from "../../core/authentication/schema";
import { entities } from "../../core/entities/schema";
import { idColumn } from "../../core/ids";
import { storedFiles } from "../../core/storage/schema";
import { messagingMessages } from "../messaging/schema";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

const fields = () => ({
  id: idColumn(),
  fileOrganizationId: text("file_organization_id").notNull(),
  fileId: uuid("file_id").notNull(),
  filePurpose: text("file_purpose").default("file").notNull(),
  addedByActorEntityId: uuid("added_by_actor_entity_id").notNull(),
  position: integer("position").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});
/** Files attached to a record of a type with `attach`. Its readers open them. */
export const entityAttachments = pgTable(
  "entity_attachments",
  {
    ...fields(),
    organizationId: text("organization_id").notNull(),
    entityId: uuid("entity_id").notNull(),
  },
  (t) => [
    foreignKey({
      name: "entity_attachment_entity_fk",
      columns: [t.organizationId, t.entityId],
      foreignColumns: [entities.organizationId, entities.entityId],
    }).onDelete("cascade"),
    foreignKey({
      name: "entity_attachment_file_fk",
      columns: [t.fileOrganizationId, t.fileId, t.filePurpose],
      foreignColumns: [storedFiles.organizationId, storedFiles.id, storedFiles.purpose],
    }),
    foreignKey({
      name: "entity_attachment_actor_fk",
      columns: [t.fileOrganizationId, t.addedByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    check("entity_attachment_organization", sql`${t.organizationId} = ${t.fileOrganizationId}`),
    check("entity_attachment_purpose", sql`${t.filePurpose} = 'file'`),
    check("entity_attachment_position", sql`${t.position} >= 0`),
    unique("entity_attachment_file_unique").on(t.entityId, t.fileId),
    index("entity_attachment_file_idx").on(t.fileId),
    // Deleting an actor checks for the attachments it added.
    index("entity_attachment_actor_idx").on(t.fileOrganizationId, t.addedByActorEntityId),
  ],
);
export const messageAttachments = pgTable(
  "message_attachments",
  {
    ...fields(),
    conversationId: uuid("conversation_id").notNull(),
    messageId: uuid("message_id").notNull(),
    transcription: jsonb("transcription").$type<Transcription>(),
    transcriptionUserId: text("transcription_user_id").references(() => user.id, {
      onDelete: "set null",
    }),
  },
  (t) => [
    foreignKey({
      name: "message_attachment_author_fk",
      columns: [t.conversationId, t.messageId, t.fileOrganizationId, t.addedByActorEntityId],
      foreignColumns: [
        messagingMessages.conversationId,
        messagingMessages.id,
        messagingMessages.authorOrganizationId,
        messagingMessages.authorActorEntityId,
      ],
    })
      .onDelete("cascade")
      .onUpdate("cascade"),
    foreignKey({
      columns: [t.fileOrganizationId, t.fileId, t.filePurpose],
      foreignColumns: [storedFiles.organizationId, storedFiles.id, storedFiles.purpose],
    }),
    foreignKey({
      columns: [t.fileOrganizationId, t.addedByActorEntityId],
      foreignColumns: [actors.organizationId, actors.entityId],
    }),
    check("message_attachment_purpose", sql`${t.filePurpose} = 'file'`),
    check("message_attachment_position", sql`${t.position} >= 0`),
    unique("message_attachment_file_unique").on(t.messageId, t.fileId),
    index("message_attachment_file_idx").on(t.fileId),
    // Deleting an actor checks for the attachments it added.
    index("message_attachment_actor_idx").on(t.fileOrganizationId, t.addedByActorEntityId),
    index("message_attachment_transcription_user_idx")
      .on(t.transcriptionUserId)
      .where(sql`${t.transcriptionUserId} is not null`),
  ],
);
