import { MAX_FILE_BYTES } from "@substrate/contracts/files/input";
import { imagePreviewType } from "@substrate/contracts/files/media";
import { interfaceCatalog } from "@substrate/contracts/interfaces/catalog";
import { hostAllowed, interfaceRunLimits } from "@substrate/contracts/interfaces/runtime";

import { interfacesBridge } from "@/lib/desktop/bridges";

/** Fetch bytes first: a native img request would follow redirects outside network.hosts. */
export async function fetchInterfaceImage(
  url: string,
  hosts: readonly string[],
  signal: AbortSignal,
) {
  const source = interfaceCatalog.Image.props.shape.source.safeParse({ url });
  if (!source.success || !hostAllowed(hosts, new URL(url).hostname))
    throw new Error("This image URL is not allowed.");
  signal.throwIfAborted();
  const bridge = interfacesBridge();
  if (bridge) {
    const image = await bridge.image({ hosts: [...hosts], url });
    signal.throwIfAborted();
    return new Blob([Uint8Array.fromBase64(image.base64)], { type: image.contentType });
  }
  const response = await fetch(url, {
    mode: "cors",
    credentials: "omit",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.any([signal, AbortSignal.timeout(interfaceRunLimits.fetchTimeoutMs)]),
  });
  const type = imagePreviewType(
    response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase(),
  );
  if (!response.ok || !type || !response.body) {
    await response.body?.cancel();
    throw new Error("Image unavailable.");
  }
  if (Number(response.headers.get("content-length")) > MAX_FILE_BYTES) {
    await response.body.cancel();
    throw new Error("Image is larger than 5 MiB.");
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    for (let read = await reader.read(); !read.done; read = await reader.read()) {
      size += read.value.byteLength;
      if (size > MAX_FILE_BYTES) {
        await reader.cancel();
        throw new Error("Image is larger than 5 MiB.");
      }
      chunks.push(new Uint8Array(read.value));
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks, { type });
}
