import type {
  ExternalToolInput,
  ExternalToolOutput,
} from "@substrate/contracts/external-assistants/tools";
import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import type { MimeType } from "@substrate/contracts/files/mime";
import type { FinalObjectKey, TemporaryObjectKey } from "@substrate/contracts/files/object-keys";
import { newId } from "@substrate/contracts/ids";

import type { DatabaseExecutor } from "../../../core/executor";
import type { RepositoryContext } from "../../../core/repository-context";
import { idempotentRequests } from "../../../core/requests/schema";
import type { SessionIdentity } from "../../../core/session/identity";
import { chargeStorage } from "../../../core/storage/quota";
import { createFileUpload, requireScope } from "../../../core/storage/repository";
import { fileUploads, storedFiles } from "../../../core/storage/schema";
import { AccessDeniedError, ConflictError, ValidationError } from "../../../errors";
import { resolveAgentAttachments } from "../../files/agent-attachments";
import type { ExternalAssistantIdentity } from "../identity/repository";
import { and, eq, isNull, sql } from "drizzle-orm";

/**
 * Object storage for the file tools. The server supplies it, so signing and bytes stay out of this
 * package. Signing is local computation; the bytes of a completion are stored before the call's
 * transaction starts.
 */
export interface ExternalFileStorage {
  /** How long a declared upload may wait for its completion, as for people's uploads. */
  uploadTtlMs: number;
  signUpload(
    temporaryKey: TemporaryObjectKey,
    contentType: MimeType,
    size: number,
  ): Promise<{ url: string; headers: Record<string, string>; expiresAt: Date }>;
  signDownload(
    objectKey: FinalObjectKey,
    filename: string,
  ): Promise<{ url: string; expiresAt: Date }>;
  /** complete_upload only: the verified bytes, stored under their final key by the server. */
  completed?: StoredUploadBytes;
}

export interface StoredUploadBytes {
  uploadId: string;
  objectKey: FinalObjectKey;
  contentType: MimeType;
  size: number;
  sha256: string;
}

const notYours = (uploadId: string) =>
  new ValidationError(
    `Upload ${uploadId} is not one of yours. Start an upload with create_upload and use its uploadId.`,
  );
const expired = new ConflictError(
  "This upload expired before it was completed. Start a new one with create_upload and a new requestId.",
);

/**
 * An upload of this assistant, with its stored file once it is complete, in one read. An upload
 * belongs to the assistant whose create_upload ledger row returned its ID: the declaration names
 * only the owner, who may run several assistants. Null for any other upload.
 */
export async function externalUploadOf(
  db: DatabaseExecutor,
  assistant: Pick<ExternalAssistantIdentity, "userId" | "organizationId" | "actorEntityId">,
  uploadId: string,
) {
  const rows = await db
    .select({ upload: fileUploads, file: storedFiles })
    .from(fileUploads)
    .leftJoin(storedFiles, eq(storedFiles.id, fileUploads.id))
    .where(
      and(
        eq(fileUploads.id, uploadId),
        eq(fileUploads.organizationId, assistant.organizationId),
        eq(fileUploads.uploadedBy, assistant.userId),
        eq(fileUploads.purpose, "file"),
        isNull(fileUploads.deletedAt),
        sql`exists (select 1 from ${idempotentRequests}
          where ${idempotentRequests.organizationId} = ${assistant.organizationId}
            and ${idempotentRequests.actorEntityId} = ${assistant.actorEntityId}
            and ${idempotentRequests.operation} = 'create_upload'
            and ${idempotentRequests.result} ->> 'uploadId' = ${uploadId})`,
      ),
    );
  return rows.at(0) ?? null;
}

type StoredFile = typeof storedFiles.$inferSelect;

function uploadedRef(file: StoredFile): ExternalToolOutput<"complete_upload"> {
  return {
    file: { type: "uploaded_file", fileId: file.id },
    filename: file.filename,
    contentType: file.contentType,
    size: file.size,
  };
}

/** The file tools of an external assistant, as its actor in the caller's transaction. */
export function externalFileTools(
  ctx: RepositoryContext,
  identity: Required<SessionIdentity>,
  assistant: ExternalAssistantIdentity,
  storage: ExternalFileStorage | undefined,
) {
  const { db } = ctx;
  function requireStorage() {
    if (!storage) throw new ValidationError("Files are not available on this server.");
    return storage;
  }
  /** A completed upload, while it is still this assistant's. */
  function owned(file: StoredFile) {
    if (file.uploadedByActorEntityId !== identity.actorEntityId) throw new AccessDeniedError();
    return uploadedRef(file);
  }
  return {
    async create_upload(
      input: ExternalToolInput<"create_upload">,
    ): Promise<ExternalToolOutput<"create_upload">> {
      const files = requireStorage();
      const upload = await createFileUpload(
        db,
        { userId: assistant.userId, organizationId: assistant.organizationId },
        {
          purpose: "file",
          filename: input.fileName,
          contentType: input.contentType,
          size: input.byteSize,
        },
        newId(),
        new Date(Date.now() + files.uploadTtlMs),
      );
      const ticket = await files.signUpload(upload.temporaryKey, upload.contentType, upload.size);
      return {
        uploadId: upload.id,
        uploadUrl: ticket.url,
        method: "PUT",
        headers: ticket.headers,
        // The URL ends before the declaration does.
        expiresAt: new Date(
          Math.min(ticket.expiresAt.getTime(), upload.expiresAt.getTime()),
        ).toISOString(),
        maxBytes: MAX_FILE_BYTES,
      };
    },

    async complete_upload(
      input: ExternalToolInput<"complete_upload">,
    ): Promise<ExternalToolOutput<"complete_upload">> {
      const row = await externalUploadOf(db, identity, input.uploadId);
      if (!row) throw notYours(input.uploadId);
      if (row.file) return owned(row.file);
      if (row.upload.expiresAt <= new Date()) throw expired;
      const bytes = storage?.completed;
      if (!bytes || bytes.uploadId !== input.uploadId)
        throw new ConflictError("The upload's PUT has not finished. Send it, then try again.");
      await requireScope(db, identity, "file", true, bytes.size);
      const [file] = await db
        .insert(storedFiles)
        .values({
          id: input.uploadId,
          organizationId: identity.organizationId,
          uploadedByActorEntityId: identity.actorEntityId,
          purpose: "file",
          filename: row.upload.filename,
          objectKey: bytes.objectKey,
          contentType: bytes.contentType,
          size: bytes.size,
          sha256: bytes.sha256,
        })
        .onConflictDoNothing()
        .returning();
      if (file) {
        await chargeStorage(db, identity.organizationId, file.size);
        return uploadedRef(file);
      }
      // A concurrent completion of the same upload won.
      const [existing] = await db
        .select()
        .from(storedFiles)
        .where(eq(storedFiles.id, input.uploadId));
      if (!existing) throw new ConflictError("The upload could not be stored. Try again.");
      return owned(existing);
    },

    async get_file_url(
      input: ExternalToolInput<"get_file_url">,
    ): Promise<ExternalToolOutput<"get_file_url">> {
      const files = requireStorage();
      // The same access checks as sending the file: the source must be readable now.
      const { fileIds } = await resolveAgentAttachments(ctx, identity, [input.file]);
      const [file] = await db
        .select({
          objectKey: storedFiles.objectKey,
          filename: storedFiles.filename,
          contentType: storedFiles.contentType,
          size: storedFiles.size,
        })
        .from(storedFiles)
        .where(eq(storedFiles.id, fileIds[0]!));
      if (!file) throw new AccessDeniedError();
      const signed = await files.signDownload(file.objectKey, file.filename);
      return {
        url: signed.url,
        expiresAt: signed.expiresAt.toISOString(),
        contentType: file.contentType,
        byteSize: file.size,
        fileName: file.filename,
      };
    },
  };
}

/** A completed upload still names a file of this assistant: a replay checks it. */
export async function requireOwnUpload(
  db: DatabaseExecutor,
  identity: Required<SessionIdentity>,
  fileId: string,
) {
  const [file] = await db
    .select({ id: storedFiles.id })
    .from(storedFiles)
    .where(
      and(
        eq(storedFiles.id, fileId),
        eq(storedFiles.organizationId, identity.organizationId),
        eq(storedFiles.uploadedByActorEntityId, identity.actorEntityId),
      ),
    );
  if (!file) throw new AccessDeniedError();
}
