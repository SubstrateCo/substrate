export class ObjectNotFoundError extends Error {
  override name = "ObjectNotFoundError";
}

/** How long a signed upload URL accepts its PUT. */
export const signedUploadSeconds = 600;
/** How long a signed download URL works. */
export const signedDownloadSeconds = 60;

type DownloadDisposition = { kind: "inline" } | { kind: "attachment"; filename: string };

export interface ObjectStorage {
  signUpload(
    key: string,
    contentType: string,
    size: number,
  ): Promise<{ url: string; headers: Record<string, string> }>;
  read(key: string, maxBytes: number): Promise<Uint8Array>;
  /** At most the first `maxBytes` bytes of the object, and the size of the whole object. */
  readHead(key: string, maxBytes: number): Promise<{ bytes: Uint8Array; size: number }>;
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  putImmutable(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  signDownload(key: string, disposition: DownloadDisposition): Promise<string>;
  removeMany(keys: string[]): Promise<string[]>;
  /** Deletes every object whose key starts with `prefix`. Fails if any object stays. */
  removePrefix(prefix: string): Promise<void>;
}
