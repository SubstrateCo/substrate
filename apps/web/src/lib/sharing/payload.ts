import { messagingLimits } from "@substrate/contracts/messaging/input";

const maxEncodedBytes = 200_000;

export function incomingShareBody(fields: URLSearchParams) {
  const url = fields.get("url")?.trim();
  if (url) {
    const parsed = URL.parse(url);
    if (!parsed || !["https:", "http:"].includes(parsed.protocol))
      throw new Error("Only web links can be shared.");
  }
  const parts = [fields.get("title"), fields.get("text"), url].flatMap((part) => {
    const text = part?.trim();
    return text ? [text] : [];
  });
  const body = [...new Set(parts)].join("\n\n");
  if (!body || body.length > messagingLimits.body)
    throw new Error("Share text must contain between 1 and 20,000 characters.");
  return body;
}

/** Reject oversized input before decoding it. This first version does not accept files. */
export async function readShareRequest(request: Request) {
  if (
    request.method !== "POST" ||
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/x-www-form-urlencoded"
  )
    throw new Error("Share a link or text instead of a file.");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("No shared content was received.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxEncodedBytes) {
        await reader.cancel();
        throw new Error("The shared content is too large.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const encoded = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    encoded.set(chunk, offset);
    offset += chunk.length;
  }
  return incomingShareBody(new URLSearchParams(new TextDecoder().decode(encoded)));
}
