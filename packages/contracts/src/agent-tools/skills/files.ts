import type { AppGuide } from "./guide.ts";

export const filesGuide: AppGuide = {
  app: "files",
  title: "Files",
  purpose:
    "Store and organize files in folders. Find transcripts, briefs, documents, and other uploads; link them to meetings and other workspace records.",
  rules: [
    "Links add context only. Top-level folder access is inherited. Shared saves and attachments expose files to destination readers: only on request.",
  ],
  inputs: [
    "list_file_records { query?, parentFolderId?, kind?, labelIds?, view?, cursor?, limit? }; omit parentFolderId to search all locations, null for the root.",
    "Writes need requestId: create_folders/create_files use records; update_file_records uses updates [{recordId,changes}].",
  ],
  skill: {
    id: "substrate-files",
    name: "substrate-files",
    description:
      "Use to save, find and organize files and folders, and connect files to meetings or other records.",
    content: `# Files

Use list_file_records to browse saved files and folders. list_files searches message and record attachments instead.
Use labelIds from list_labels to find files with any selected label. On create_files or update_file_records, labelIds replaces active labels on saved files only. Use update_record_labels to add or remove specific labels.
Upload generated local files with upload_file using requestId and files: [{ path, contentType }] (1–20 files, up to 5 MiB each), then pass the ordered files[].file locators to create_files to keep them in Files. An upload alone is temporary.
To update a saved file, such as a report you write again each week, call create_files with overwrite true and the same name and parentFolderId. The file keeps its ID, links and access, and takes the new content; the old content is gone. The name matches without case. If nothing has that name there, the call saves a new file. Without overwrite, a save always makes another file, so a repeated report would pile up copies. Use overwrite only when your owner wants the file replaced; to keep both versions, save under a new name.
Use parentFolderId to choose a folder. Folders have one parent and cannot contain themselves.
Use update_file_records to rename or move. Omitted fields stay unchanged. Editors can move files and folders within the same top-level folder (matching accessEntityId). Any destination folder needs edit access.
For several folders or saves, use records; for several renames or moves, use updates [{ recordId, changes }], or recordIds with shared changes. For one rename or move, use recordId and changes. Batches take 1–100 items and run in input order in one transaction: any failure rolls back every item. All writes return { records: [{ recordId, detail }] } in input order, with final state after all changes, and no duplicate top-level record fields. Set returning to "ids" when only IDs are needed: the result is { records: [], recordIds }, without final detail reads. Reuse the same requestId and exact input for a retry; do not reorder items or change fields under that ID. Item receipts are distinct, including when several saves overwrite the same file. Batch items cannot refer to an earlier result by alias: create a parent folder first when its ID is not known.
Moving to another access root or to My files (parentFolderId null) requires ownership of the item. Set confirmAccessChange true only when your owner requests that change. Do not ask again for a move the owner already requested.
Use update_record_links with updates: [{ recordId, otherRecordId, linked: true }] to connect a saved file to a meeting, task or other record. Use list_related for backlinks.
A contextual link does not share content. attach_files explicitly shares bytes with a record's readers; use it only when the owner asks for that sharing.
Files and folders can be mentioned with @[file:<entityId>] and @[file_folder:<entityId>].
Share a root with share_records. Nested items inherit access; share the returned accessEntityId instead. Files and folders support view, edit or owner. They have no discussion.
Use delete_records with recordType file or file_folder and recordIds for permanent deletion with owner approval. Empty a folder before deleting it. Deleting a saved file does not remove copies attached elsewhere.
To clean up attachments in a discussion, use remove_message_attachments with the exact messageId, attachmentId and filename from the message or list_files. Authorized removals run immediately and detach only the selected references, leaving saved files and shared bytes intact. Keep the final version out of the selection and verify the remaining attachments in the result.
Storage cleanup prunes unreferenced stored files older than 24 hours, then queues their objects for removal after a further 24-hour grace period. Other references keep their bytes; a detach does not promise physical deletion.
`,
  },
};
