import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";

import { afterAll, afterEach, expect, mock, spyOn, test } from "bun:test";

let bridge:
  | {
      image: (input: { hosts: string[]; url: string }) => Promise<{
        base64: string;
        contentType: "image/png";
      }>;
    }
  | undefined;
const bridges = { ...(await import("@/lib/desktop/bridges")) };
await mock.module("@/lib/desktop/bridges", () => ({ ...bridges, interfacesBridge: () => bridge }));
const { fetchInterfaceImage } = await import("./image");

const url = "https://images.example.com/diagram.png";
const hosts = ["images.example.com"];
const bytes = new Uint8Array([0, 255, 128, 1]);
const request = spyOn(globalThis, "fetch");
const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => null,
    (error: Error) => error.message,
  );
afterAll(() => request.mockRestore());
afterEach(() => {
  bridge = undefined;
  request.mockReset();
});

test("external image bytes use credentialless CORS and reject redirects", async () => {
  request.mockResolvedValue(new Response(bytes, { headers: { "content-type": "image/png" } }));
  const signal = new AbortController().signal;
  const blob = await fetchInterfaceImage(url, hosts, signal);
  expect(request).toHaveBeenCalledWith(url, {
    mode: "cors",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: expect.any(AbortSignal),
  });
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes);
  expect(blob.type).toBe("image/png");
});

test.each([
  "https://other.example.com/image.png",
  "https://127.0.0.1/image.png",
  "https://user:secret@images.example.com/image.png",
  "http://images.example.com/image.png",
  "file:///image.png",
  "not a URL",
  "data:image/png;base64,AAAA",
])("a rejected image URL makes no browser or native request: %s", async (source) => {
  const native = mock(async () => ({ base64: "", contentType: "image/png" as const }));
  bridge = { image: native };
  expect(await failure(fetchInterfaceImage(source, hosts, new AbortController().signal))).toContain(
    "not allowed",
  );
  expect(request).not.toHaveBeenCalled();
  expect(native).not.toHaveBeenCalled();
});

test.each([
  { status: 403, type: "image/png" },
  { status: 302, type: "image/png" },
  { status: 200, type: "text/html" },
  { status: 200, type: "image/svg+xml" },
])("an unusable image response is not exposed as image bytes: %j", async ({ status, type }) => {
  request.mockResolvedValue(new Response(bytes, { status, headers: { "content-type": type } }));
  expect(await failure(fetchInterfaceImage(url, hosts, new AbortController().signal))).toBe(
    "Image unavailable.",
  );
});

test("an oversized image stream is cancelled even without a content-length header", async () => {
  const cancel = mock(() => {});
  request.mockResolvedValue(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array(MAX_FILE_BYTES));
          controller.enqueue(new Uint8Array(1));
        },
        cancel,
      }),
      { headers: { "content-type": "image/png" } },
    ),
  );
  expect(await failure(fetchInterfaceImage(url, hosts, new AbortController().signal))).toContain(
    "larger than 5 MiB",
  );
  expect(cancel).toHaveBeenCalledTimes(1);
});

test("desktop image bytes use the guarded bridge without a renderer network request", async () => {
  const native = mock(async () => ({
    base64: Buffer.from(bytes).toString("base64"),
    contentType: "image/png" as const,
  }));
  bridge = { image: native };
  const image = await fetchInterfaceImage(url, hosts, new AbortController().signal);
  expect(native).toHaveBeenCalledWith({ hosts, url });
  expect(request).not.toHaveBeenCalled();
  expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes);
});

test("a cancelled native image load cannot return bytes to the old view", async () => {
  const abort = new AbortController();
  bridge = {
    image: async () => {
      abort.abort();
      return { base64: Buffer.from(bytes).toString("base64"), contentType: "image/png" };
    },
  };
  expect(await failure(fetchInterfaceImage(url, hosts, abort.signal))).toContain("abort");
  expect(request).not.toHaveBeenCalled();
});
