import {
  MAX_FILE_BYTES,
  type CreateUploadInput,
  type FilePurpose,
} from "@substrate/contracts/files/input";
import type { MimeType } from "@substrate/contracts/files/mime";
import type { TemporaryObjectKey } from "@substrate/contracts/files/object-keys";
import { newId } from "@substrate/contracts/ids";
import {
  finalObjectKey,
  storageCleanupBatchSize,
  type StorageRepository,
  type StorageScope,
} from "@substrate/database/storage";

import { runBoundedStream } from "../../shared/bounded-stream";
import { ServiceError, serviceResult } from "../../shared/service-result";
import { ObjectNotFoundError, type ObjectStorage } from "../../storage/types";
import type { FileDeletionService } from "./deletion";
import type { ImageCodec } from "./images/codec";
import { normalizePicture } from "./images/policy";
import { Stream } from "effect";
import { createHash } from "node:crypto";

export const uploadTtlMs = 15 * 60_000;
const cleanupRounds = 20;

export interface FileServiceDependencies {
  repository: StorageRepository;
  storage: ObjectStorage;
  images: ImageCodec;
}

export async function storeUploadedObject(
  { storage, images, repository }: FileServiceDependencies,
  upload: {
    id: string;
    purpose: FilePurpose;
    organizationId: string | null;
    ownerUserId: string | null;
    temporaryKey: TemporaryObjectKey;
    contentType: MimeType;
    size: number;
  },
) {
  try {
    const hash = createHash("sha256");
    const source = upload.purpose === "file" ? await storage.openUpload(upload.temporaryKey) : null;
    const sizeMismatch = () =>
      new ServiceError("INVALID_INPUT", "Uploaded size does not match the declared size.");
    let size: number;
    let contentType = upload.contentType;
    let picture: Uint8Array | undefined;
    if (source) {
      size = await runBoundedStream(source.body, upload.size, sizeMismatch, (bytes) =>
        Stream.runFold(
          bytes,
          () => 0,
          (total, chunk) => {
            hash.update(chunk);
            return total + chunk.byteLength;
          },
        ),
      );
    } else {
      picture = await storage.read(upload.temporaryKey, MAX_FILE_BYTES);
      size = picture.length;
    }
    if (size !== upload.size) throw sizeMismatch();
    if (picture) {
      picture = await normalizePicture(images, picture, contentType);
      if (picture.length > MAX_FILE_BYTES) throw new RangeError();
      size = picture.length;
      contentType = "image/webp";
      hash.update(picture);
    }
    const sha256 = hash.digest("hex");
    const objectKey = finalObjectKey(upload, sha256);
    await repository.addCandidate(objectKey);
    if (source) {
      if (!(await source.copyTo(objectKey, contentType)))
        throw new ServiceError("CONFLICT", "Upload changed. Try again.");
    } else await storage.putImmutable(objectKey, picture!, contentType);
    return { objectKey, contentType, size, sha256 };
  } catch (error) {
    if (error instanceof RangeError && upload.purpose !== "file")
      throw new ServiceError("PAYLOAD_TOO_LARGE", "File exceeds 5 MB.");
    if (error instanceof ObjectNotFoundError)
      throw new ServiceError("CONFLICT", "Upload has not finished. Try again.");
    throw error;
  }
}

export function createFileService(
  deps: FileServiceDependencies & { deletion: FileDeletionService },
) {
  const { repository, storage } = deps;
  async function removeOrphans(before: Date) {
    for (let round = 0; round < cleanupRounds; round++) {
      const candidates = await repository.cleanupCandidates(before);
      if (!candidates.length) break;
      const forgotten = await deps.deletion.remove(candidates.map(({ objectKey }) => objectKey));
      if (forgotten.length !== candidates.length)
        throw new Error("Storage cleanup did not remove every orphan.");
      if (candidates.length < storageCleanupBatchSize) break;
    }
  }
  async function removeExpired(before: Date) {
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
      if (uploads.length < storageCleanupBatchSize) break;
    }
  }
  return {
    createUpload(scope: StorageScope, input: CreateUploadInput) {
      return serviceResult(async () => {
        const { expectedScope, ...file } = input;
        if (
          expectedScope &&
          (scope.userId !== expectedScope.userId ||
            scope.organizationId !== expectedScope.organizationId)
        )
          throw new ServiceError(
            "CONFLICT",
            "Your account or workspace changed. Reload before sharing.",
          );
        const id = newId();
        const upload = await repository.createUpload(
          scope,
          file,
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
        const stored = await storeUploadedObject(deps, upload);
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
    async cleanup() {
      const before = new Date(Date.now() - 24 * 60 * 60_000);
      // Each queue has its own durable retry state. A failure must not starve the others.
      const errors: unknown[] = [];
      for (const run of [
        repository.pruneUnusedFiles.bind(repository),
        removeOrphans,
        removeExpired,
      ]) {
        try {
          await run(before);
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length === 1) throw errors[0];
      if (errors.length) throw new AggregateError(errors, "Storage cleanup failed.");
    },
  };
}

export type FileService = ReturnType<typeof createFileService>;
