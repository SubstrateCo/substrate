import { contextEntityTypes } from "../../context/input.ts";
import {
  createFolder,
  libraryRecord,
  libraryRecordTypes,
  listLibrary,
  saveFile,
  updateFileRecord,
} from "../../files/library.ts";
import { recordBatch } from "./record-batch.ts";
import { page, singleOrBatch } from "./shared.ts";
import { z } from "zod";

const folderItem = createFolder.omit({ requestId: true });
const fileItem = saveFile.omit({ requestId: true });
const updateItem = z
  .strictObject({
    recordId: updateFileRecord.shape.recordId,
    name: updateFileRecord.shape.name,
    parentFolderId: updateFileRecord.shape.parentFolderId,
    confirmAccessChange: updateFileRecord.shape.confirmAccessChange,
  })
  .refine(
    (input) => input.name !== undefined || input.parentFolderId !== undefined,
    "Set name or parentFolderId on each update.",
  );
const writeOutput = libraryRecord.extend({
  records: z.array(z.object({ recordId: z.uuid(), detail: libraryRecord })).optional(),
});
const folderInput = z
  .strictObject({
    requestId: z.uuid(),
    name: createFolder.shape.name.optional(),
    parentFolderId: z.uuid().nullable().optional(),
    records: recordBatch(folderItem).optional(),
  })
  .superRefine(singleOrBatch(createFolder, "records"));
const fileInput = z
  .strictObject({
    requestId: z.uuid(),
    file: saveFile.shape.file.optional(),
    name: saveFile.shape.name,
    parentFolderId: z.uuid().nullable().optional(),
    overwrite: z.boolean().optional(),
    records: recordBatch(fileItem).optional(),
  })
  .superRefine(singleOrBatch(saveFile, "records"));
const updateInput = z
  .strictObject({
    requestId: z.uuid(),
    recordId: z.uuid().optional(),
    name: updateFileRecord.shape.name,
    parentFolderId: z.uuid().nullable().optional(),
    confirmAccessChange: z.boolean().optional(),
    updates: recordBatch(updateItem, "recordId").optional(),
  })
  .superRefine(singleOrBatch(updateFileRecord, "updates"));

const destination = { field: "parentFolderId", access: "edit", type: "file_folder" } as const;
const shown = [
  { field: "records[].recordId", type: libraryRecordTypes },
  { field: "records[].detail.parentFolderId", type: "file_folder" },
  { field: "records[].detail.accessEntityId", type: libraryRecordTypes },
  { field: "parentFolderId", type: "file_folder" },
  { field: "accessEntityId", type: libraryRecordTypes },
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
  create_folder: {
    title: "Create folder",
    description:
      "Create a folder at the root or inside parentFolderId. For several folders, use records (1–100) instead of single-item fields; all succeed or none do. Batch results are records with recordId and detail in input order. Contents inherit the top-level folder's access. A new root folder is private to your owner.",
    readOnly: false,
    idempotent: true,
    targets: [destination, { ...destination, field: "records[].parentFolderId" }],
    creates: { field: "entityId", type: "file_folder" },
    shows: shown,
    input: folderInput,
    output: writeOutput,
  },
  save_file: {
    title: "Save file",
    description:
      "Save an uploaded file or a readable attachment as a durable file record, optionally in a folder. Use records (1–100) instead of single-item fields to save several files atomically; results are ordered records with recordId and detail. Uses the same bytes. Folder readers can open it: save into a shared folder only when your owner asks for this sharing. Upload first with upload_file; a temporary upload is not a saved record. To update a file that is already saved, such as a report you keep current, set overwrite true with the same name and parentFolderId: that file takes the new content and keeps its ID, links and access. This needs edit access to the file, and its old content is gone. Without overwrite, each save makes another file, also when the name exists.",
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
    ],
    creates: { field: "entityId", type: "file" },
    shows: shown,
    input: fileInput,
    output: writeOutput,
  },
  update_file_record: {
    title: "Rename or move file or folder",
    description:
      "Change only the supplied name or parentFolderId. Use updates (1–100) instead of single-item fields to rename or move several items atomically; results are ordered records with recordId and final detail. Editors can rename and move within the same accessEntityId. Any destination folder needs edit access. Moving to a different accessEntityId or to the root (null) requires ownership of the item and confirmAccessChange true. Set it only for a requested access change. A folder moves with its contents. Cycles are refused.",
    readOnly: false,
    idempotent: true,
    targets: [
      { field: "recordId", access: "edit", type: libraryRecordTypes },
      destination,
      { field: "updates[].recordId", access: "edit", type: libraryRecordTypes },
      { ...destination, field: "updates[].parentFolderId" },
    ],
    shows: shown,
    input: updateInput,
    output: writeOutput,
  },
} as const;
