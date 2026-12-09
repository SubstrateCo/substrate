import type { AppGuide } from "./guide.ts";

export const filesGuide: AppGuide = {
  app: "files",
  title: "Files",
  purpose:
    "Store and organize files in folders. Find transcripts, briefs, documents, and other uploads; link them to meetings and other workspace records.",
  rules: [
    "A folder location is structure; a related record is context. Use link_records for context, never to move a file. A link grants no access.",
    "Folder contents inherit the top-level folder's access. Saving into a shared folder or attaching a file to a record makes the bytes available to that destination's readers. Do this only when your owner asks.",
  ],
  inputs: [
    "list_file_records { query?, parentFolderId?, kind?, view?, cursor?, limit? }; omit parentFolderId to search all locations, null for the root.",
    "create_folder { requestId, name, parentFolderId? }; save_file { requestId, file, name?, parentFolderId?, overwrite? } uses a locator from upload_file or a readable attachment. overwrite true replaces the content of the file with that name there.",
    "update_file_record { requestId, recordId, name?, parentFolderId?, confirmAccessChange? }; use generic get_record, share_record, delete_records, link_records, unlink_records and list_related on returned entityId.",
  ],
  skill: {
    id: "substrate-files",
    name: "substrate-files",
    description:
      "Use to save, find and organize files and folders, and connect files to meetings or other records.",
    content: `# Files

Use list_file_records to browse saved files and folders. list_files searches message and record attachments instead.
Upload a generated local file with upload_file, then save_file to keep it in Files. An upload alone is temporary.
To update a saved file, such as a report you write again each week, call save_file with overwrite true and the same name and parentFolderId. The file keeps its ID, links and access, and takes the new content; the old content is gone. The name matches without case. If nothing has that name there, the call saves a new file. Without overwrite, a save always makes another file, so a repeated report would pile up copies. Use overwrite only when your owner wants the file replaced; to keep both versions, save under a new name.
Use parentFolderId to choose a folder. Folders have one parent and cannot contain themselves.
Use update_file_record to rename or move. Omitted fields stay unchanged. A move needs owner access on the item and edit access on the destination.
When the owner asks to move an item between access containers, set confirmAccessChange true. Do not ask again for a move the owner already requested.
Use link_records to connect a saved file to a meeting, task or other record. Use list_related for backlinks.
A contextual link does not share content. attach_file explicitly shares bytes with a record's readers; use it only when the owner asks for that sharing.
Files and folders can be mentioned with @[file:<entityId>] and @[file_folder:<entityId>].
Share a root with share_record. Nested items inherit access; share the returned accessEntityId instead.
Use delete_records with recordType file or file_folder and recordIds for permanent deletion with owner approval. Empty a folder before deleting it. Deleting a saved file does not remove copies attached elsewhere.
To clean up attachments in a discussion, use remove_message_attachments with the exact messageId, attachmentId and filename from the message or list_files. This is a separate, owner-approved detach, not deletion of a saved file or shared bytes. Keep the final version out of the selection and verify the remaining attachments after approval.
Storage cleanup prunes unreferenced stored files older than 24 hours, then queues their objects for removal after a further 24-hour grace period. Other references keep their bytes; a detach does not promise physical deletion.
`,
  },
};
