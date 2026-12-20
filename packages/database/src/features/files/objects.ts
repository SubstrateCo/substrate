import { fileEntryName } from "@substrate/contracts/files/library";
import type { recordTypes } from "@substrate/contracts/records";

import { entities } from "../../core/entities/schema";
import { defineObject, fieldCodec, type ObjectField } from "../../core/objects";
import { storedFiles } from "../../core/storage/schema";
import { fileFolders, libraryFiles } from "./library/library.schema";
import { sql, type AnyColumn, type SQL } from "drizzle-orm";

function nativeField<Selection extends AnyColumn | SQL>(key: string, select: Selection) {
  return {
    owner: "files",
    label: key,
    type: "native",
    cardinality: "one",
    operations: ["read"],
    protected: true,
    codec: fieldCodec((value) => value),
    binding: {
      key,
      partition: "native",
      events: key === "parentFolderId" ? "changed" : undefined,
      select,
      read: (record) => record[key],
    },
  } satisfies ObjectField<unknown, Selection>;
}

type FileObjectKind = {
  [Type in keyof typeof recordTypes]: (typeof recordTypes)[Type] extends { parent: "file_folder" }
    ? Type
    : never;
}[keyof typeof recordTypes];

export function fileObject(organizationId: string, kind: FileObjectKind) {
  return defineObject({
    organizationId,
    identity: { kind: "builtin", key: kind },
    revision: 1,
    fields: {
      name: {
        owner: "files",
        label: "Name",
        type: "text",
        cardinality: "one",
        operations: ["read", "write"],
        codec: fieldCodec((value) => fileEntryName.parse(value)),
        binding: {
          key: "title",
          events: "scalar",
          partition: "header",
          select: entities.title,
          read: (record) => record.name,
        },
      },
      parentFolderId: {
        ...nativeField(
          "parentFolderId",
          kind === "file" ? libraryFiles.parentFolderEntityId : fileFolders.parentFolderEntityId,
        ),
        type: "record",
        reference: { target: { type: "entities", types: ["file_folder"] }, inverse: "contents" },
      },
      contentType: nativeField(
        "contentType",
        kind === "file" ? storedFiles.contentType : sql<string | null>`NULL::text`,
      ),
      size: nativeField(
        "size",
        kind === "file" ? storedFiles.size : sql<number | null>`NULL::integer`,
      ),
      storedFileId: nativeField("storedFileId", libraryFiles.storedFileId),
      accessEntityId: nativeField("accessEntityId", entities.accessEntityId),
    },
  });
}
