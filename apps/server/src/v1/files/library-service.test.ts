import type { WorkspaceScope } from "../../shared/scope/types";
import { scopeFixture } from "../../test-support";
import { memoryStorage } from "../mcp/test-support";
import { createSharpImageCodec } from "./images/image";
import { createLibraryService } from "./library-service";
import { expect, test } from "bun:test";

type Library = WorkspaceScope["repositories"]["library"];

function fixture(text: string, name = "notes.txt", contentType = "text/plain") {
  const storage = memoryStorage(new Map([["files/notes", new TextEncoder().encode(text)]]));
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
  // SAFETY: Only the metadata used for preview and playback is needed.
  const file = { objectKey: "files/notes", contentType, name, size: text.length } as Awaited<
    ReturnType<Library["content"]>
  >;
  // SAFETY: The preview calls only `content` of the library repository.
  scope.repositories = { library: { content: async () => file } } as never;
  const service = createLibraryService({
    publish: async (committed) => committed.result,
    storage,
    images: createSharpImageCodec(),
  });
  return {
    preview: () => service.preview(scope, crypto.randomUUID()),
    playback: () => service.playback(scope, crypto.randomUUID(), { range: "bytes=2-4" }),
    read: () => bytesRead,
  };
}

test("a generic MP4 upload streams a seekable video range from Files", async () => {
  const file = fixture("0123456789", "clip.mp4", "application/octet-stream");
  const result = await file.playback();
  if (!result.success) throw new Error("Expected video playback.");
  expect(result.data.contentType).toBe("video/mp4");
  expect(result.data.status).toBe(206);
  expect(await new Response(result.data.body).text()).toBe("234");
});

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
