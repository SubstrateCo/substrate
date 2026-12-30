import { readBoundedStream } from "./bounded-stream";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("a failed read preserves the source error and releases the reader", async () => {
  const failure = new Error("Upload interrupted");
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.error(failure);
    },
  });

  await rejects(readBoundedStream(stream, 2), (error) => error === failure);
  expect(stream.locked).toBe(false);
});

test("a failed cancellation preserves the caller's limit error and releases the reader", async () => {
  const limit = new RangeError("Attachment too large");
  let cancellations = 0;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Uint8Array.of(1, 2));
    },
    cancel() {
      cancellations++;
      return Promise.reject(new Error("Cleanup failed"));
    },
  });

  await rejects(
    readBoundedStream(stream, 1, () => limit),
    (error) => error === limit,
  );
  expect(cancellations).toBe(1);
  expect(stream.locked).toBe(false);
});

test("a stream exactly at the limit returns all chunks and releases the reader", async () => {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(Uint8Array.of(1));
      controller.enqueue(Uint8Array.of(2));
      controller.close();
    },
  });

  expect(await readBoundedStream(stream, 2)).toEqual(Uint8Array.of(1, 2));
  expect(stream.locked).toBe(false);
});
