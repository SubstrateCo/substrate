import { isPublicAddress, publicRequestBytes } from "../transport/public-web-fetch.ts";
import type { Icon } from "@modelcontextprotocol/sdk/types.js";
import { Effect } from "effect";
import { isIP } from "node:net";

/** The image types MCP clients must or should render (MCP Icon). */
const imageTypes = new Map([
  ["image/png", "image/png"],
  ["image/jpeg", "image/jpeg"],
  ["image/jpg", "image/jpeg"],
  ["image/webp", "image/webp"],
  ["image/svg+xml", "image/svg+xml"],
  ["image/vnd.microsoft.icon", "image/x-icon"],
  ["image/x-icon", "image/x-icon"],
]);
const maxIconBytes = 100_000;
const fetchTimeoutMs = 5_000;
const targetPixels = 64;

function distance(icon: Icon) {
  const sizes = icon.sizes ?? [];
  if (icon.mimeType === "image/svg+xml" || !sizes.length || sizes.includes("any")) return 0;
  return Math.min(
    ...sizes.map((size) => {
      const width = Number(/^(\d+)x\d+$/.exec(size)?.[1] ?? 0);
      // Smaller than the badge looks blurry, so it costs more than a larger one.
      return width < targetPixels ? (targetPixels - width) * 2 : width - targetPixels;
    }),
  );
}

/** The icon that fits a small badge on a light background best. */
export function pickIcon(icons: readonly Icon[]): Icon | undefined {
  return icons.filter((icon) => icon.theme !== "dark").sort((a, b) => distance(a) - distance(b))[0];
}

/** Downloads an icon. Tests pass a fake. */
export type IconFetch = (
  url: string,
  init: { signal: AbortSignal; redirect: NonNullable<RequestInit["redirect"]> },
) => Promise<Response>;

const dataUri = (mimeType: string, bytes: Buffer) =>
  `data:${mimeType};base64,${bytes.toString("base64")}`;

const fetchIcon: IconFetch = async (url, { signal }) => {
  const response = await publicRequestBytes(
    { url, method: "GET", headers: {} },
    maxIconBytes,
    fetchTimeoutMs,
    signal,
  );
  return new Response(new Uint8Array(response.body), {
    status: response.status,
    headers: response.headers,
  });
};

/**
 * The icon as a small data URI, so the renderer never loads images from a server. Only HTTPS
 * URLs and data URIs of the MCP image types are used. SVG is safe here: the renderer shows it in
 * an img element, which runs no scripts.
 *
 * Icons may live on the provider's website or CDN. Connection-time DNS checks block private
 * networks; requests send no credentials and never follow redirects.
 */
export async function iconDataUri(icon: Icon, send: IconFetch = fetchIcon, caller?: AbortSignal) {
  const inline = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(icon.src);
  if (inline) {
    const mimeType = imageTypes.get(inline[1]!.toLowerCase());
    if (!mimeType || inline[2]!.length > 4 * Math.ceil(maxIconBytes / 3)) return undefined;
    const bytes = Buffer.from(inline[2]!, "base64");
    return bytes.length <= maxIconBytes ? dataUri(mimeType, bytes) : undefined;
  }
  if (!URL.canParse(icon.src)) return undefined;
  const url = new URL(icon.src);
  const hostname = url.hostname.replace(/^\[|\]$/g, "");
  const credentials = url.username || url.password;
  if (url.protocol !== "https:" || credentials || (isIP(hostname) && !isPublicAddress(hostname)))
    return undefined;
  return Effect.runPromise(
    Effect.promise((signal) => download(icon.src, send, signal)).pipe(
      Effect.timeoutOrElse({ duration: fetchTimeoutMs, orElse: () => Effect.void }),
    ),
    { signal: caller },
  );
}

async function download(src: string, send: IconFetch, signal: AbortSignal) {
  const response = await send(src, {
    signal,
    redirect: "error",
  }).catch(() => undefined);
  if (!response?.body) return undefined;
  const declared = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const mimeType = declared && imageTypes.get(declared);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (!response.ok || !mimeType || length > maxIconBytes) {
    await response.body.cancel().catch(() => {});
    return undefined;
  }
  // Content-Length can be absent or describe compressed bytes. Early return cancels the stream.
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > maxIconBytes) return undefined;
      if (chunk.byteLength) chunks.push(chunk);
    }
  } catch {
    return undefined;
  }
  return size ? dataUri(mimeType, Buffer.concat(chunks, size)) : undefined;
}
