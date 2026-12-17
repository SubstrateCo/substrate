import type { ServiceResult } from "@substrate/contracts/result";

import { fileDisposition } from "../../shared/content-disposition";
import { respond } from "../../shared/http";
import type { MediaContent, PlaybackRequest } from "./media-content";
import type { Context } from "hono";

/**
 * Attachment image previews are WebP files made once from an original that never changes.
 * Library file URLs can point to replacement bytes and must not use this cache lifetime.
 * The browser keeps attachment previews privately for a day (D13): after access is revoked, a device can re-show previews it has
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
  const range = c.req.header("If-Range") ? undefined : c.req.header("Range");
  const match = range?.match(/^bytes=(\d*)-(\d*)$/);
  if (match && (match[1] || match[2])) {
    const suffix = !match[1];
    const first = Number(match[1]);
    const last = Number(match[2]);
    const start = suffix ? Math.max(0, bytes.length - last) : first;
    const end = suffix || !match[2] ? bytes.length - 1 : Math.min(last, bytes.length - 1);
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

export function playbackRequest(c: Context): PlaybackRequest {
  return {
    range: c.req.header("Range"),
    ifRange: c.req.header("If-Range"),
    head: c.req.method === "HEAD",
    signal: c.req.raw.signal,
  };
}

export function mediaResponse(
  c: Context,
  result: ServiceResult<MediaContent & { filename?: string }>,
) {
  if (!result.success) return respond(c, result);
  const media = result.data;
  privateHeaders(c);
  c.header(
    "Content-Disposition",
    media.filename !== undefined ? fileDisposition(media.filename) : "inline",
  );
  c.header(
    "Content-Type",
    media.filename !== undefined ? "application/octet-stream" : media.contentType,
  );
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Accept-Ranges", "bytes");
  c.header("Content-Length", String(media.length));
  if (media.contentRange) c.header("Content-Range", media.contentRange);
  return media.body ? c.body(media.body, media.status) : c.body(null, media.status);
}
