import type { ByteRange } from "../../storage/types";
import { memoryStorage } from "../mcp/test-support";
import { mediaContent } from "./media-content";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

const file = {
  objectKey: "objects/private",
  contentType: "video/mp4",
  size: 10,
} satisfies Parameters<typeof mediaContent>[1];

function fixture() {
  const reads: (ByteRange | undefined)[] = [];
  const storage = memoryStorage(
    new Map([["objects/private", new TextEncoder().encode("0123456789")]]),
  );
  const stream = storage.stream.bind(storage);
  storage.stream = async (key, range, signal) => {
    reads.push(range);
    return stream(key, range, signal);
  };
  return { storage, reads };
}

test.each([
  ["bytes=3-5", "bytes 3-5/10", "345", { start: 3, end: 5 }],
  ["bytes=7-", "bytes 7-9/10", "789", { start: 7, end: 9 }],
  ["bytes=-2", "bytes 8-9/10", "89", { start: 8, end: 9 }],
  ["bytes=8-99", "bytes 8-9/10", "89", { start: 8, end: 9 }],
  ["bytes=-99", "bytes 0-9/10", "0123456789", { start: 0, end: 9 }],
] as const)(
  "playback reads only the requested %s and returns its exact bytes",
  async (range, contentRange, body, selected) => {
    const f = fixture();
    const result = await mediaContent(f.storage, file, { range });
    expect(result).toMatchObject({ status: 206, contentRange, length: body.length });
    expect(await new Response(result.body).text()).toBe(body);
    expect(f.reads).toEqual([selected]);
  },
);

test.each(["bytes=10-", "bytes=-0", "bytes=9999999999999999999999999-"])(
  "an unsatisfiable range %s reads no object bytes",
  async (range) => {
    const f = fixture();
    expect(await mediaContent(f.storage, file, { range })).toMatchObject({
      status: 416,
      contentRange: "bytes */10",
      length: 0,
      body: null,
    });
    expect(f.reads).toEqual([]);
  },
);

test.each(["bytes=bad", "bytes=7-2", "bytes=0-1,4-5", "items=0-1", "bytes=-"])(
  "malformed or unsupported range %s falls back to the complete representation",
  async (range) => {
    const f = fixture();
    const result = await mediaContent(f.storage, file, { range });
    expect(result.status).toBe(200);
    expect(result.contentRange).toBeUndefined();
    expect(await new Response(result.body).text()).toBe("0123456789");
  },
);

test("HEAD does not open storage, and an unvalidated If-Range sends the complete file", async () => {
  const f = fixture();
  expect(await mediaContent(f.storage, file, { range: "bytes=2-", head: true })).toMatchObject({
    status: 200,
    length: 10,
    body: null,
  });
  expect(f.reads).toEqual([]);
  const result = await mediaContent(f.storage, file, { range: "bytes=2-", ifRange: '"old"' });
  expect(result.status).toBe(200);
  expect(await new Response(result.body).text()).toBe("0123456789");
});

test("non-media content is never served inline by playback", async () => {
  const f = fixture();
  await rejects(mediaContent(f.storage, { ...file, contentType: "text/html" }, {}), {
    code: "INVALID_INPUT",
  });
  expect(f.reads).toEqual([]);
});
