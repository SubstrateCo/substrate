import type { McpInput } from "@substrate/contracts/agent-tools/tools";
import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { newId } from "@substrate/contracts/ids";
import { finalObjectKey } from "@substrate/database/storage";
import { createStorageRepository, type Database } from "@substrate/database/trusted";

import { ServiceError } from "../../shared/service-result";
import type { ObjectStorage } from "../../storage/types";
import { createHash } from "node:crypto";

export async function prepareAgentFileUpload(
  db: Database,
  storage: ObjectStorage,
  organizationId: string,
  input: McpInput<"upload_file">,
) {
  const files = input.files.map((file) => {
    const bytes = Buffer.from(file.data, "base64");
    if (!bytes.length || bytes.length > MAX_FILE_BYTES || bytes.toString("base64") !== file.data)
      throw new ServiceError(
        "INVALID_INPUT",
        `Upload "${file.filename}" as a nonempty file of at most 5 MiB with valid base64 bytes. No files were saved.`,
      );
    const id = newId();
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const objectKey = finalObjectKey(
      { id, purpose: "file", organizationId, ownerUserId: null },
      sha256,
    );
    return {
      bytes,
      prepared: {
        id,
        filename: file.filename,
        contentType: file.contentType,
        size: bytes.length,
        objectKey,
        sha256,
      },
    };
  });
  const repository = createStorageRepository(db);
  await repository.requireStorage(
    organizationId,
    files.reduce((sum, file) => sum + file.bytes.length, 0),
  );
  for (const { bytes, prepared } of files) {
    await repository.addCandidate(prepared.objectKey);
    await storage.putImmutable(prepared.objectKey, bytes, prepared.contentType);
  }
  return files.map((file) => file.prepared);
}
