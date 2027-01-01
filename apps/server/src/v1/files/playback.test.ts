import { AccessDeniedError } from "@substrate/database";

import { scopeFixture } from "../../test-support";
import { memoryStorage } from "../mcp/test-support";
import { createAttachmentService } from "./attachments";
import { createSharpImageCodec } from "./images/image";
import { createLibraryService } from "./library-service";
import type { PlaybackRequest } from "./media-content";
import { expect, test } from "bun:test";

const sources = ["library", "message", "record"] as const;

function fixture(
  source: (typeof sources)[number],
  contentType = "application/octet-stream",
  denied = false,
) {
  const storage = memoryStorage(
    new Map([["objects/private", new TextEncoder().encode("0123456789")]]),
  );
  let reads = 0;
  const stream = storage.stream.bind(storage);
  storage.stream = async (...args) => {
    reads++;
    return stream(...args);
  };
  const scope = scopeFixture();
  const content = async () => {
    if (denied) throw new AccessDeniedError();
    return {
      objectKey: "objects/private",
      contentType,
      size: 10,
      ...(source === "library" ? { name: "clip.mp4" } : { filename: "clip.mp4" }),
    };
  };
  // SAFETY: Playback calls only the selected source's metadata repository method.
  scope.repositories = {
    library: { content },
    files: { content, messageContent: content },
  } as never;
  const deps = { storage, images: createSharpImageCodec() };
  const library = createLibraryService(deps);
  const attachments = createAttachmentService(deps);
  return {
    play: (request: PlaybackRequest) => {
      if (source === "library") return library.playback(scope, "record", request);
      if (source === "message")
        return attachments.messageAttachmentPlayback(
          scope,
          {
            organizationId: "org",
            attachmentId: "attachment",
            messageId: "message",
            conversationId: "conversation",
          },
          request,
        );
      return attachments.recordAttachmentPlayback(
        scope,
        "record",
        { organizationId: "org", attachmentId: "attachment" },
        request,
      );
    },
    reads: () => reads,
  };
}

for (const source of sources) {
  test.each([
    [{}, 200, undefined, 10, "0123456789"],
    [{ range: "bytes=2-4" }, 206, "bytes 2-4/10", 3, "234"],
    [{ range: "bytes=-2" }, 206, "bytes 8-9/10", 2, "89"],
    [{ range: "bytes=10-" }, 416, "bytes */10", 0, ""],
    [{ range: "bytes=2-4", head: true }, 200, undefined, 10, ""],
    [{ range: "bytes=2-4", ifRange: '"old"' }, 200, undefined, 10, "0123456789"],
  ] as const)(
    `${source} generic video playback preserves content and range semantics: %j`,
    async (request, status, contentRange, length, body) => {
      const f = fixture(source);
      const result = await f.play(request);
      if (!result.success) throw new Error("Expected playback.");
      expect(result.data).toMatchObject({ status, contentType: "video/mp4", length });
      expect(result.data.contentRange).toBe(contentRange);
      expect(await new Response(result.data.body).text()).toBe(body);
      expect(f.reads()).toBe(status === 416 || "head" in request ? 0 : 1);
    },
  );

  test(`${source} playback does not override an explicit non-media MIME type`, async () => {
    const f = fixture(source, "text/html");
    expect(await f.play({ range: "bytes=2-4" })).toMatchObject({
      success: false,
      error: { code: "INVALID_INPUT" },
    });
    expect(f.reads()).toBe(0);
  });

  test.each(["audio/mpeg", "video/mp4", "video/webm"])(
    `${source} playback preserves explicit %s content despite the filename`,
    async (contentType) => {
      const f = fixture(source, contentType);
      const result = await f.play({ range: "bytes=2-4" });
      if (!result.success) throw new Error("Expected playback.");
      expect(result.data).toMatchObject({
        status: 206,
        contentType,
        contentRange: "bytes 2-4/10",
        length: 3,
      });
      expect(await new Response(result.data.body).text()).toBe("234");
    },
  );

  test.each(["bytes=2-4", "bytes=10-"])(
    `${source} playback denies access before interpreting %s or opening storage`,
    async (range) => {
      const f = fixture(source, "application/octet-stream", true);
      expect(await f.play({ range })).toMatchObject({
        success: false,
        error: { code: "NOT_FOUND" },
      });
      expect(f.reads()).toBe(0);
    },
  );
}
