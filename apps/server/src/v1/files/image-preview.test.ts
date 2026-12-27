import { previewObjectKey } from "@substrate/database/storage";

import { scopeFixture } from "../../test-support";
import { memoryStorage } from "../mcp/test-support";
import { storageFileReader } from "./agent-file-reader";
import { createAttachmentService } from "./attachments";
import type { ImageCodec } from "./images/codec";
import { createSharpImageCodec } from "./images/image";
import { expect, test } from "bun:test";
import sharp from "sharp";

const key = "objects/organizations/org/file/upload/hash";

async function fixture() {
  const png = await sharp({
    create: { width: 2400, height: 1200, channels: 3, background: "#336699" },
  })
    .png()
    .toBuffer();
  const storage = memoryStorage(new Map([[key, new Uint8Array(png)]]));
  const reads: string[] = [];
  const read = storage.read.bind(storage);
  storage.read = async (objectKey, maxBytes) => {
    reads.push(objectKey);
    return read(objectKey, maxBytes);
  };
  const codec = createSharpImageCodec();
  let decodes = 0;
  const images: ImageCodec = {
    decode: (bytes, options) => {
      decodes++;
      return codec.decode(bytes, options);
    },
  };
  return { storage, images, reads, decodes: () => decodes };
}

test("a library image preview is made once and read from its own key afterwards", async () => {
  const f = await fixture();
  const reader = storageFileReader(f.storage, f.images);
  const first = await reader.preview(key);
  const second = await reader.preview(key);
  expect(second).toEqual(first);
  expect(f.decodes()).toBe(1);
  expect(f.reads.filter((objectKey) => objectKey === key)).toHaveLength(1);
  expect(f.storage.objects.get(previewObjectKey(key))).toEqual(first!);
  expect((await sharp(first!).metadata()).width).toBe(1600);
});

test("an image that cannot be previewed is read and decoded once, then remembered", async () => {
  const f = await fixture();
  f.storage.objects.set(key, new TextEncoder().encode("not an image"));
  const reader = storageFileReader(f.storage, f.images);
  const views = [await reader.preview(key), await reader.preview(key), await reader.preview(key)];
  expect(views).toEqual([null, null, null]);
  expect(f.decodes()).toBe(1);
  expect(f.reads.filter((objectKey) => objectKey === key)).toHaveLength(1);
});

test("a message attachment preview reuses the stored preview and still checks access each time", async () => {
  const f = await fixture();
  const scope = scopeFixture();
  let checks = 0;
  // SAFETY: The preview calls only `messageContent` of the files repository.
  scope.repositories = {
    files: {
      messageContent: async () => {
        checks++;
        return { objectKey: key };
      },
    },
  } as never;
  const service = createAttachmentService({
    storage: f.storage,
    images: f.images,
  });
  const input = {
    organizationId: "org",
    conversationId: crypto.randomUUID(),
    messageId: crypto.randomUUID(),
    attachmentId: crypto.randomUUID(),
  };
  const first = await service.messageAttachmentPreview(scope, input);
  const second = await service.messageAttachmentPreview(scope, input);
  expect(first.success).toBe(true);
  expect(second.success).toBe(true);
  expect(first.success && second.success && second.data.bytes).toEqual(
    first.success && first.data.bytes,
  );
  expect(checks).toBe(2);
  expect(f.decodes()).toBe(1);
  expect(f.reads.filter((objectKey) => objectKey === key)).toHaveLength(1);
});
