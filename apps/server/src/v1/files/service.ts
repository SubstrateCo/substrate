import {
  MAX_FILE_BYTES,
  type CreateUploadInput,
  type FilePurpose,
} from "@substrate/contracts/files/input";
import { newId } from "@substrate/contracts/ids";
import {
  finalObjectKey,
  previewObjectKey,
  type StorageRepository,
  type StorageScope,
} from "@substrate/database/storage";

import { ServiceError, serviceResult } from "../../shared/service-result";
import { ObjectNotFoundError, type ObjectStorage } from "../../storage/types";
import type { ImageCodec } from "./images/codec";
import { normalizePicture } from "./images/policy";
import { createHash } from "node:crypto";

/** How long a declared upload waits for its completion. */
export const uploadTtlMs = 15 * 60_000;
const cleanupRounds = 20;

export interface FileServiceDependencies {
  repository: StorageRepository;
  storage: ObjectStorage;
  images: ImageCodec;
}

/** A declared upload, as `file_uploads` holds it. */
interface DeclaredUpload {
  id: string;
  purpose: FilePurpose;
  organizationId: string | null;
  ownerUserId: string | null;
  temporaryKey: string;
  contentType: string;
  size: number;
}

/**
 * Reads an upload's object from its temporary key, checks it against the declaration, and stores
 * it under its final key. A picture is re-encoded as WebP. People's and assistants' completions
 * share it. Object storage I/O: call it outside a database transaction.
 */
export async function storeUploadedObject(
  deps: Pick<FileServiceDependencies, "storage" | "images"> & {
    repository: Pick<StorageRepository, "addCandidate">;
  },
  upload: DeclaredUpload,
) {
  const { storage, images, repository } = deps;
  let bytes: Uint8Array;
  try {
    bytes = await storage.read(upload.temporaryKey, MAX_FILE_BYTES);
  } catch (error) {
    if (error instanceof RangeError)
      throw new ServiceError("PAYLOAD_TOO_LARGE", "File exceeds 5 MB.");
    if (error instanceof ObjectNotFoundError)
      throw new ServiceError("CONFLICT", "Upload has not finished. Try again.");
    throw error;
  }
  if (bytes.length !== upload.size)
    throw new ServiceError("INVALID_INPUT", "Uploaded size does not match the declared size.");
  const isPicture = upload.purpose !== "file";
  if (isPicture) bytes = await normalizePicture(images, bytes, upload.contentType);
  if (bytes.length > MAX_FILE_BYTES)
    throw new ServiceError("PAYLOAD_TOO_LARGE", "File exceeds 5 MB.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const objectKey = finalObjectKey(upload, sha256);
  const contentType = isPicture ? "image/webp" : upload.contentType;
  await repository.addCandidate(objectKey);
  await storage.putImmutable(objectKey, bytes, contentType);
  return { objectKey, contentType, size: bytes.length, sha256 };
}

export function createFileService(deps: FileServiceDependencies) {
  const { repository, storage, images } = deps;
  return {
    createUpload(scope: StorageScope, input: CreateUploadInput) {
      return serviceResult(async () => {
        const id = newId();
        const upload = await repository.createUpload(
          scope,
          input,
          id,
          new Date(Date.now() + uploadTtlMs),
        );
        const ticket = await storage.signUpload(upload.temporaryKey, input.contentType, input.size);
        return { uploadId: id, uploadUrl: ticket.url, headers: ticket.headers };
      });
    },
    completeUpload(scope: StorageScope, id: string) {
      return serviceResult(async () => {
        const { upload, completed } = await repository.getUpload(scope, id);
        if (completed) return { fileId: completed.id };
        if (upload.expiresAt <= new Date())
          throw new ServiceError("CONFLICT", "Upload expired. Start a new upload.");
        const stored = await storeUploadedObject({ repository, storage, images }, upload);
        const file = await repository.complete(scope, id, stored);
        return { fileId: file.id };
      });
    },
    content(scope: StorageScope, id: string) {
      return serviceResult(async () => {
        const file = await repository.getReadable(scope, id);
        if (!file) throw new ServiceError("NOT_FOUND", "File not found or access denied.");
        const url = await storage.signDownload(
          file.objectKey,
          file.purpose === "file"
            ? { kind: "attachment", filename: file.filename }
            : { kind: "inline" },
        );
        return { url };
      });
    },
    bytes(scope: StorageScope, id: string) {
      return serviceResult(async () => {
        const file = await repository.getReadable(scope, id);
        if (!file) throw new ServiceError("NOT_FOUND", "File not found or access denied.");
        if (file.purpose === "file")
          throw new ServiceError("NOT_FOUND", "Picture not found or access denied.");
        try {
          return { bytes: await storage.read(file.objectKey, MAX_FILE_BYTES) };
        } catch (error) {
          if (error instanceof ObjectNotFoundError)
            throw new ServiceError("NOT_FOUND", "Picture not found or access denied.");
          throw error;
        }
      });
    },
    usage(scope: StorageScope) {
      return serviceResult(() => repository.usage(scope));
    },
    deleteFile(scope: StorageScope, id: string) {
      return serviceResult(async () => {
        await repository.deleteFile(scope, id);
        return { fileId: id };
      });
    },
    async cleanup() {
      const before = new Date(Date.now() - 24 * 60 * 60_000);
      await repository.pruneUnusedFiles(before);
      // Each round handles one repository batch. The cap bounds one run; the next run continues.
      for (let round = 0; round < cleanupRounds; round++) {
        const candidates = await repository.cleanupCandidates(before);
        if (!candidates.length) break;
        // An image's preview goes with its object, whichever path deleted the file row.
        const removed = new Set(
          await storage.removeMany(
            candidates.flatMap(({ objectKey }) => [objectKey, previewObjectKey(objectKey)]),
          ),
        );
        const forgotten = candidates
          .map((candidate) => candidate.objectKey)
          .filter(
            (objectKey) => removed.has(objectKey) && removed.has(previewObjectKey(objectKey)),
          );
        await repository.forgetCandidates(forgotten);
        if (forgotten.length !== candidates.length)
          throw new Error("Storage cleanup did not remove every orphan.");
      }
      for (let round = 0; round < cleanupRounds; round++) {
        const uploads = await repository.expiredUploads(before);
        if (!uploads.length) break;
        const removed = new Set(
          await storage.removeMany(uploads.map((upload) => upload.temporaryKey)),
        );
        const completed = uploads.filter((upload) => removed.has(upload.temporaryKey));
        await repository.forgetUploads(completed.map((upload) => upload.id));
        if (completed.length !== uploads.length)
          throw new Error("Storage cleanup did not remove every temporary object.");
      }
    },
  };
}

export type FileService = ReturnType<typeof createFileService>;
