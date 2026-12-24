import { contextEntityTypes } from "../../context/input.ts";
import {
  createFolder,
  libraryRecord,
  libraryRecordTypes,
  listLibrary,
  saveFile,
  updateFileRecord,
} from "../../files/library.ts";
import { page } from "./shared.ts";

const destination = { field: "parentFolderId", access: "edit", type: "file_folder" } as const;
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
      "Create a folder at the root or inside parentFolderId. Contents inherit the top-level folder's access. A new root folder is private to your owner.",
    readOnly: false,
    idempotent: true,
    targets: [destination],
    creates: { field: "entityId", type: "file_folder" },
    input: createFolder,
    output: libraryRecord,
  },
  save_file: {
    title: "Save file",
    description:
      "Save an uploaded file or a readable attachment as a durable file record, optionally in a folder. Uses the same bytes. Folder readers can open it: save into a shared folder only when your owner asks for this sharing. Upload first with upload_file; a temporary upload is not a saved record. To update a file that is already saved, such as a report you keep current, set overwrite true with the same name and parentFolderId: that file takes the new content and keeps its ID, links and access. This needs edit access to the file, and its old content is gone. Without overwrite, each save makes another file, also when the name exists.",
    readOnly: false,
    idempotent: true,
    destructive: true,
    targets: [
      destination,
      { field: "file.recordId", access: "view", type: contextEntityTypes },
      { field: "file.messageId", access: "message" },
    ],
    creates: { field: "entityId", type: "file" },
    input: saveFile,
    output: libraryRecord,
  },
  update_file_record: {
    title: "Rename or move file or folder",
    description:
      "Change only the supplied name or parentFolderId. Editors can rename and move within the same accessEntityId. Any destination folder needs edit access. Moving to a different accessEntityId or to the root (null) requires ownership of the item and confirmAccessChange true. Set it only for a requested access change. A folder moves with its contents. Cycles are refused.",
    readOnly: false,
    idempotent: true,
    targets: [{ field: "recordId", access: "edit", type: libraryRecordTypes }, destination],
    input: updateFileRecord,
    output: libraryRecord,
  },
} as const;
