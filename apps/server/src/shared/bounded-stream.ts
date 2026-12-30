import { Effect, Stream } from "effect";

export async function runBoundedStream<A>(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit: () => Error,
  consume: (bytes: Stream.Stream<Uint8Array, unknown>) => Effect.Effect<A, unknown>,
): Promise<A> {
  const bytes = Stream.fromReadableStream({
    evaluate: () => stream,
    onError: (error) => error,
    releaseLockOnEnd: true,
  });
  try {
    return await Effect.runPromise(
      consume(Stream.limitBytes(bytes, maxBytes, () => Stream.fail(onLimit()))),
    );
  } catch (error) {
    // Cancel after Effect releases the lock so cleanup cannot mask the original failure.
    await stream.cancel().catch(() => {});
    throw error;
  }
}

/** Reads a byte stream up to `maxBytes`, cancelling on failure. */
export function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit: () => Error = () => new RangeError(`Stream exceeds ${maxBytes} bytes.`),
): Promise<Uint8Array> {
  return runBoundedStream(stream, maxBytes, onLimit, Stream.mkUint8Array);
}

/** Reads a UTF-8 text stream up to `maxBytes`. */
export async function readBoundedText(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit?: () => Error,
): Promise<string> {
  return new TextDecoder().decode(await readBoundedStream(stream, maxBytes, onLimit));
}
