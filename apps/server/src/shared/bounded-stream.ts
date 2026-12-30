import { Effect, Result, Stream } from "effect";

type StreamFailure = { cause: unknown };

export async function runBoundedStream<A>(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit: () => Error,
  consume: (bytes: Stream.Stream<Uint8Array, StreamFailure>) => Effect.Effect<A, StreamFailure>,
): Promise<A> {
  let remaining = maxBytes;
  const bytes = Stream.fromReadableStream({
    evaluate: () => stream,
    onError: (cause) => ({ cause }),
    releaseLockOnEnd: true,
  }).pipe(
    Stream.mapEffect((chunk) => {
      remaining -= chunk.byteLength;
      return remaining < 0 ? Effect.fail({ cause: onLimit() }) : Effect.succeed(chunk);
    }),
  );
  try {
    const result = await Effect.runPromise(Effect.result(consume(bytes)));
    if (Result.isFailure(result)) throw result.failure.cause;
    return result.success;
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
