import { scopeFixture } from "../../test-support";
import { memoryStorage } from "../mcp/test-support";
import { createAttachmentService } from "./attachments";
import { createSharpImageCodec } from "./images/image";
import { expect, test } from "bun:test";

function fixture(contentType = "application/octet-stream") {
  const storage = memoryStorage(
    new Map([["files/notes", new TextEncoder().encode(`# Notes\n${"€".repeat(400_000)}`)]]),
  );
  let bytesRead = 0;
  const readHead = storage.readHead.bind(storage);
  storage.readHead = async (key, maxBytes) => {
    const head = await readHead(key, maxBytes);
    bytesRead += head.bytes.length;
    return head;
  };
  const scope = scopeFixture();
  const content = async () => {
    return { objectKey: "files/notes", filename: "notes.md", contentType };
  };
  // SAFETY: These tests use only the two access-checked content lookups.
  scope.repositories = { files: { content, messageContent: content } } as never;
  const service = createAttachmentService({
    storage,
    images: createSharpImageCodec(),
    publish: async (committed) => committed.result,
  });
  return { scope, service, read: () => bytesRead };
}

test.each(["record", "message"])(
  "%s Markdown previews bound storage reads and preserve Unicode",
  async (kind) => {
    const f = fixture();
    const input = {
      organizationId: "org",
      attachmentId: "attachment",
      conversationId: "conversation",
      messageId: "message",
    };
    const result =
      kind === "record"
        ? await f.service.recordAttachmentTextPreview(f.scope, "record", input)
        : await f.service.messageAttachmentTextPreview(f.scope, input);
    expect(result).toMatchObject({
      success: true,
      data: { text: `# Notes\n${"€".repeat(99_992)}`, truncated: true },
    });
    expect(f.read()).toBe(300_003);
  },
);

test("Markdown preview rejects an explicit non-text file type before reading storage", async () => {
  const f = fixture("application/pdf");
  const result = await f.service.recordAttachmentTextPreview(f.scope, "record", {
    organizationId: "org",
    attachmentId: "attachment",
  });
  expect(result).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  expect(f.read()).toBe(0);
});
