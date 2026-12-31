import { fileMediaKind, videoContentType } from "@substrate/contracts/files/media";
import type { MimeType } from "@substrate/contracts/files/mime";
import type { FinalObjectKey } from "@substrate/contracts/files/object-keys";

import { ServiceError } from "../../shared/service-result";
import { ObjectNotFoundError, type ByteRange, type ObjectStorage } from "../../storage/types";

export interface PlaybackRequest {
  range?: string;
  ifRange?: string;
  head?: boolean;
  signal?: AbortSignal;
}

export interface MediaContent {
  body: ReadableStream<Uint8Array> | null;
  status: 200 | 206 | 416;
  contentType: MimeType;
  length: number;
  contentRange?: string;
}

/** Ignore malformed and multi-range requests; no validators are issued for If-Range. */
export function byteRange(
  value: string | undefined,
  size: number,
): ByteRange | "unsatisfiable" | undefined {
  const match = value?.match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2])) return;
  const suffix = !match[1];
  const first = Number(match[1]);
  const last = Number(match[2]);
  if (!suffix && match[2] && first > last) return;
  const start = suffix ? Math.max(0, size - last) : first;
  if (start >= size || (suffix && last === 0)) return "unsatisfiable";
  return { start, end: suffix || !match[2] ? size - 1 : Math.min(last, size - 1) };
}

/** Call only with metadata resolved by the source record's access check. */
export async function mediaContent(
  storage: ObjectStorage,
  file: { objectKey: FinalObjectKey; contentType: MimeType; filename?: string; size: number },
  request: PlaybackRequest,
): Promise<MediaContent> {
  const contentType = videoContentType(file.contentType, file.filename) ?? file.contentType;
  if (!fileMediaKind(contentType))
    throw new ServiceError("INVALID_INPUT", "This file is not audio or video.");
  return streamContent(storage, { ...file, contentType }, request);
}

export async function streamContent(
  storage: ObjectStorage,
  file: { objectKey: FinalObjectKey; contentType: MimeType; size: number },
  request: PlaybackRequest,
): Promise<MediaContent> {
  // HEAD describes the complete representation and must not read its body.
  const range = byteRange(request.ifRange || request.head ? undefined : request.range, file.size);
  if (range === "unsatisfiable")
    return {
      body: null,
      status: 416,
      contentType: file.contentType,
      length: 0,
      contentRange: `bytes */${file.size}`,
    };
  try {
    return {
      body:
        request.head || file.size === 0
          ? null
          : await storage.stream(file.objectKey, range, request.signal),
      status: range ? 206 : 200,
      contentType: file.contentType,
      length: range ? range.end - range.start + 1 : file.size,
      contentRange: range ? `bytes ${range.start}-${range.end}/${file.size}` : undefined,
    };
  } catch (error) {
    if (error instanceof ObjectNotFoundError)
      throw new ServiceError("NOT_FOUND", "File not found or access denied.");
    throw error;
  }
}
