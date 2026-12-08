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
  const bytes = Buffer.from(input.data, "base64");
  if (!bytes.length || bytes.length > MAX_FILE_BYTES || bytes.toString("base64") !== input.data)
    throw new ServiceError(
      "INVALID_INPUT",
      "Upload a nonempty file of at most 5 MiB with valid base64 bytes.",
    );
  const id = newId();
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const objectKey = finalObjectKey(
    { id, purpose: "file", organizationId, ownerUserId: null },
    sha256,
  );
  const repository = createStorageRepository(db);
  // The tool's insert checks the quota exactly; this saves storing bytes that cannot fit.
  await repository.requireStorage(organizationId, bytes.length);
  // Track storage before I/O; failed or cancelled writes use the existing orphan cleanup.
  await repository.addCandidate(objectKey);
  await storage.putImmutable(objectKey, bytes, input.contentType);
  return {
    id,
    filename: input.filename,
    contentType: input.contentType,
    size: bytes.length,
    objectKey,
    sha256,
  };
}
