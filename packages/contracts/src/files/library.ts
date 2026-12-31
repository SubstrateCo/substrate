import { permissionLevels } from "../access/levels.ts";
import { workspaceLabel, workspaceLabelIds } from "../labels.ts";
import { workspaceInput } from "../workspace.ts";
import { fileSource } from "./attachments.ts";
import { isMarkdownFile } from "./markdown.ts";
import { fileMediaKind, imagePreviewType, videoContentType } from "./media.ts";
import { mimeType } from "./mime.ts";
import { fileRecordTypes } from "./records.ts";
import { z } from "zod";

// SAFETY: The domain registry's own keys are exactly its file record types.
export const libraryRecordTypes = Object.keys(fileRecordTypes) as (keyof typeof fileRecordTypes)[];

export const fileEntryName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(255)
  .refine(
    // oxlint-disable-next-line no-control-regex -- File names must not contain ASCII controls.
    (value) => !/[\\/\u0000-\u001f]/.test(value) && value !== "." && value !== "..",
    "Use a name without slashes or control characters.",
  );
const write = { requestId: z.uuid() };
const labelIds = workspaceLabelIds
  .optional()
  .describe(
    "Saved files only. Replaces active workspace labels. Omit to keep them or send [] to clear.",
  );
export const createFolder = z.strictObject({
  ...write,
  name: fileEntryName,
  parentFolderId: z.uuid().nullable().default(null),
});
export const saveFile = z.strictObject({
  ...write,
  file: fileSource,
  labelIds,
  name: fileEntryName.optional(),
  parentFolderId: z.uuid().nullable().default(null),
  /**
   * True: a file with the same name in the destination takes the new content and keeps its record.
   * Without such a file, the save creates one.
   */
  overwrite: z.boolean().default(false),
});
export const updateFileRecord = z
  .strictObject({
    ...write,
    recordId: z.uuid(),
    labelIds,
    name: fileEntryName.optional(),
    parentFolderId: z.uuid().nullable().optional(),
    confirmAccessChange: z
      .boolean()
      .default(false)
      .describe(
        "Only for requested moves between access roots or to My files. Requires source ownership.",
      ),
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.parentFolderId !== undefined ||
      input.labelIds !== undefined,
    "Set name, parentFolderId or labelIds.",
  );
export const updateFileRecordInput = updateFileRecord.safeExtend(workspaceInput.shape).strip();
export const listLibrary = z.strictObject({
  parentFolderId: z.uuid().nullable().optional(),
  query: z.string().trim().max(200).optional(),
  kind: z.enum(["file", "folder"]).optional(),
  labelIds: workspaceLabelIds
    .min(1)
    .optional()
    .describe("Find saved files with any of these workspace labels."),
  view: z.enum(["mine", "shared", "all"]).default("all"),
  cursor: z.uuid().optional(),
  limit: z.number().int().min(1).max(100).default(50),
});
export const libraryQuery = workspaceInput.extend({
  parentFolderId: z.uuid().optional(),
  root: z.enum(["true"]).optional(),
  query: listLibrary.shape.query,
  kind: listLibrary.shape.kind,
  labelIds: z
    .string()
    .transform((value) => value.split(","))
    .pipe(workspaceLabelIds.min(1))
    .optional(),
  view: listLibrary.shape.view,
  cursor: listLibrary.shape.cursor,
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export const libraryRecord = z.object({
  entityId: z.uuid(),
  entityType: z.enum(libraryRecordTypes),
  name: z.string(),
  parentFolderId: z.uuid().nullable(),
  hasChildFolders: z.boolean().optional(),
  path: z.array(z.object({ entityId: z.uuid(), name: z.string() })).optional(),
  accessEntityId: z.uuid(),
  level: z.enum(permissionLevels),
  archived: z.boolean(),
  labels: z.array(workspaceLabel).optional(),
  contentType: mimeType.nullable(),
  size: z.number().nullable(),
  file: z.object({ type: z.literal("file_record"), recordId: z.uuid() }).nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type LibraryRecord = z.output<typeof libraryRecord>;
export type ListLibrary = z.output<typeof listLibrary>;

/** The library's supported preview formats. Content reads still check access on the server. */
export function filePreviewKind(
  contentType: string | null,
  filename?: string,
): "text" | "image" | "audio" | "video" | "none" {
  if (imagePreviewType(contentType, filename)) return "image";
  if (isMarkdownFile(contentType, filename)) return "text";
  if (!contentType || contentType === "application/octet-stream")
    return videoContentType(contentType, filename) ? "video" : "none";
  const media = fileMediaKind(contentType);
  if (media) return media;
  if (
    contentType.startsWith("text/") ||
    ["application/json", "application/xml"].includes(contentType)
  )
    return "text";
  return "none";
}

export const fileNameFormSchema = z.object({ name: fileEntryName });
