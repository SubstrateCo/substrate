import { mcpFixture } from "../../../../../packages/database/src/testing/agent-work/mcp";
import type { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { ObjectNotFoundError, type ObjectStorage } from "../../storage/types";
import { storageFileReader } from "../files/agent-file-reader";
import { createSharpImageCodec } from "../files/images/image";

type Fixture = ReturnType<typeof setupDatabase>;

export function memoryStorage(objects = new Map<string, Uint8Array>()): ObjectStorage & {
  objects: Map<string, Uint8Array>;
  writes: string[];
} {
  const unsupported = () => Promise.reject(new Error("Not supported in tests."));
  const writes: string[] = [];
  return {
    objects,
    writes,
    async openUpload(key) {
      const bytes = objects.get(key);
      if (!bytes) throw new ObjectNotFoundError("Object not found.");
      return {
        body: new Response(new Uint8Array(bytes)).body!,
        async copyTo(destination) {
          if (objects.get(key) !== bytes) return false;
          writes.push(destination);
          objects.set(destination, bytes.slice());
          return true;
        },
      };
    },
    async stream(key, range) {
      const bytes = objects.get(key);
      if (!bytes) throw new ObjectNotFoundError("Object not found.");
      return new Response(
        new Uint8Array(range ? bytes.subarray(range.start, range.end + 1) : bytes),
      ).body!;
    },
    async read(key) {
      const bytes = objects.get(key);
      if (!bytes) throw new ObjectNotFoundError("Object not found.");
      return bytes;
    },
    async readHead(key, maxBytes) {
      const bytes = objects.get(key);
      if (!bytes) throw new ObjectNotFoundError("Object not found.");
      return { bytes: bytes.slice(0, maxBytes), size: bytes.length };
    },
    async put(key, bytes) {
      writes.push(key);
      objects.set(key, bytes.slice());
    },
    async putImmutable(key, bytes) {
      writes.push(key);
      if (!objects.has(key)) objects.set(key, bytes.slice());
    },
    signUpload: unsupported,
    signDownload: unsupported,
    removeMany: unsupported,
    removePrefix: unsupported,
  };
}

export async function agentWorkFixture(f: Fixture) {
  const storage = memoryStorage();
  return {
    ...(await mcpFixture(f, storageFileReader(storage, createSharpImageCodec()))),
    storage,
  };
}
