import {
  fileTextPage,
  type McpInput,
  type McpOutput,
} from "@substrate/contracts/agent-tools/tools";
import type { MimeType } from "@substrate/contracts/files/mime";
import type { FinalObjectKey } from "@substrate/contracts/files/object-keys";

import type { DatabaseExecutor } from "../../core/executor";
import type { RepositoryContext } from "../../core/repository-context";
import { containsText } from "../../core/search/matching";
import type { SessionIdentity } from "../../core/session/identity";
import { chargeStorage } from "../../core/storage/quota";
import { storedFiles } from "../../core/storage/schema";
import { AccessDeniedError, ValidationError } from "../../errors";
import { resolveAgentAttachments } from "../files/agent-attachments";
import { libraryRepository } from "../files/library/library";
import { messageAttachmentMetadata, recordAttachmentMetadata } from "../files/metadata";
import { createAttachmentRepository, resolveMessageAttachment } from "../files/repository";
import { entityAttachments, messageAttachments } from "../files/schema";
import { visibleConversations } from "../messaging/access";
import { messagingConversations, messagingMessages } from "../messaging/schema";
import { iso } from "./formatting";
import { newest, newestFirstPagination, olderThan } from "./pagination";
import { newestPage } from "./records/search";
import { and, desc, eq, isNull, sql, type SQL } from "drizzle-orm";

type FileRef = Omit<McpOutput<"read_file">, "content">;
type Locator = FileRef["file"];

/**
 * Reads stored bytes for the file tools. The server supplies it, so object storage and image
 * decoding stay out of this package. Each method returns null when the object is missing; preview
 * also returns null for an image it cannot decode.
 */
export interface FileContentReader {
  /** Bytes prepared by the server outside the transaction for this upload call only. */
  upload?: {
    id: string;
    filename: string;
    contentType: MimeType;
    size: number;
    objectKey: FinalObjectKey;
    sha256: string;
  }[];
  /** A decoded and re-encoded WebP preview. Never the untrusted source bytes. */
  preview(objectKey: FinalObjectKey): Promise<Uint8Array | null>;
  bytes(objectKey: FinalObjectKey): Promise<Uint8Array | null>;
}

const previewTypes = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const textTypes = new Set([
  "application/json",
  "application/xml",
  "application/yaml",
  "application/x-yaml",
  "application/javascript",
  "application/typescript",
  "application/sql",
  "application/x-sh",
]);

function isTextType(contentType: string) {
  const type = contentType.toLowerCase();
  return (
    type.startsWith("text/") ||
    textTypes.has(type) ||
    type.endsWith("+json") ||
    type.endsWith("+xml")
  );
}

type Metadata = { id: string; filename: string; contentType: MimeType; size: number };
const describe = (row: Metadata, file: Locator): FileRef => ({
  file,
  filename: row.filename,
  contentType: row.contentType,
  size: row.size,
});

export async function messageFiles(db: DatabaseExecutor, messageIds: string[]) {
  const rows = await messageAttachmentMetadata(db, messageIds);
  const files = new Map<string, FileRef[]>();
  for (const row of rows) {
    const list = files.get(row.messageId) ?? [];
    list.push(
      describe(row, { type: "message_attachment", messageId: row.messageId, attachmentId: row.id }),
    );
    files.set(row.messageId, list);
  }
  return files;
}

/** A record's files. The caller authorizes the record. */
export async function recordFiles(db: DatabaseExecutor, organizationId: string, recordId: string) {
  return (await recordAttachmentMetadata(db, organizationId, recordId)).map((row) =>
    describe(row, { type: "record_attachment", recordId, attachmentId: row.id }),
  );
}

function base64(bytes: Uint8Array) {
  return Buffer.from(bytes).toString("base64");
}

const missing = "The file's content is missing from storage. Tell your owner.";

export function mcpFileTools(
  ctx: RepositoryContext,
  identity: SessionIdentity,
  reader: FileContentReader,
) {
  const { db, scope } = ctx;

  async function resolve(locator: Locator) {
    if (locator.type === "file_record") {
      const file = await libraryRepository(ctx).content(locator.recordId);
      const record = await libraryRepository(ctx).get(locator.recordId);
      return { file, ref: { ...describe(file, locator), filename: record.name } };
    }
    if (locator.type === "message_attachment") {
      const file = await resolveMessageAttachment(
        db,
        identity,
        locator.messageId,
        locator.attachmentId,
      );
      return { file, ref: describe(file, locator) };
    }
    const file = await createAttachmentRepository(ctx).content(
      locator.recordId,
      locator.attachmentId,
    );
    return { file, ref: describe(file, locator) };
  }

  return {
    async attach(input: McpInput<"attach_files">): Promise<McpOutput<"attach_files">> {
      if (input.records)
        return ctx.transaction(async (tx) => {
          const results = [];
          const pairs = new Set<string>();
          for (const attachment of input.records!) {
            const resolved = await resolveAgentAttachments(tx, identity, [attachment.file]);
            const pair = `${attachment.recordId}:${resolved.fileIds[0]}`;
            if (pairs.has(pair))
              throw new ValidationError(
                "Supply each destination and file pair only once, even through different sources.",
              );
            pairs.add(pair);
            const { id, changed } = await createAttachmentRepository(tx).addResolvedFile(
              attachment.recordId,
              resolved.fileIds[0]!,
              resolved.reusedFileIds.length > 0,
            );
            const ref = (
              await recordFiles(tx.db, tx.scope.organizationId, attachment.recordId)
            ).find(
              (file) => file.file.type === "record_attachment" && file.file.attachmentId === id,
            )!;
            results.push({ ...ref, changed });
          }
          return { records: results };
        });
      const recordId = input.recordId!;
      const resolved = await resolveAgentAttachments(ctx, identity, [input.file!]);
      const { id, changed } = await createAttachmentRepository(ctx).addResolvedFile(
        recordId,
        resolved.fileIds[0]!,
        resolved.reusedFileIds.length > 0,
      );
      const { ref } = await resolve({
        type: "record_attachment",
        recordId,
        attachmentId: id,
      });
      return { ...ref, changed };
    },

    async upload(input: McpInput<"upload_file">): Promise<McpOutput<"upload_file">> {
      const files = reader.upload;
      if (!files) throw new ValidationError("File upload is not available in this call.");
      if (
        files.length !== input.files.length ||
        files.some(
          (file, index) =>
            file.filename !== input.files[index]!.filename ||
            file.contentType !== input.files[index]!.contentType,
        )
      )
        throw new AccessDeniedError();
      await db.insert(storedFiles).values(
        files.map((file) => ({
          ...file,
          organizationId: scope.organizationId,
          uploadedByActorEntityId: scope.actorEntityId,
          purpose: "file" as const,
        })),
      );
      await chargeStorage(
        db,
        scope.organizationId,
        files.reduce((sum, file) => sum + file.size, 0),
      );
      return {
        files: files.map((file) => ({
          file: { type: "uploaded_file" as const, fileId: file.id },
          filename: file.filename,
          contentType: file.contentType,
          size: file.size,
        })),
      };
    },

    async list(input: McpInput<"list_files">): Promise<McpOutput<"list_files">> {
      if (input.recordId && input.conversationId)
        throw new ValidationError("Filter by recordId or conversationId, not both.");
      if (
        (input.recordId && input.attachedTo === "message") ||
        (input.conversationId && input.attachedTo === "record")
      )
        throw new ValidationError(
          "attachedTo conflicts with the destination filter. Leave attachedTo out.",
        );
      if (input.recordId) await ctx.requireAccess(input.recordId, "view");
      const p = newestFirstPagination(scope, "list_files", input);
      const filters = (): SQL | undefined =>
        and(
          input.query ? containsText(storedFiles.filename, input.query) : undefined,
          input.mediaType
            ? sql`lower(${storedFiles.contentType}) like ${`${input.mediaType.toLowerCase().replace(/[\\%_]/g, "\\$&")}%`}`
            : undefined,
        );
      const fileColumns = {
        filename: storedFiles.filename,
        contentType: storedFiles.contentType,
        size: storedFiles.size,
      };
      const branches: Promise<(FileRef & { id: string; at: Date | string })[]>[] = [];
      if (input.attachedTo !== "record" && !input.recordId) {
        const at = newest(messageAttachments.createdAt);
        branches.push(
          db
            .select({
              id: messageAttachments.id,
              messageId: messageAttachments.messageId,
              at,
              ...fileColumns,
            })
            .from(messageAttachments)
            .innerJoin(
              messagingMessages,
              and(
                eq(messagingMessages.id, messageAttachments.messageId),
                isNull(messagingMessages.deletedAt),
              ),
            )
            .innerJoin(
              messagingConversations,
              eq(messagingConversations.id, messageAttachments.conversationId),
            )
            .innerJoin(storedFiles, eq(storedFiles.id, messageAttachments.fileId))
            .where(
              and(
                visibleConversations(db, identity),
                input.conversationId
                  ? eq(messageAttachments.conversationId, input.conversationId)
                  : undefined,
                filters(),
                olderThan(p, at, messageAttachments.id),
              ),
            )
            .orderBy(desc(at), desc(messageAttachments.id))
            .limit(p.take)
            .then((rows) =>
              rows.map((row) => ({
                ...describe(row, {
                  type: "message_attachment",
                  messageId: row.messageId,
                  attachmentId: row.id,
                }),
                id: row.id,
                at: row.at,
              })),
            ),
        );
      }
      if (input.attachedTo !== "message" && !input.conversationId) {
        const at = newest(entityAttachments.createdAt);
        branches.push(
          db
            .select({
              id: entityAttachments.id,
              recordId: entityAttachments.entityId,
              at,
              ...fileColumns,
            })
            .from(entityAttachments)
            .innerJoin(storedFiles, eq(storedFiles.id, entityAttachments.fileId))
            .where(
              and(
                eq(entityAttachments.organizationId, scope.organizationId),
                ctx.readable(entityAttachments.entityId),
                input.recordId ? eq(entityAttachments.entityId, input.recordId) : undefined,
                filters(),
                olderThan(p, at, entityAttachments.id),
              ),
            )
            .orderBy(desc(at), desc(entityAttachments.id))
            .limit(p.take)
            .then((rows) =>
              rows.map((row) => ({
                ...describe(row, {
                  type: "record_attachment",
                  recordId: row.recordId,
                  attachmentId: row.id,
                }),
                id: row.id,
                at: row.at,
              })),
            ),
        );
      }
      const page = await newestPage(p, branches);
      return {
        items: page.items.map(({ id: _id, at, ...ref }) => ({
          ...ref,
          attachedAt: iso(at),
        })),
        nextCursor: page.nextCursor,
      };
    },

    async read(input: McpInput<"read_file">): Promise<McpOutput<"read_file">> {
      const { file, ref } = await resolve(input.file);
      const files = reader;
      if (previewTypes.has(file.contentType.toLowerCase())) {
        const preview = await files.preview(file.objectKey);
        if (!preview)
          return {
            ...ref,
            content: {
              kind: "unavailable",
              reason:
                "This image cannot be previewed. It may be damaged or too large. Use download_file to get the original.",
            },
          };
        return {
          ...ref,
          content: { kind: "image", mimeType: "image/webp", data: base64(preview) },
        };
      }
      if (!isTextType(file.contentType))
        return {
          ...ref,
          content: {
            kind: "unavailable",
            reason: `read_file cannot show ${file.contentType} files. Use download_file and open the saved file with your own tools.`,
          },
        };
      const bytes = await files.bytes(file.objectKey);
      if (!bytes) return { ...ref, content: { kind: "unavailable", reason: missing } };
      const text = new TextDecoder("utf-8").decode(bytes);
      if (input.offset > text.length)
        throw new ValidationError("offset is past the end of the file.");
      const end = Math.min(text.length, input.offset + fileTextPage);
      return {
        ...ref,
        content: {
          kind: "text",
          text: text.slice(input.offset, end),
          offset: input.offset,
          nextOffset: end < text.length ? end : null,
        },
      };
    },

    async download(input: McpInput<"download_file">): Promise<McpOutput<"download_file">> {
      const { file, ref } = await resolve(input.file);
      const bytes = await reader.bytes(file.objectKey);
      if (!bytes) throw new ValidationError(missing);
      return { ...ref, data: base64(bytes) };
    },
  };
}
