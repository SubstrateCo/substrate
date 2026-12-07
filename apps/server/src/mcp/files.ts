import { externalStaticTools } from "@substrate/contracts/external-assistants/tools";
import {
  externalUploadOf,
  type ExternalAssistantIdentity,
  type ExternalFileStorage,
  type ExternalToolArguments,
  type StoredUploadBytes,
} from "@substrate/database/external-assistants";
import { createStorageRepository, type Database } from "@substrate/database/trusted";

import { signedDownloadSeconds, signedUploadSeconds, type ObjectStorage } from "../storage/types";
import type { ImageCodec } from "../v1/files/images/codec";
import { storeUploadedObject, uploadTtlMs } from "../v1/files/service";

const after = (seconds: number) => new Date(Date.now() + seconds * 1000);

/**
 * The file tools' storage: people's presigned upload flow, with the URLs' real lifetimes. An
 * assistant PUTs its bytes straight to object storage, never through the MCP endpoint.
 */
export function externalFileStorage(storage: ObjectStorage): ExternalFileStorage {
  return {
    uploadTtlMs,
    async signUpload(temporaryKey, contentType, size) {
      const expiresAt = after(signedUploadSeconds);
      return { ...(await storage.signUpload(temporaryKey, contentType, size)), expiresAt };
    },
    async signDownload(objectKey, filename) {
      const expiresAt = after(signedDownloadSeconds);
      return {
        url: await storage.signDownload(objectKey, { kind: "attachment", filename }),
        expiresAt,
      };
    },
  };
}

/**
 * Verifies and stores a complete_upload's bytes before the call's transaction, with the checks of
 * people's completions: one read authorizes it first. Nothing to store for an upload that is not
 * this assistant's, already complete or expired: the tool then says which.
 */
export async function storeExternalUpload(
  deps: { db: Database; storage: ObjectStorage; images: ImageCodec },
  assistant: ExternalAssistantIdentity,
  input: ExternalToolArguments,
): Promise<StoredUploadBytes | undefined> {
  const { uploadId } = externalStaticTools.complete_upload.input.parse(input);
  const row = await externalUploadOf(deps.db, assistant, uploadId);
  if (!row || row.file || row.upload.expiresAt <= new Date()) return undefined;
  const stored = await storeUploadedObject(
    { ...deps, repository: createStorageRepository(deps.db) },
    row.upload,
  );
  return { uploadId, ...stored };
}
