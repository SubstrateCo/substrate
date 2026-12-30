import { contextEntityTypes } from "../../context/input.ts";
import {
  createFolder,
  libraryRecord,
  libraryRecordTypes,
  listLibrary,
  saveFile,
  updateFileRecord,
} from "../../files/library.ts";
import { compactRecordBatchResult, recordBatch, recordBatchReturning } from "./record-batch.ts";
import { page, singleOrBatch } from "./shared.ts";
import { z } from "zod";

const folderItem = createFolder.omit({ requestId: true });
const fileItem = saveFile.omit({ requestId: true });
const changes = z
  .strictObject({
    name: updateFileRecord.shape.name,
    labelIds: updateFileRecord.shape.labelIds,
    parentFolderId: updateFileRecord.shape.parentFolderId,
    confirmAccessChange: updateFileRecord.shape.confirmAccessChange.optional(),
  })
  .refine(
    (input) =>
      input.name !== undefined ||
      input.parentFolderId !== undefined ||
      input.labelIds !== undefined,
    "Set name, parentFolderId or labelIds in changes.",
  );
const updateItem = z.strictObject({
  recordId: updateFileRecord.shape.recordId,
  changes,
});
const writeOutput = compactRecordBatchResult(libraryRecord);
const folderInput = z
  .strictObject({
    requestId: z.uuid(),
    name: createFolder.shape.name.optional(),
    parentFolderId: z.uuid().nullable().optional(),
    records: recordBatch(folderItem).optional(),
    returning: recordBatchReturning,
  })
  .superRefine(({ returning: _returning, ...input }, ctx) =>
    singleOrBatch(createFolder, "records")(input, ctx),
  );
const fileInput = z
  .strictObject({
    requestId: z.uuid(),
    file: saveFile.shape.file.optional(),
    labelIds: saveFile.shape.labelIds,
    name: saveFile.shape.name,
    parentFolderId: z.uuid().nullable().optional(),
    overwrite: z.boolean().optional(),
    records: recordBatch(fileItem).optional(),
    returning: recordBatchReturning,
  })
  .superRefine(({ returning: _returning, ...input }, ctx) =>
    singleOrBatch(saveFile, "records")(input, ctx),
  );
const updateInput = z
  .strictObject({
    requestId: z.uuid(),
    recordId: z.uuid().optional(),
    recordIds: recordBatch(z.uuid()).optional(),
    changes: changes.optional(),
    updates: recordBatch(updateItem, "recordId").optional(),
    returning: recordBatchReturning,
  })
  .superRefine((input, ctx) => {
    const modes = [input.recordId, input.recordIds, input.updates].filter(
      (value) => value !== undefined,
    ).length;
    if (modes !== 1 || (input.updates ? input.changes !== undefined : !input.changes))
      ctx.addIssue({
        code: "custom",
        message: "Supply updates, recordId and changes, or recordIds and changes.",
      });
    if (input.recordIds && new Set(input.recordIds).size !== input.recordIds.length)
      ctx.addIssue({
        code: "custom",
        path: ["recordIds"],
        message: "Supply each record ID only once.",
      });
  });

const destination = { field: "parentFolderId", access: "edit", type: "file_folder" } as const;
const shown = [
  { field: "records[].recordId", type: libraryRecordTypes },
  { field: "records[].detail.parentFolderId", type: "file_folder" },
  { field: "records[].detail.accessEntityId", type: libraryRecordTypes },
  { field: "records[].detail.labels[].id", type: "label" },
  { field: "recordIds[]", type: libraryRecordTypes },
] as const;
export const fileLibraryTools = {
  list_file_records: {
    title: "Browse files and folders",
    description:
      "Find saved files and folders you can open. Set parentFolderId to browse a folder, null for the root, or omit it to search all locations. Returns record IDs for linking and file locators for reading. list_files instead searches existing message and record attachments.",
    readOnly: true,
    input: listLibrary,
    output: page(libraryRecord),
  },
  create_folders: {
    title: "Create folder",
    description:
      "Create a folder at the root or inside parentFolderId. For several folders, use records (1–100) instead of single-item fields; all succeed or none do. Results are records with recordId and detail in input order. Set returning to ids for recordIds without final detail reads. Contents inherit the top-level folder's access. A new root folder is private to your owner.",
    readOnly: false,
    idempotent: true,
    targets: [destination, { ...destination, field: "records[].parentFolderId" }],
    creates: { field: "records[].recordId", compactField: "recordIds[]", type: "file_folder" },
    shows: shown,
    input: folderInput,
    output: writeOutput,
  },
  create_files: {
    title: "Save file",
    description:
      "Save an uploaded file or a readable attachment as a durable file record, optionally in a folder. Use records (1–100) instead of single-item fields to save several files atomically; results are ordered records with recordId and detail. Set returning to ids for recordIds without final detail reads. Uses the same bytes. Folder readers can open it: save into a shared folder only when your owner asks for this sharing. Upload first with upload_file; a temporary upload is not a saved record. To update a file that is already saved, such as a report you keep current, set overwrite true with the same name and parentFolderId: that file takes the new content and keeps its ID, links and access. This needs edit access to the file, and its old content is gone. Without overwrite, each save makes another file, also when the name exists.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: [
      destination,
      { ...destination, field: "records[].parentFolderId" },
      { field: "file.recordId", access: "view", type: contextEntityTypes },
      { field: "file.messageId", access: "message" },
      { field: "records[].file.recordId", access: "view", type: contextEntityTypes },
      { field: "records[].file.messageId", access: "message" },
      { field: "labelIds[]", access: "view", type: "label" },
      { field: "records[].labelIds[]", access: "view", type: "label" },
    ],
    creates: { field: "records[].recordId", compactField: "recordIds[]", type: "file" },
    shows: shown,
    input: fileInput,
    output: writeOutput,
  },
  update_file_records: {
    title: "Rename or move files and folders, or label saved files",
    description:
      "Rename, move or label with recordId and changes, recordIds and shared changes, or updates [{recordId, changes}] (1–100). labelIds replaces active labels on files only; omit to preserve them. All succeed or none do. Results are ordered records with recordId and final detail; returning ids skips final detail reads and returns recordIds. Editors can rename and move within the same accessEntityId. Any destination folder needs edit access. Moving to a different accessEntityId or to the root (null) requires ownership of the item and confirmAccessChange true in changes. Set it only for a requested access change. A folder moves with its contents. Cycles are refused.",
    readOnly: false,
    idempotent: true,
    targets: [
      { field: "recordId", access: "edit", type: libraryRecordTypes },
      { field: "recordIds[]", access: "edit", type: libraryRecordTypes },
      { ...destination, field: "changes.parentFolderId" },
      { field: "updates[].recordId", access: "edit", type: libraryRecordTypes },
      { ...destination, field: "updates[].changes.parentFolderId" },
      { field: "changes.labelIds[]", access: "view", type: "label" },
      { field: "updates[].changes.labelIds[]", access: "view", type: "label" },
    ],
    shows: shown,
    input: updateInput,
    output: writeOutput,
  },
} as const;
