import { environment, type ServerEnvironment } from "../environment";
import { readBoundedStream } from "../shared/bounded-stream";
import { fileDisposition } from "../shared/content-disposition";
import {
  ObjectNotFoundError,
  signedDownloadSeconds,
  signedUploadSeconds,
  type ObjectStorage,
} from "./types";
import {
  S3Client,
  CopyObjectCommand,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectsCommand,
  ListObjectsV2Command,
  type GetObjectCommandOutput,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { Data, Effect, Option, Stream, identity } from "effect";

class PrefixRemovalError extends Data.TaggedError("PrefixRemovalError")<{ cause: unknown }> {}

export function createS3Storage(
  config: ServerEnvironment["storage"] = environment.storage,
): ObjectStorage {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region,
    forcePathStyle: true,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    requestHandler: { requestTimeout: 30_000, connectionTimeout: 5_000 },
  });
  const Bucket = config.bucket;
  async function getObject(Key: string, Range?: string, abortSignal?: AbortSignal) {
    try {
      return await client.send(new GetObjectCommand({ Bucket, Key, Range }), { abortSignal });
    } catch (error) {
      if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name))
        throw new ObjectNotFoundError("Object not found.", { cause: error });
      throw error;
    }
  }
  return {
    async openUpload(key) {
      const object = await getObject(key);
      const etag = object.ETag;
      if (!object.Body || !etag) {
        await object.Body?.transformToWebStream().cancel();
        throw new Error("Missing upload body or version.");
      }
      return {
        body: object.Body.transformToWebStream(),
        async copyTo(destination, contentType) {
          try {
            await client.send(
              new CopyObjectCommand({
                Bucket,
                Key: destination,
                CopySource: `${Bucket}/${key.split("/").map(encodeURIComponent).join("/")}`,
                CopySourceIfMatch: etag,
                MetadataDirective: "REPLACE",
                ContentType: contentType,
                CacheControl: "private, no-store",
              }),
            );
            return true;
          } catch (error) {
            if (error instanceof Error && error.name === "PreconditionFailed") return false;
            throw error;
          }
        },
      };
    },
    async signUpload(key, contentType, size) {
      const command = new PutObjectCommand({
        Bucket,
        Key: key,
        ContentType: contentType,
        ContentLength: size,
      });
      const url = await getSignedUrl(client, command, {
        expiresIn: signedUploadSeconds,
        signableHeaders: new Set(["content-type", "content-length"]),
      });
      return { url, headers: { "Content-Type": contentType } };
    },
    async read(key, maxBytes) {
      const object = await getObject(key);
      if (!object.Body) throw new Error("Object has no body.");
      if (object.ContentLength !== undefined && object.ContentLength > maxBytes) {
        await object.Body.transformToWebStream().cancel();
        throw new RangeError("Object exceeds size limit.");
      }
      return readBoundedStream(
        object.Body.transformToWebStream(),
        maxBytes,
        () => new RangeError("Object exceeds size limit."),
      );
    },
    async stream(key, range, signal) {
      const object = await getObject(
        key,
        range ? `bytes=${range.start}-${range.end}` : undefined,
        signal,
      );
      if (!object.Body) throw new Error("Object has no body.");
      const body = object.Body.transformToWebStream();
      if (range && !object.ContentRange?.startsWith(`bytes ${range.start}-${range.end}/`)) {
        await body.cancel();
        throw new Error("Storage did not honor the requested byte range.");
      }
      return body;
    },
    async readHead(key, maxBytes) {
      let object: GetObjectCommandOutput;
      try {
        object = await getObject(key, `bytes=0-${Math.max(0, maxBytes - 1)}`);
      } catch (error) {
        // An empty object has no first byte, so no range of it can be satisfied.
        if (error instanceof Error && error.name === "InvalidRange")
          return { bytes: new Uint8Array(), size: 0 };
        throw error;
      }
      if (!object.Body) throw new Error("Object has no body.");
      // A ranged response names the whole size after the slash: "bytes 0-99/1234".
      const total = object.ContentRange?.split("/")[1];
      const size = total === undefined ? (object.ContentLength ?? 0) : Number(total);
      const body = object.Body.transformToWebStream();
      if (maxBytes <= 0) {
        await body.cancel();
        return { bytes: new Uint8Array(), size };
      }
      // A server that ignores the range sends the whole object; stop at the limit.
      let remaining = maxBytes;
      const chunks = await Stream.fromReadableStream({
        evaluate: () => body,
        onError: identity,
      }).pipe(
        Stream.map((chunk) => {
          const part = chunk.subarray(0, remaining);
          remaining -= part.byteLength;
          return part;
        }),
        Stream.takeUntil(() => remaining === 0),
        Stream.runCollect,
        Effect.runPromise,
      );
      return { bytes: Buffer.concat(chunks, maxBytes - remaining), size };
    },
    async put(key, bytes, contentType) {
      await client.send(
        new PutObjectCommand({
          Bucket,
          Key: key,
          Body: bytes,
          ContentType: contentType,
          CacheControl: "private, no-store",
        }),
      );
    },
    async putImmutable(key, bytes, contentType) {
      try {
        await client.send(
          new PutObjectCommand({
            Bucket,
            Key: key,
            Body: bytes,
            ContentType: contentType,
            IfNoneMatch: "*",
          }),
        );
      } catch (error) {
        if (!(error instanceof Error && error.name === "PreconditionFailed")) throw error;
      }
    },
    signDownload(key, disposition) {
      const isAttachment = disposition.kind === "attachment";
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ResponseContentDisposition: isAttachment
            ? fileDisposition(disposition.filename)
            : "inline",
          ResponseContentType: isAttachment ? "application/octet-stream" : undefined,
          ResponseCacheControl: "private, no-store",
        }),
        { expiresIn: signedDownloadSeconds },
      );
    },
    removeMany,
    removePrefix(prefix) {
      const tokens = new Set<string>();
      async function listPage(ContinuationToken: string | undefined) {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken }),
        );
        const next = page.IsTruncated ? page.NextContinuationToken : undefined;
        if (page.IsTruncated && !next)
          throw new Error("Storage returned a truncated listing without a continuation token.");
        if (next && tokens.has(next)) throw new Error("Storage repeated a continuation token.");
        if (next) tokens.add(next);
        const keys = (page.Contents ?? []).map(({ Key }) => {
          if (!Key || !Key.startsWith(prefix))
            throw new Error("Storage returned an invalid key for the prefix.");
          return Key;
        });
        return [keys, Option.fromUndefinedOr(next)] as const;
      }
      async function removePage(keys: readonly string[]) {
        const removed = new Set(await removeMany(keys));
        if (keys.some((key) => !removed.has(key)))
          throw new Error("Storage did not remove every object under the prefix.");
      }
      return Stream.paginate<string | undefined, string, PrefixRemovalError>(undefined, (token) =>
        Effect.tryPromise({
          try: () => listPage(token),
          catch: (cause) => new PrefixRemovalError({ cause }),
        }),
      )
        .pipe(
          // Each listing page fits one batch delete (at most 1,000 keys).
          Stream.runForEachArray((keys) =>
            Effect.tryPromise({
              try: () => removePage(keys),
              catch: (cause) => new PrefixRemovalError({ cause }),
            }),
          ),
          Effect.runPromise,
        )
        .catch((error) => {
          throw error instanceof PrefixRemovalError ? error.cause : error;
        });
    },
  };
  async function removeMany(keys: readonly string[]) {
    if (!keys.length) return [];
    const result = await client.send(
      new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }),
    );
    const requested = new Set(keys);
    return (result.Deleted ?? []).flatMap(({ Key }) => (Key && requested.has(Key) ? [Key] : []));
  }
}
