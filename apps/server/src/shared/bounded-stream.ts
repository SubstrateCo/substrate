/** Reads a byte stream up to `maxBytes`, cancelling on failure. */
export async function readBoundedStream(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit: () => Error = () => new RangeError(`Stream exceeds ${maxBytes} bytes.`),
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > maxBytes) throw onLimit();
      chunks.push(value);
    }
  } catch (error) {
    // Cleanup must not replace the read or limit error.
    await reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
  return joinChunks(chunks, length);
}

/** Reads a UTF-8 text stream up to `maxBytes`. */
export async function readBoundedText(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number,
  onLimit?: () => Error,
): Promise<string> {
  return new TextDecoder().decode(await readBoundedStream(stream, maxBytes, onLimit));
}

export function joinChunks(chunks: Uint8Array[], length: number) {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
