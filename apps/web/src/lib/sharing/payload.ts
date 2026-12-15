import { MAX_ATTACHMENTS } from "@substrate/contracts/files/attachments";
import { createUploadInput } from "@substrate/contracts/files/input";
import { messagingLimits } from "@substrate/contracts/messaging/input";

const maxEncodedBytes = 200_000;

export function incomingShareBody(fields: URLSearchParams, hasFiles = false) {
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
  if ((!body && !hasFiles) || body.length > messagingLimits.body)
    throw new Error("Share text must contain between 1 and 20,000 characters.");
  return body;
}

// Bound the whole share before decoding multipart data in the worker.
const maxFileBytes = 20 * 1024 * 1024;

export function validateShareFiles(files: File[]) {
  if (
    files.length > MAX_ATTACHMENTS ||
    files.reduce((sum, file) => sum + file.size, 0) > maxFileBytes
  )
    throw new Error("Share up to 10 files totalling 20 MiB.");
  for (const file of files)
    createUploadInput.parse({
      purpose: "file",
      filename: file.name,
      contentType: file.type.split(";")[0]?.trim() || "application/octet-stream",
      size: file.size,
    });
}

export async function readShareRequest(request: Request) {
  const type = request.headers.get("content-type") ?? "";
  const format = type.split(";")[0]?.trim().toLowerCase();
  const multipart = format === "multipart/form-data";
  if (request.method !== "POST" || (!multipart && format !== "application/x-www-form-urlencoded"))
    throw new Error("Unsupported share format.");
  const reader = request.body?.getReader();
  if (!reader) throw new Error("No shared content was received.");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxEncodedBytes + (multipart ? maxFileBytes : 0)) {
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
  const form = await new Response(encoded, { headers: { "Content-Type": type } }).formData();
  const files: File[] = [];
  const fields = new URLSearchParams();
  for (const [name, value] of form) {
    if (!(value instanceof File)) fields.append(name, value);
    else if (name === "files") files.push(value);
    else throw new Error("Unexpected shared file.");
  }
  validateShareFiles(files);
  return { body: incomingShareBody(fields, files.length > 0), files };
}
