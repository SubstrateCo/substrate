import type { Context } from "hono";

/**
 * Image previews are WebP files made once from an original that never changes, and each preview
 * URL names one attachment or library file, which never points to other bytes. The browser keeps
 * them privately for a day (D13): after access is revoked, a device can re-show previews it has
 * already shown until then, but cannot fetch new ones. Sign-out clears the cache.
 */
export const previewKeepSeconds = 24 * 60 * 60;

function privateHeaders(c: Context, keepSeconds?: number) {
  c.header(
    "Cache-Control",
    keepSeconds ? `private, max-age=${keepSeconds}, immutable` : "private, no-store",
  );
  c.header("Vary", "Cookie");
}

export function privateFileResponse(
  c: Context,
  bytes: Uint8Array,
  {
    disposition,
    type,
    keepSeconds,
  }: {
    disposition: string;
    type: "application/octet-stream" | "image/webp";
    keepSeconds?: number;
  },
) {
  privateHeaders(c, keepSeconds);
  c.header("Content-Disposition", disposition);
  c.header("Content-Type", type);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Accept-Ranges", "bytes");
  c.header("Content-Length", String(bytes.length));
  // No validators are emitted, so an If-Range request needs the full representation.
  const range = c.req.header("If-Range") ? undefined : c.req.header("Range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    const suffix = !match[1];
    const first = Number(match[1]);
    const last = Number(match[2]);
    const start = suffix ? Math.max(0, bytes.length - last) : first;
    const end = suffix || !match[2] ? bytes.length - 1 : Math.min(last, bytes.length - 1);
    // A reversed range is invalid rather than unsatisfiable; ignore it.
    if (suffix || !match[2] || first <= last) {
      if (start >= bytes.length || (suffix && last === 0)) {
        c.header("Content-Range", `bytes */${bytes.length}`);
        c.header("Content-Length", "0");
        return c.body(null, 416);
      }
      c.header("Content-Range", `bytes ${start}-${end}/${bytes.length}`);
      c.header("Content-Length", String(end - start + 1));
      return c.body(new Uint8Array(bytes.subarray(start, end + 1)), 206);
    }
  }
  return c.body(new Uint8Array(bytes));
}

export function privateRedirect(c: Context, url: string) {
  privateHeaders(c);
  return c.redirect(url, 302);
}
