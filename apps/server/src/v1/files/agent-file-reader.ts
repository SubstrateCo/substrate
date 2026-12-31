import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import type { FinalObjectKey } from "@substrate/contracts/files/object-keys";
import type { FileContentReader } from "@substrate/database/mcp";
import { previewObjectKey } from "@substrate/database/storage";

import { ObjectNotFoundError, type ObjectStorage } from "../../storage/types";
import type { ImageCodec } from "./images/codec";
import { previewAttachmentImage } from "./images/policy";

/**
 * The WebP preview of an image object. The first view makes it from the original and keeps it
 * under its own key; later views read only the preview. An object that cannot be previewed keeps
 * an empty preview, so later views neither read nor decode the original again: objects never
 * change. Callers check access on every request. Throws ObjectNotFoundError when the original is
 * gone.
 */
export async function imagePreview(
  storage: ObjectStorage,
  images: ImageCodec,
  objectKey: FinalObjectKey,
) {
  const key = previewObjectKey(objectKey);
  try {
    const stored = await storage.read(key, MAX_FILE_BYTES);
    return stored.byteLength ? stored : null;
  } catch (error) {
    if (!(error instanceof ObjectNotFoundError)) throw error;
  }
  let preview: Uint8Array | null = null;
  try {
    preview = await previewAttachmentImage(images, await storage.read(objectKey, MAX_FILE_BYTES));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  await storage.putImmutable(key, preview ?? new Uint8Array(), "image/webp");
  return preview;
}

export function storageFileReader(storage: ObjectStorage, images: ImageCodec): FileContentReader {
  async function bytes(objectKey: FinalObjectKey) {
    try {
      return await storage.read(objectKey, MAX_FILE_BYTES);
    } catch (error) {
      if (error instanceof ObjectNotFoundError || error instanceof RangeError) return null;
      throw error;
    }
  }
  return {
    bytes,
    async preview(objectKey) {
      try {
        return await imagePreview(storage, images, objectKey);
      } catch (error) {
        if (error instanceof ObjectNotFoundError) return null;
        throw error;
      }
    },
  };
}
