import type { FinalObjectKey } from "@substrate/contracts/files/object-keys";

import type { ObjectStorage } from "../../storage/types";

const previewCharacters = 100_000;
// Three bytes per UTF-16 code unit, plus room for a cut UTF-8 sequence.
const previewBytes = previewCharacters * 3 + 3;

export async function textPreview(storage: ObjectStorage, objectKey: FinalObjectKey) {
  const head = await storage.readHead(objectKey, previewBytes);
  const whole = head.bytes.length >= head.size;
  const text = new TextDecoder().decode(head.bytes, { stream: !whole });
  return {
    text: text.slice(0, previewCharacters).replace(/[\uD800-\uDBFF]$/u, ""),
    truncated: !whole || text.length > previewCharacters,
    image: false,
  };
}
