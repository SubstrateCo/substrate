import type { RecordAdapters, StructureEdge } from "../context/records/adapter";
import { fileFolders, libraryFiles } from "./library/library.schema";
import { entityAttachments } from "./schema";
import { sql } from "drizzle-orm";

export const fileRecordAdapters = {
  file: {
    structure: [
      {
        relation: "folder",
        ids: ({ organizationId, entityId }) => sql`SELECT ${libraryFiles.parentFolderEntityId} AS id
      FROM ${libraryFiles} WHERE ${libraryFiles.organizationId} = ${organizationId}
      AND ${libraryFiles.entityId} = ${entityId}`,
      },
      {
        relation: "attached_to",
        ids: ({ organizationId, entityId }) => sql`SELECT ${entityAttachments.entityId} AS id
      FROM ${entityAttachments} JOIN ${libraryFiles} ON ${libraryFiles.organizationId} = ${entityAttachments.fileOrganizationId}
      AND ${libraryFiles.storedFileId} = ${entityAttachments.fileId}
      WHERE ${libraryFiles.organizationId} = ${organizationId} AND ${libraryFiles.entityId} = ${entityId}`,
      },
    ],
    contentSearch: "title_only",
  },
  file_folder: {
    structure: [
      {
        relation: "folder",
        ids: ({ organizationId, entityId }) => sql`SELECT ${fileFolders.parentFolderEntityId} AS id
      FROM ${fileFolders} WHERE ${fileFolders.organizationId} = ${organizationId}
      AND ${fileFolders.entityId} = ${entityId}`,
      },
      {
        relation: "contents",
        ids: ({
          organizationId,
          entityId,
        }) => sql`SELECT ${fileFolders.entityId} AS id FROM ${fileFolders}
      WHERE ${fileFolders.organizationId} = ${organizationId} AND ${fileFolders.parentFolderEntityId} = ${entityId}
      UNION ALL SELECT ${libraryFiles.entityId} AS id FROM ${libraryFiles}
      WHERE ${libraryFiles.organizationId} = ${organizationId} AND ${libraryFiles.parentFolderEntityId} = ${entityId}`,
      },
    ],
    contentSearch: "title_only",
  },
} as const satisfies Partial<RecordAdapters>;

export const attachedFilesEdge: StructureEdge = {
  relation: "attached_file",
  ids: ({ organizationId, entityId }) => sql`SELECT ${libraryFiles.entityId} AS id
    FROM ${entityAttachments} JOIN ${libraryFiles} ON ${libraryFiles.organizationId} = ${entityAttachments.fileOrganizationId}
    AND ${libraryFiles.storedFileId} = ${entityAttachments.fileId}
    WHERE ${entityAttachments.organizationId} = ${organizationId} AND ${entityAttachments.entityId} = ${entityId}`,
};
