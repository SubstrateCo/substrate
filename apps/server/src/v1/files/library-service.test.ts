import type { MimeType } from "@substrate/contracts/files/mime";

import type { WorkspaceScope } from "../../shared/scope/types";
import { scopeFixture } from "../../test-support";
import { memoryStorage } from "../mcp/test-support";
import { createSharpImageCodec } from "./images/image";
import { createLibraryService } from "./library-service";
import { expect, test } from "bun:test";

type Library = WorkspaceScope["repositories"]["library"];

function fixture(text: string, name = "notes.txt", contentType: MimeType = "text/plain") {
  const storage = memoryStorage(new Map([["objects/notes", new TextEncoder().encode(text)]]));
  let bytesRead = 0;
  const read = storage.read.bind(storage);
  const readHead = storage.readHead.bind(storage);
  storage.read = async (key, maxBytes) => {
    const bytes = await read(key, maxBytes);
    bytesRead += bytes.length;
    return bytes;
  };
  storage.readHead = async (key, maxBytes) => {
    const head = await readHead(key, maxBytes);
    bytesRead += head.bytes.length;
    return head;
  };
  const scope = scopeFixture();
  const file: Awaited<ReturnType<Library["content"]>> = {
    id: crypto.randomUUID(),
    ownerUserId: null,
    organizationId: "org",
    uploadedByActorEntityId: null,
    uploadedBy: "alice",
    purpose: "file",
    filename: name,
    objectKey: "objects/notes",
    contentType,
    name,
    size: text.length,
    sha256: "a".repeat(64),
    publishedAt: null,
    createdAt: new Date(),
  };
  // SAFETY: The preview calls only `content` of the library repository.
  scope.repositories = { library: { content: async () => file } } as never;
  const service = createLibraryService({
    storage,
    images: createSharpImageCodec(),
  });
  return {
    preview: () => service.preview(scope, crypto.randomUUID()),
    read: () => bytesRead,
  };
}

test("a Markdown file uploaded with a generic type still has a text preview", async () => {
  const file = fixture("# Notes\n\nHello", "README.md", "application/octet-stream");
  expect(await file.preview()).toMatchObject({
    success: true,
    data: { text: "# Notes\n\nHello", truncated: false },
  });
});

test("a text preview reads only the start of a long file and never splits a character", async () => {
  const preview = fixture(`a${"€".repeat(400_000)}`);
  const result = await preview.preview();
  expect(result.success && result.data).toEqual({
    text: `a${"€".repeat(99_999)}`,
    truncated: true,
    image: false,
  });
  expect(preview.read()).toBe(300_003);
});

test("a text preview shows a short file whole and a 100,000 character file without truncation", async () => {
  const short = fixture("Hello, wörld");
  expect(await short.preview()).toMatchObject({
    data: { text: "Hello, wörld", truncated: false },
  });
  const exact = fixture("x".repeat(100_000));
  expect(await exact.preview()).toMatchObject({
    data: { text: "x".repeat(100_000), truncated: false },
  });
  const longer = fixture("x".repeat(100_001));
  expect(await longer.preview()).toMatchObject({
    data: { text: "x".repeat(100_000), truncated: true },
  });
});
