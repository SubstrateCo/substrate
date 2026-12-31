import { uploadedFileRef } from "../agent-tools/tools/files.ts";
import { id, requestId, timestamp, type ToolDefinition } from "../agent-tools/tools/shared.ts";
import { fileSource } from "../files/attachments.ts";
import { MAX_FILE_BYTES, createUploadInput } from "../files/input.ts";
import { mimeType } from "../files/mime.ts";
import { z } from "zod";

/**
 * Files for an external assistant, which has no local folder: it uploads bytes with an HTTP PUT to
 * a short-lived URL, not through a tool call, and reads originals from a short-lived URL.
 */
export const externalFileTools = {
  create_upload: {
    title: "Create upload",
    description: `Start the upload of a file you made, up to ${MAX_FILE_BYTES / 1024 / 1024} MiB, to send it with reply. Then send PUT to uploadUrl with headers and exactly byteSize bytes as the body before expiresAt, and call complete_upload. The URL holds no credential: do not send your key to it. A retry with the same requestId returns the same upload; after expiresAt, start a new upload with a new requestId.`,
    readOnly: false,
    idempotent: true,
    input: z.strictObject({
      requestId,
      fileName: createUploadInput.shape.filename.describe("The file name people see."),
      contentType: createUploadInput.shape.contentType.describe(
        "The media type, such as text/csv or application/pdf.",
      ),
      byteSize: createUploadInput.shape.size
        .max(MAX_FILE_BYTES)
        .describe("The exact size of the file in bytes."),
    }),
    output: z.object({
      uploadId: id,
      uploadUrl: z.string(),
      method: z.literal("PUT"),
      headers: z
        .record(z.string(), z.string())
        .describe("Send these headers with the PUT, unchanged."),
      expiresAt: timestamp,
      maxBytes: z.number().int(),
    }),
  },
  complete_upload: {
    title: "Complete upload",
    description:
      "Finish an upload after its PUT succeeded. Returns the file's locator: pass it unchanged in reply attachments. The file stays private to you until you send it; an upload that is never sent is deleted after a day. A retry with the same requestId returns the same file.",
    readOnly: false,
    idempotent: true,
    input: z.strictObject({ requestId, uploadId: id.describe("The uploadId from create_upload.") }),
    output: uploadedFileRef,
  },
  get_file_url: {
    title: "Get file URL",
    description:
      "Get a URL that downloads the original bytes of a file you can open, such as a PDF that read_file cannot show. The URL works for about a minute: fetch it at once, and never post it, because anyone with it can download the file.",
    readOnly: true,
    input: z.strictObject({
      file: fileSource.describe(
        "A file locator from a tool result: a message or record attachment, or your upload.",
      ),
    }),
    output: z.object({
      url: z.string(),
      expiresAt: timestamp,
      contentType: mimeType,
      byteSize: z.number().int(),
      fileName: z.string(),
    }),
  },
} as const satisfies Record<string, ToolDefinition>;
