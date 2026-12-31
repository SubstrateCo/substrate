import type { FilePurpose } from "@substrate/contracts/files/input";
import type {
  FinalObjectKey,
  PreviewObjectKey,
  StorageObjectKey,
  TemporaryObjectKey,
} from "@substrate/contracts/files/object-keys";

export interface UploadObjectKeyInput {
  id: string;
  purpose: FilePurpose;
  ownerUserId: string | null;
  organizationId: string | null;
}

function uploadObjectPath(upload: UploadObjectKeyInput): string {
  const personal = upload.purpose === "avatar";
  const owner = personal ? upload.ownerUserId : upload.organizationId;
  if (!owner) throw new Error("Upload owner is required to generate an object key.");
  return `${personal ? "users" : "organizations"}/${encodeURIComponent(owner)}/${encodeURIComponent(upload.purpose)}/${encodeURIComponent(upload.id)}`;
}

export function temporaryObjectKey(upload: UploadObjectKeyInput): TemporaryObjectKey {
  return `temporary/${uploadObjectPath(upload)}`;
}

export function finalObjectKey(upload: UploadObjectKeyInput, sha256: string): FinalObjectKey {
  return `objects/${uploadObjectPath(upload)}/${sha256}${upload.purpose === "file" ? "" : ".webp"}`;
}

/** The WebP preview made from an image object. Candidate cleanup deletes it with the object. */
export function previewObjectKey(objectKey: StorageObjectKey): PreviewObjectKey {
  return `previews/${objectKey}.webp`;
}
