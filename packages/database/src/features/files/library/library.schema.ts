import { entityIdentity } from "../../../core/entities/identity";
import { entities } from "../../../core/entities/schema";
import { storedFiles } from "../../../core/storage/schema";
import { sql } from "drizzle-orm";
import { check, foreignKey, index, pgTable, text, unique, uuid } from "drizzle-orm/pg-core";

export const fileFolders = pgTable(
  "file_folders",
  {
    ...entityIdentity("file_folder"),
    parentFolderEntityId: uuid("parent_folder_entity_id"),
  },
  (t) => [
    unique("file_folders_org_entity_unique").on(t.organizationId, t.entityId),
    foreignKey({
      columns: [t.organizationId, t.entityId, t.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.parentFolderEntityId],
      foreignColumns: [t.organizationId, t.entityId],
    }),
    check("file_folder_not_self", sql`${t.parentFolderEntityId} <> ${t.entityId}`),
    index("file_folders_parent_idx").on(t.organizationId, t.parentFolderEntityId),
  ],
);

export const libraryFiles = pgTable(
  "library_files",
  {
    ...entityIdentity("file"),
    parentFolderEntityId: uuid("parent_folder_entity_id"),
    storedFileId: uuid("stored_file_id").notNull(),
    filePurpose: text("file_purpose").default("file").notNull(),
  },
  (t) => [
    unique("library_files_org_entity_unique").on(t.organizationId, t.entityId),
    foreignKey({
      columns: [t.organizationId, t.entityId, t.entityType],
      foreignColumns: [entities.organizationId, entities.entityId, entities.entityType],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.organizationId, t.parentFolderEntityId],
      foreignColumns: [fileFolders.organizationId, fileFolders.entityId],
    }),
    foreignKey({
      columns: [t.organizationId, t.storedFileId, t.filePurpose],
      foreignColumns: [storedFiles.organizationId, storedFiles.id, storedFiles.purpose],
    }),
    check("library_file_purpose", sql`${t.filePurpose} = 'file'`),
    index("library_files_parent_idx").on(t.organizationId, t.parentFolderEntityId),
    index("library_files_stored_idx").on(t.storedFileId),
  ],
);
