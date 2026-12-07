import type { Icon } from "@modelcontextprotocol/sdk/types.js";

/** The image types MCP clients must or should render (MCP Icon). */
const imageTypes = new Map([
  ["image/png", "image/png"],
  ["image/jpeg", "image/jpeg"],
  ["image/jpg", "image/jpeg"],
  ["image/webp", "image/webp"],
  ["image/svg+xml", "image/svg+xml"],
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
  init: { signal: AbortSignal; redirect: RequestRedirect },
) => Promise<Response>;

const dataUri = (mimeType: string, bytes: Uint8Array) =>
  `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;

/**
 * The icon as a small data URI, so the renderer never loads images from a server. Only HTTPS
 * URLs and data URIs of the MCP image types are used. SVG is safe here: the renderer shows it in
 * an img element, which runs no scripts.
 *
 * With an origin, only an icon on that origin is downloaded: a server must not make this desktop
 * reach hosts the owner never chose, such as ones on the owner's network. A redirect is never
 * followed, so the checked URL is the one fetched.
 */
export async function iconDataUri(icon: Icon, send: IconFetch = fetch, origin?: string) {
  const inline = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(icon.src);
  if (inline) {
    const mimeType = imageTypes.get(inline[1]!.toLowerCase());
    const bytes = Buffer.from(inline[2]!, "base64");
    return mimeType && bytes.length <= maxIconBytes ? dataUri(mimeType, bytes) : undefined;
  }
  if (!URL.canParse(icon.src)) return undefined;
  const url = new URL(icon.src);
  if (url.protocol !== "https:" || (origin !== undefined && url.origin !== origin))
    return undefined;
  const response = await send(icon.src, {
    signal: AbortSignal.timeout(fetchTimeoutMs),
    redirect: "error",
  }).catch(() => undefined);
  if (!response?.ok) return undefined;
  const declared = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  const mimeType = declared && imageTypes.get(declared);
  const length = Number(response.headers.get("content-length") ?? 0);
  if (!mimeType || length > maxIconBytes) return undefined;
  const bytes = new Uint8Array(await response.arrayBuffer().catch(() => new ArrayBuffer(0)));
  return bytes.length && bytes.length <= maxIconBytes ? dataUri(mimeType, bytes) : undefined;
}
