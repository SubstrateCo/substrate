import type { ServiceResult } from "@substrate/contracts/result";

import { fileDisposition } from "../../shared/content-disposition";
import { respond } from "../../shared/http";
import { byteRange, type MediaContent, type PlaybackRequest } from "./media-content";
import type { Context } from "hono";

/**
 * Attachment image previews are WebP files made once from an original that never changes.
 * Library file URLs can point to replacement bytes and must not use this cache lifetime.
 * The browser keeps attachment previews privately for a day (D13): after access is revoked, a device can re-show previews it has
 * already shown until then, but cannot fetch new ones. Sign-out clears the cache.
 */
export const previewKeepSeconds = 24 * 60 * 60;

function privateHeaders(c: Context, keepSeconds?: number, immutable = false) {
  c.header(
    "Cache-Control",
    keepSeconds
      ? `private, max-age=${keepSeconds}${immutable ? ", immutable" : ""}`
      : "private, no-store",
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
    immutable,
  }: {
    disposition: string;
    type: "application/octet-stream" | "image/webp";
    keepSeconds?: number;
    immutable?: boolean;
  },
) {
  privateHeaders(c, keepSeconds, immutable);
  c.header("Content-Disposition", disposition);
  c.header("Content-Type", type);
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Accept-Ranges", "bytes");
  c.header("Content-Length", String(bytes.length));
  const range = byteRange(
    c.req.header("If-Range") ? undefined : c.req.header("Range"),
    bytes.length,
  );
  if (range === "unsatisfiable") {
    c.header("Content-Range", `bytes */${bytes.length}`);
    c.header("Content-Length", "0");
    return c.body(null, 416);
  }
  if (range) {
    c.header("Content-Range", `bytes ${range.start}-${range.end}/${bytes.length}`);
    c.header("Content-Length", String(range.end - range.start + 1));
    return c.body(new Uint8Array(bytes.subarray(range.start, range.end + 1)), 206);
  }
  return c.body(new Uint8Array(bytes));
}

export function privateRedirectResponse(c: Context, result: ServiceResult<{ url: string }>) {
  if (!result.success) return respond(c, result);
  privateHeaders(c);
  return c.redirect(result.data.url, 302);
}

export function privateImageResponse(
  c: Context,
  result: ServiceResult<{ bytes: Uint8Array }>,
  cache: { keepSeconds?: number; immutable?: boolean } = {},
) {
  if (!result.success) return respond(c, result);
  return privateFileResponse(c, result.data.bytes, {
    disposition: "inline",
    type: "image/webp",
    ...cache,
  });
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
