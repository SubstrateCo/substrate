import type { StorageObjectKey, TemporaryObjectKey } from "@substrate/contracts/files/object-keys";
import { previewObjectKey, type StorageRepository } from "@substrate/database/storage";

import type { ObjectStorage } from "../../storage/types";
import { memoryStorage } from "../mcp/test-support";
import { createFileDeletionService } from "./deletion";
import { createSharpImageCodec } from "./images/image";
import { createFileService } from "./service";
import { describe, expect, mock, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import sharp from "sharp";

test("a share cannot upload into a different account or workspace after a session switch", async () => {
  const { service } = fixture();
  for (const scope of [
    { userId: "bob", organizationId: "org" },
    { userId: "alice", organizationId: "other" },
  ]) {
    expect(
      await service.createUpload(scope, {
        purpose: "file",
        filename: "note.txt",
        contentType: "text/plain",
        size: 5,
        expectedScope: { userId: "alice", organizationId: "org" },
      }),
    ).toMatchObject({ success: false, error: { code: "CONFLICT" } });
  }
});

function fixture() {
  const id = crypto.randomUUID();
  const upload: Awaited<ReturnType<StorageRepository["createUpload"]>> = {
    id,
    uploadedBy: "alice",
    ownerUserId: null,
    organizationId: "org",
    purpose: "file",
    filename: "a.txt",
    contentType: "text/plain",
    size: 5,
    temporaryKey: `temporary/${id}`,
    expiresAt: new Date(Date.now() + 60_000),
    deletedAt: null,
    createdAt: new Date(),
  };
  let completed: Awaited<ReturnType<StorageRepository["getUpload"]>>["completed"] = null;
  const objects = new Map<string, Uint8Array>([
    [upload.temporaryKey, new TextEncoder().encode("hello")],
  ]);
  const candidates = new Set<StorageObjectKey>(["objects/orphan"]);
  const forgottenCandidates: string[][] = [];
  const forgottenUploads: string[][] = [];
  const removedBatches: string[][] = [];
  const expiredUploads = new Map<string, { id: string; temporaryKey: TemporaryObjectKey }>([
    [id, { id, temporaryKey: upload.temporaryKey }],
  ]);
  const repository: StorageRepository = {
    createUpload: async () => upload,
    getUpload: async () => ({ upload, completed }),
    usage: async () => ({ usedBytes: completed?.size ?? 0, quotaBytes: 10 }),
    requireStorage: async () => {},
    addCandidate: async () => {},
    complete: async (_scope, _id, data) =>
      (completed ??= { ...upload, ...data, uploadedByActorEntityId: null, publishedAt: null }),
    requirePictureAccess: async () => {},
    canReadPicture: async () => true,
    getReadable: async () => completed,
    deleteFile: async () => {
      completed = null;
    },
    cleanupCandidates: async () => [...candidates].map((objectKey) => ({ objectKey })),
    pruneUnusedFiles: async () => {},
    forgetCandidates: async (keys) => {
      forgottenCandidates.push(keys);
      for (const key of keys) candidates.delete(key);
    },
    expiredUploads: async () => [...expiredUploads.values()],
    forgetUploads: async (ids) => {
      forgottenUploads.push(ids);
      for (const uploadId of ids) expiredUploads.delete(uploadId);
    },
  };
  const storage: ObjectStorage = {
    ...memoryStorage(objects),
    stream: () => Promise.reject(new Error("Not used by the file service.")),
    signUpload: async () => ({
      url: "https://s3.test/upload",
      headers: { "Content-Type": upload.contentType },
    }),
    signDownload: async () => "https://s3.test/content",
    removeMany: async (keys) => {
      removedBatches.push(keys);
      for (const key of keys) objects.delete(key);
      return keys;
    },
    removePrefix: () => Promise.reject(new Error("Not used by the file service.")),
  };
  const service = createFileService({
    deletion: createFileDeletionService({ storage, repository }),
    repository,
    storage,
    images: createSharpImageCodec(),
  });
  return {
    id,
    upload,
    objects,
    repository,
    storage,
    service,
    candidates,
    forgottenCandidates,
    forgottenUploads,
    removedBatches,
    expiredUploads,
    scope: { userId: "alice", organizationId: "org" },
  };
}

test("legacy picture bytes require a readable normalized picture, never a generic file", async () => {
  const f = fixture();
  await f.service.completeUpload(f.scope, f.id);
  const generic = await f.service.bytes(f.scope, f.id);
  expect(!generic.success && generic.error.code).toBe("NOT_FOUND");
  const readable = await f.repository.getReadable(f.scope, f.id);
  if (!readable) throw new Error("Expected completed file.");
  readable.purpose = "avatar";
  const picture = await f.service.bytes(f.scope, f.id);
  expect(picture.success && new TextDecoder().decode(picture.data.bytes)).toBe("hello");
  await f.repository.deleteFile(f.scope, f.id);
  const deleted = await f.service.bytes(f.scope, f.id);
  expect(!deleted.success && deleted.error.code).toBe("NOT_FOUND");
});

describe("file workflow", () => {
  test("an oversized upload stays invalid when cancellation fails and releases its reader", async () => {
    const f = fixture();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(f.upload.size));
        controller.enqueue(Uint8Array.of(1));
      },
      cancel() {
        return Promise.reject(new Error("Cleanup failed"));
      },
    });
    const copyTo = mock(async () => true);
    f.storage.openUpload = async () => ({ body, copyTo });

    expect(await f.service.completeUpload(f.scope, f.id)).toMatchObject({
      success: false,
      error: { code: "INVALID_INPUT" },
    });
    expect(body.locked).toBe(false);
    expect(copyTo).not.toHaveBeenCalled();
  });

  test("large uploads are hashed incrementally and copied without buffering the object", async () => {
    const f = fixture();
    const chunk = new Uint8Array(1024 ** 2);
    f.upload.size = 8 * chunk.length;
    f.storage.read = async () => {
      throw new Error("Large uploads cannot use an in-memory read.");
    };
    let remaining = 8;
    let copied = "";
    const body = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (!remaining) return controller.close();
          chunk.fill(remaining--);
          controller.enqueue(chunk);
        },
      },
      { highWaterMark: 0 },
    );
    f.storage.openUpload = async () => ({
      body,
      async copyTo(key) {
        copied = key;
        return true;
      },
    });
    expect((await f.service.completeUpload(f.scope, f.id)).success).toBe(true);
    expect(body.locked).toBe(false);
    const hash = new Bun.CryptoHasher("sha256");
    for (let i = 8; i > 0; i--) hash.update(chunk.fill(i));
    expect(await f.repository.getReadable(f.scope, f.id)).toMatchObject({
      sha256: hash.digest("hex"),
      size: f.upload.size,
      objectKey: copied,
    });
  });
  test("a replaced temporary object cannot be published under the verified hash", async () => {
    const f = fixture();
    f.repository.addCandidate = async () => {
      f.objects.set(f.upload.temporaryKey, new TextEncoder().encode("other"));
    };
    expect(await f.service.completeUpload(f.scope, f.id)).toMatchObject({
      success: false,
      error: { code: "CONFLICT" },
    });
    expect(await f.repository.getReadable(f.scope, f.id)).toBeNull();
  });
  test("cleanup acknowledges each successful storage batch with one database write", async () => {
    const f = fixture();
    f.candidates.add("objects/another");
    f.candidates.add("objects/third");
    f.expiredUploads.set("old-upload", { id: "old-upload", temporaryKey: "temporary/old" });
    const candidates = spyOn(f.repository, "cleanupCandidates");
    const uploads = spyOn(f.repository, "expiredUploads");
    await f.service.cleanup();
    expect(candidates).toHaveBeenCalledTimes(1);
    expect(uploads).toHaveBeenCalledTimes(1);
    expect(f.forgottenCandidates).toEqual([["objects/orphan", "objects/another", "objects/third"]]);
    expect(f.forgottenUploads).toEqual([[f.id, "old-upload"]]);
    expect(f.removedBatches).toEqual([
      (["objects/orphan", "objects/another", "objects/third"] satisfies StorageObjectKey[]).flatMap(
        (key) => [key, previewObjectKey(key)],
      ),
      [f.upload.temporaryKey, "temporary/old"],
    ]);
    expect(f.candidates.size).toBe(0);
    expect(f.expiredUploads.size).toBe(0);
  });

  test("cleanup deletes an image preview with its object, also when the file row is gone", async () => {
    const f = fixture();
    f.objects.set("objects/orphan", new Uint8Array([1]));
    f.objects.set(previewObjectKey("objects/orphan"), new Uint8Array([2]));
    await f.service.cleanup();
    expect(f.objects.has("objects/orphan")).toBe(false);
    expect(f.objects.has(previewObjectKey("objects/orphan"))).toBe(false);
    expect(f.candidates.size).toBe(0);
  });

  test("cleanup caps each queue at 20 batches and resumes the remaining work on its next run", async () => {
    const f = fixture();
    f.candidates.clear();
    f.expiredUploads.clear();
    for (let index = 0; index < 2001; index++) {
      f.candidates.add(`objects/orphan-${index}`);
      f.expiredUploads.set(`upload-${index}`, {
        id: `upload-${index}`,
        temporaryKey: `temporary/${index}`,
      });
    }
    f.repository.cleanupCandidates = async () =>
      [...f.candidates].slice(0, 100).map((objectKey) => ({ objectKey }));
    f.repository.expiredUploads = async () => [...f.expiredUploads.values()].slice(0, 100);
    await f.service.cleanup();
    expect(f.forgottenCandidates).toHaveLength(20);
    expect(f.forgottenUploads).toHaveLength(20);
    expect([...f.candidates]).toEqual(["objects/orphan-2000"]);
    expect([...f.expiredUploads.keys()]).toEqual(["upload-2000"]);
    await f.service.cleanup();
    expect(f.candidates.size).toBe(0);
    expect(f.expiredUploads.size).toBe(0);
  });

  test("a failed storage deletion keeps failed keys but acknowledges completed deletions", async () => {
    const f = fixture();
    f.candidates.add("objects/failed");
    f.candidates.add("objects/unprocessed");
    f.storage.removeMany = async (keys) =>
      keys.includes("objects/orphan")
        ? ["objects/orphan", previewObjectKey("objects/orphan"), "objects/failed"]
        : keys;
    await rejects(f.service.cleanup(), { message: "Storage cleanup did not remove every orphan." });
    expect([...f.candidates]).toEqual(["objects/failed", "objects/unprocessed"]);
    expect(f.forgottenCandidates).toEqual([["objects/orphan"]]);
    expect(f.forgottenUploads).toEqual([[f.id]]);
  });
  test("a failed prune leaves both object queues able to make progress", async () => {
    const f = fixture();
    f.repository.pruneUnusedFiles = async () => {
      throw new Error("Prune failed");
    };
    await rejects(f.service.cleanup(), { message: "Prune failed" });
    expect(f.forgottenCandidates).toEqual([["objects/orphan"]]);
    expect(f.forgottenUploads).toEqual([[f.id]]);
  });
  test("partial temporary cleanup acknowledges upload IDs only for deleted keys", async () => {
    const f = fixture();
    f.candidates.clear();
    f.expiredUploads.set("failed-upload", {
      id: "failed-upload",
      temporaryKey: "temporary/failed",
    });
    f.storage.removeMany = async () => [f.upload.temporaryKey];
    await rejects(f.service.cleanup(), {
      message: "Storage cleanup did not remove every temporary object.",
    });
    expect(f.forgottenUploads).toEqual([[f.id]]);
    expect([...f.expiredUploads.keys()]).toEqual(["failed-upload"]);
  });
  test("generic completion verifies bytes and retries cannot replace final content", async () => {
    const f = fixture();
    const first = await f.service.completeUpload(f.scope, f.id);
    expect(first).toEqual({ success: true, data: { fileId: f.id } });
    f.objects.set(f.upload.temporaryKey, new TextEncoder().encode("other"));
    f.upload.expiresAt = new Date(0);
    f.storage.openUpload = async () => {
      throw new Error("Completed replay must not read temporary bytes");
    };
    expect(await f.service.completeUpload(f.scope, f.id)).toEqual(first);
    const { completed: final } = await f.repository.getUpload(
      { userId: "alice", organizationId: "org" },
      f.id,
    );
    expect(new TextDecoder().decode(f.objects.get(final!.objectKey))).toBe("hello");
    expect(final!.size).toBe(5);
    expect(final!.objectKey).not.toBe(f.upload.temporaryKey);
    expect(final!.objectKey).toBe(`objects/organizations/org/file/${f.id}/${final!.sha256}`);
  });

  test("file downloads pass the original filename to the storage adapter", async () => {
    const f = fixture();
    const signDownload = mock(async () => "https://s3.test/content");
    f.storage.signDownload = signDownload;
    f.upload.filename = "résumé (final).txt";
    expect((await f.service.completeUpload(f.scope, f.id)).success).toBe(true);
    const { completed } = await f.repository.getUpload(f.scope, f.id);
    expect(await f.service.content(f.scope, f.id)).toEqual({
      success: true,
      data: { url: "https://s3.test/content" },
    });
    expect(signDownload).toHaveBeenCalledWith(completed!.objectKey, {
      kind: "attachment",
      filename: "résumé (final).txt",
    });
  });

  test("parallel completions return consistent file responses", async () => {
    const f = fixture();
    const results = await Promise.all([
      f.service.completeUpload(f.scope, f.id),
      f.service.completeUpload(f.scope, f.id),
    ]);
    expect(results[0]).toEqual({ success: true, data: { fileId: f.id } });
    expect(results[1]).toEqual(results[0]);
  });

  test("size mismatches and expired uploads never finalize", async () => {
    const f = fixture();
    f.upload.size = 10;
    const mismatch = await f.service.completeUpload(f.scope, f.id);
    expect(!mismatch.success && mismatch.error.code).toBe("INVALID_INPUT");
    f.upload.expiresAt = new Date(0);
    const expired = await f.service.completeUpload(f.scope, f.id);
    expect(!expired.success && expired.error.code).toBe("CONFLICT");
    expect(
      (await f.repository.getUpload({ userId: "alice", organizationId: "org" }, f.id)).completed,
    ).toBeNull();
  });

  test("completion before the upload object exists asks the client to retry", async () => {
    const f = fixture();
    f.objects.delete(f.upload.temporaryKey);
    expect(await f.service.completeUpload(f.scope, f.id)).toMatchObject({
      success: false,
      error: { code: "CONFLICT", message: "Upload has not finished. Try again." },
    });
  });

  test("pictures store only normalized pixels", async () => {
    const f = fixture();
    const bytes = await sharp({
      create: { width: 20, height: 20, channels: 3, background: "blue" },
    })
      .png()
      .toBuffer();
    Object.assign(f.upload, {
      purpose: "avatar",
      ownerUserId: "alice",
      organizationId: null,
      contentType: "image/png",
      size: bytes.length,
    });
    f.objects.set(f.upload.temporaryKey, bytes);
    expect((await f.service.completeUpload(f.scope, f.id)).success).toBe(true);
    const { completed: final } = await f.repository.getUpload(
      { userId: "alice", organizationId: "org" },
      f.id,
    );
    expect(final!.contentType).toBe("image/webp");
    expect(final!.objectKey).toBe(`objects/users/alice/avatar/${f.id}/${final!.sha256}.webp`);
    expect((await sharp(f.objects.get(final!.objectKey)).metadata()).format).toBe("webp");
  });

  test.each(["orphan", "temporary"])(
    "cleanup retains failed %s deletion intent and retries it",
    async (kind) => {
      const f = fixture();
      const key = kind === "orphan" ? "objects/orphan" : f.upload.temporaryKey;
      f.objects.set("objects/orphan", new Uint8Array([1]));
      const remove = f.storage.removeMany.bind(f.storage);
      f.storage.removeMany = async (keys) => {
        if (keys.includes(key)) throw new Error("Storage unavailable");
        return remove(keys);
      };
      await rejects(f.service.cleanup(), { message: "Storage unavailable" });
      expect(f.objects.has(key)).toBe(true);
      expect(kind === "orphan" ? f.candidates.has(key) : f.expiredUploads.has(f.id)).toBe(true);
      f.storage.removeMany = remove;
      await f.service.cleanup();
      expect(f.objects.has("objects/orphan")).toBe(false);
      expect(f.objects.has(f.upload.temporaryKey)).toBe(false);
      expect(f.candidates.size).toBe(0);
      expect(f.expiredUploads.size).toBe(0);
    },
  );
});
