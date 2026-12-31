import {
  MAX_ATTACHMENTS,
  attachmentLocator,
  attachmentRemovalStatuses,
  fileSource,
  uploadedFileLocator,
} from "../../files/attachments.ts";
import { MAX_AGENT_UPLOAD_FILES, MAX_FILE_BYTES, createUploadInput } from "../../files/input.ts";
import { mimeType } from "../../files/mime.ts";
import { attachmentTypes } from "../../records/registry.ts";
import { recordBatch } from "./record-batch.ts";
import { id, page, pageInput, requestId, timestamp } from "./shared.ts";
import { z } from "zod";

/** Characters of text read_file returns per call. */
export const fileTextPage = 20_000;

/**
 * Where a file is attached. A file ID alone grants nothing: every read checks access to the
 * message or record the file is attached to.
 */
const fileLocator = attachmentLocator.describe(
  "Where the file is attached. Copy it from a file in a tool result.",
);

const fileRef = z.object({
  file: fileLocator,
  filename: z.string(),
  contentType: mimeType,
  size: z.number().int().describe("Bytes."),
});
const fileRefs = z
  .array(fileRef)
  .describe("Attached files. Open one with read_file, or save it with download_file.");
export const fileRefsOmittedByOlderServers = fileRefs.default([]);
const uploadFilePath = z.strictObject({
  path: z
    .string()
    .min(1)
    .max(4096)
    .describe(
      "The full path of one regular file inside your working folder or your own agent folder. Symlinks and folders are refused.",
    ),
  contentType: createUploadInput.shape.contentType,
});
export const uploadFilePathInput = z
  .object({
    requestId,
    files: z.array(uploadFilePath).min(1).max(MAX_AGENT_UPLOAD_FILES),
  })
  .strict();
const uploadFileBytesInput = z
  .object({
    filename: createUploadInput.shape.filename,
    contentType: createUploadInput.shape.contentType,
    data: z
      .string()
      .min(4)
      .max(4 * Math.ceil(MAX_FILE_BYTES / 3))
      .regex(/^[A-Za-z0-9+/]*={0,2}$/),
  })
  .strict();
export const uploadedFileRef = fileRef.omit({ file: true }).extend({ file: uploadedFileLocator });

const imageContent = z.object({
  kind: z.literal("image"),
  mimeType: z.literal("image/webp"),
  data: z.string().describe("Base64. The host shows it to you as an image."),
});
const textContent = z.object({
  kind: z.literal("text"),
  text: z.string(),
  offset: z.number().int(),
  nextOffset: z
    .number()
    .int()
    .nullable()
    .describe("Pass as offset to read the next part. Null at the end of the file."),
});
const unavailableContent = z.object({
  kind: z.literal("unavailable"),
  reason: z.string(),
});
const fileContent = z.discriminatedUnion("kind", [imageContent, textContent, unavailableContent]);

const mediaType = z
  .string()
  .trim()
  .min(1)
  .max(127)
  .describe('A media type or its start, such as "image/" or "application/pdf".');
const attachment = z.strictObject({
  recordId: id,
  file: fileSource.describe("Copy the file locator from an attachment or upload_file result."),
});
const attachmentResult = fileRef.extend({ changed: z.boolean() });

export const fileTools = {
  remove_message_attachments: {
    title: "Remove message attachments",
    description:
      "Detach authorized, selected attachments from messages. Copy each messageId, attachmentId and filename from read_thread, read_conversation or list_files; filenames alone never select a target. Your owner must be the message author or own the agent that posted it, and still be able to post there. Removes only these references: message text, replies, other attachments, saved Files records and shared bytes stay. Unreferenced bytes are reclaimed later by storage cleanup, not by this call. The batch is atomic: any access or validation failure removes nothing. Missing attachments on authorized messages return missing_or_removed. Returns per-target results and remaining attachments for verification. Uses requestId for safe retries.",
    targets: [{ field: "attachments[].messageId", access: "message" }],
    readOnly: false,
    idempotent: true,
    destructive: true,
    input: z
      .object({
        requestId,
        attachments: z
          .array(
            z
              .object({
                messageId: id,
                attachmentId: id,
                filename: z
                  .string()
                  .min(1)
                  .max(255)
                  .describe(
                    "Exact filename from the tool result; the server verifies it matches the selected attachment.",
                  ),
              })
              .strict(),
          )
          .min(1)
          .max(100)
          .refine(
            (items) =>
              new Set(items.map((item) => `${item.messageId}:${item.attachmentId}`)).size ===
              items.length,
            "Select each attachment only once.",
          ),
      })
      .strict(),
    output: z.object({
      results: z.array(
        z.object({
          messageId: id,
          attachmentId: id,
          filename: z.string(),
          status: z.enum(attachmentRemovalStatuses),
        }),
      ),
      messages: z.array(z.object({ messageId: id, attachments: fileRefs })),
    }),
  },
  upload_file: {
    title: "Upload files",
    description:
      "Upload 1–20 generated files in one call, up to 5 MiB each. Send files with each file's full path and contentType; files must be inside your working folder or your own agent folder. If elsewhere, copy them there first. Returns files in input order. Any failure saves none of the files. They stay private to this agent until published with reply attachments or attach_files. Pass each returned file locator unchanged. Uploading does not send a message.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      requestId,
      files: z.array(uploadFileBytesInput).min(1).max(MAX_AGENT_UPLOAD_FILES),
    }),
    output: z.object({ files: z.array(uploadedFileRef) }),
  },
  list_files: {
    title: "List files",
    description:
      "List files attached to messages and records you can open, newest first. Filter by words in the filename, media type or where they are attached. The tools that read a message or a record already list its files.",
    readOnly: true,
    input: z
      .object({
        query: z.string().trim().min(1).max(200).optional().describe("Words in the filename."),
        mediaType: mediaType.optional(),
        recordId: id.optional().describe("Only attachments on this record."),
        conversationId: id.optional().describe("Only message attachments in this conversation."),
        attachedTo: z
          .enum(["message", "record"])
          .optional()
          .describe("Only files attached to messages, or only files attached to records."),
        ...pageInput,
      })
      .strict(),
    output: page(fileRef.extend({ attachedAt: timestamp })),
  },
  read_file: {
    title: "Read file",
    description:
      "Open a file you can access. An image (PNG, JPEG, WebP or GIF) returns a preview that you can see. A text file (plain text, Markdown, CSV, JSON, XML, YAML, code) returns its text in parts; pass nextOffset for the next part. Other files return unavailable: use download_file and your own tools for them.",
    readOnly: true,
    input: z
      .object({
        file: fileLocator,
        offset: z
          .number()
          .int()
          .min(0)
          .default(0)
          .describe("Text files only: the character to start at."),
      })
      .strict(),
    output: fileRef.extend({ content: fileContent }),
  },
  download_file: {
    title: "Download file",
    description:
      "Save the original bytes of a file you can access into your working folder, so your own tools can open it. Returns the saved path. Do not share the bytes with people who cannot open the file's message or record.",
    readOnly: true,
    input: z.object({ file: fileLocator }).strict(),
    output: fileRef.extend({ data: z.string().describe("Base64 of the original bytes.") }),
  },
  attach_files: {
    targets: [
      { field: "recordId", access: "edit", type: attachmentTypes },
      { field: "file.messageId", access: "message" },
      { field: "file.recordId", access: "view", type: [...attachmentTypes, "file"] },
      { field: "records[].recordId", access: "edit", type: attachmentTypes },
      { field: "records[].file.messageId", access: "message" },
      { field: "records[].file.recordId", access: "view", type: [...attachmentTypes, "file"] },
    ],
    title: "Attach file",
    description: `Attach an uploaded file or a readable message or record attachment to a record. Use recordId and file for one attachment, or records (up to 100 recordId/file items) for an atomic batch; do not mix forms. Batch results are records in input order. Any failure changes nothing. Everyone who can open the destination can then open the file, even if they cannot open the source. Use only when your owner asks for this sharing. Up to ${MAX_ATTACHMENTS} files per record. Needs edit access to the destination and read access to the source. Repeating the call changes nothing.`,
    readOnly: false,
    idempotent: true,
    input: z
      .object({
        requestId,
        recordId: id.optional(),
        file: attachment.shape.file.optional(),
        records: recordBatch(attachment)
          .refine(
            (items) =>
              new Set(items.map((item) => `${item.recordId}:${JSON.stringify(item.file)}`)).size ===
              items.length,
            "Supply each destination and file pair only once.",
          )
          .optional(),
      })
      .strict()
      .refine(
        (input) =>
          input.records
            ? input.recordId === undefined && input.file === undefined
            : input.recordId !== undefined && input.file !== undefined,
        "Supply records, or recordId and file; do not mix the forms.",
      ),
    output: z.union([attachmentResult, z.object({ records: z.array(attachmentResult) })]),
  },
} as const;
