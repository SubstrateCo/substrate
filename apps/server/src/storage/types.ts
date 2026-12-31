import type { MimeType } from "@substrate/contracts/files/mime";
import type {
  FinalObjectKey,
  PictureObjectKey,
  PreviewObjectKey,
  StorageObjectKey,
  TemporaryObjectKey,
} from "@substrate/contracts/files/object-keys";

export class ObjectNotFoundError extends Error {
  override name = "ObjectNotFoundError";
}

/** How long a signed upload URL accepts its PUT. */
export const signedUploadSeconds = 600;
/** How long a signed download URL works. */
export const signedDownloadSeconds = 60;

type DownloadDisposition = { kind: "inline" } | { kind: "attachment"; filename: string };
export interface ByteRange {
  start: number;
  end: number;
}

export interface ObjectStorage {
  /** Copy only the exact version opened for verification. */
  openUpload(key: TemporaryObjectKey): Promise<{
    body: ReadableStream<Uint8Array>;
    copyTo(destination: FinalObjectKey, contentType: MimeType): Promise<boolean>;
  }>;
  signUpload(
    key: TemporaryObjectKey,
    contentType: MimeType,
    size: number,
  ): Promise<{ url: string; headers: Record<string, string> }>;
  read(key: StorageObjectKey, maxBytes: number): Promise<Uint8Array>;
  stream(
    key: StorageObjectKey,
    range?: ByteRange,
    signal?: AbortSignal,
  ): Promise<ReadableStream<Uint8Array>>;
  /** At most the first `maxBytes` bytes of the object, and the size of the whole object. */
  readHead(key: StorageObjectKey, maxBytes: number): Promise<{ bytes: Uint8Array; size: number }>;
  put(key: PictureObjectKey, bytes: Uint8Array, contentType: MimeType): Promise<void>;
  putImmutable(
    key: FinalObjectKey | PreviewObjectKey,
    bytes: Uint8Array,
    contentType: MimeType,
  ): Promise<void>;
  signDownload(key: StorageObjectKey, disposition: DownloadDisposition): Promise<string>;
  removeMany(keys: string[]): Promise<string[]>;
  /** Deletes every object whose key starts with `prefix`. Fails if any object stays. */
  removePrefix(prefix: string): Promise<void>;
}
