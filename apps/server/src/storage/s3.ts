import { environment, type ServerEnvironment } from "../environment";
import { fileDisposition } from "../shared/content-disposition";
import { ObjectNotFoundError, type ObjectStorage } from "./types";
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
  return {
    async openUpload(key) {
      let object: GetObjectCommandOutput;
      try {
        object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      } catch (error) {
        if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name))
          throw new ObjectNotFoundError("Object not found.", { cause: error });
        throw error;
      }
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
        expiresIn: 600,
        signableHeaders: new Set(["content-type", "content-length"]),
      });
      return { url, headers: { "Content-Type": contentType } };
    },
    async read(key, maxBytes) {
      let object: GetObjectCommandOutput;
      try {
        object = await client.send(new GetObjectCommand({ Bucket, Key: key }));
      } catch (error) {
        if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name))
          throw new ObjectNotFoundError("Object not found.", { cause: error });
        throw error;
      }
      if (!object.Body) throw new Error("Object has no body.");
      if (object.ContentLength !== undefined && object.ContentLength > maxBytes) {
        await object.Body.transformToWebStream().cancel();
        throw new RangeError("Object exceeds size limit.");
      }
      const reader = object.Body.transformToWebStream().getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const result = await reader.read();
          if (result.done) break;
          length += result.value.length;
          if (length > maxBytes) throw new RangeError("Object exceeds size limit.");
          chunks.push(result.value);
        }
      } finally {
        await reader.cancel();
      }
      return joinChunks(chunks, length);
    },
    async stream(key, range, signal) {
      let object: GetObjectCommandOutput;
      try {
        object = await client.send(
          new GetObjectCommand({
            Bucket,
            Key: key,
            Range: range ? `bytes=${range.start}-${range.end}` : undefined,
          }),
          { abortSignal: signal },
        );
      } catch (error) {
        if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name))
          throw new ObjectNotFoundError("Object not found.", { cause: error });
        throw error;
      }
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
        object = await client.send(
          new GetObjectCommand({ Bucket, Key: key, Range: `bytes=0-${maxBytes - 1}` }),
        );
      } catch (error) {
        if (error instanceof Error && ["NoSuchKey", "NotFound"].includes(error.name))
          throw new ObjectNotFoundError("Object not found.", { cause: error });
        // An empty object has no first byte, so no range of it can be satisfied.
        if (error instanceof Error && error.name === "InvalidRange")
          return { bytes: new Uint8Array(), size: 0 };
        throw error;
      }
      if (!object.Body) throw new Error("Object has no body.");
      // A ranged response names the whole size after the slash: "bytes 0-99/1234".
      const total = object.ContentRange?.split("/")[1];
      const size = total === undefined ? (object.ContentLength ?? 0) : Number(total);
      const reader = object.Body.transformToWebStream().getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        // A server that ignores the range sends the whole object; stop at the limit.
        while (length < maxBytes) {
          const result = await reader.read();
          if (result.done) break;
          const chunk = result.value.subarray(0, maxBytes - length);
          length += chunk.length;
          chunks.push(chunk);
        }
      } finally {
        await reader.cancel();
      }
      return { bytes: joinChunks(chunks, length), size };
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
        if (!(error instanceof Error && "name" in error && error.name === "PreconditionFailed"))
          throw error;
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
        { expiresIn: 60 },
      );
    },
    removeMany,
    async removePrefix(prefix) {
      // A page holds at most 1,000 keys, the most one batch delete accepts.
      let ContinuationToken: string | undefined;
      do {
        const page = await client.send(
          new ListObjectsV2Command({ Bucket, Prefix: prefix, ContinuationToken }),
        );
        const keys = (page.Contents ?? []).flatMap(({ Key }) => (Key ? [Key] : []));
        const removed = new Set(await removeMany(keys));
        if (keys.some((key) => !removed.has(key)))
          throw new Error("Storage did not remove every object under the prefix.");
        ContinuationToken = page.IsTruncated ? page.NextContinuationToken : undefined;
      } while (ContinuationToken);
    },
  };
  async function removeMany(keys: string[]) {
    if (!keys.length) return [];
    const result = await client.send(
      new DeleteObjectsCommand({ Bucket, Delete: { Objects: keys.map((Key) => ({ Key })) } }),
    );
    const requested = new Set(keys);
    return (result.Deleted ?? []).flatMap(({ Key }) => (Key && requested.has(Key) ? [Key] : []));
  }
}

function joinChunks(chunks: Uint8Array[], length: number) {
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}
