import { createS3Storage } from "./s3";
import { ObjectNotFoundError } from "./types";
import { expect, test } from "bun:test";
import { rejects } from "node:assert/strict";

test("signed downloads preserve attachment filenames and serve pictures inline", async () => {
  const storage = createS3Storage({
    endpoint: "https://s3.test",
    region: "us-east-1",
    bucket: "test",
    accessKeyId: "test",
    secretAccessKey: "test",
  });
  const attachment = new URL(
    await storage.signDownload("file", { kind: "attachment", filename: "résumé (final).txt" }),
  );
  expect(attachment.searchParams.get("response-content-disposition")).toBe(
    "attachment; filename=\"download\"; filename*=UTF-8''r%C3%A9sum%C3%A9%20%28final%29.txt",
  );
  expect(attachment.searchParams.get("response-content-type")).toBe("application/octet-stream");
  expect(attachment.searchParams.get("response-cache-control")).toBe("private, no-store");

  const inline = new URL(await storage.signDownload("picture", { kind: "inline" }));
  expect(inline.searchParams.get("response-content-disposition")).toBe("inline");
  expect(inline.searchParams.has("response-content-type")).toBe(false);
  expect(inline.searchParams.get("response-cache-control")).toBe("private, no-store");
});

test("read enforces byte limits", async () => {
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      if (new URL(request.url).pathname.endsWith("/empty")) return new Response("");
      if (new URL(request.url).pathname.endsWith("/missing"))
        return new Response(
          "<Error><Code>NoSuchKey</Code><Message>The specified key does not exist.</Message></Error>",
          { status: 404, headers: { "content-type": "application/xml" } },
        );
      return new Response("object");
    },
  });
  try {
    const storage = createS3Storage({
      endpoint: server.url.href,
      region: "us-east-1",
      bucket: "test",
      accessKeyId: "test",
      secretAccessKey: "test",
    });
    expect(await storage.read("empty", 0)).toEqual(new Uint8Array());
    expect(await storage.read("key", 6)).toEqual(new TextEncoder().encode("object"));
    await rejects(storage.read("key", 5), {
      name: "RangeError",
      message: "Object exceeds size limit.",
    });
    await rejects(storage.read("missing", 5), ObjectNotFoundError);
  } finally {
    await server.stop(true);
  }
});

test("a seek streams only its requested storage bytes, not the complete object", async () => {
  const ranges: (string | null)[] = [];
  let sentBytes = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      ranges.push(request.headers.get("range"));
      const body = "345";
      sentBytes += body.length;
      return new Response(body, {
        status: 206,
        headers: { "content-range": "bytes 3-5/1000000", "content-length": "3" },
      });
    },
  });
  try {
    const storage = createS3Storage({
      endpoint: server.url.href,
      region: "us-east-1",
      bucket: "test",
      accessKeyId: "test",
      secretAccessKey: "test",
    });
    const body = await storage.stream("video", { start: 3, end: 5 });
    expect(await new Response(body).text()).toBe("345");
    expect(ranges).toEqual(["bytes=3-5"]);
    expect(sentBytes).toBe(3);
  } finally {
    await server.stop(true);
  }
});

test("readHead asks for a byte range and reports the whole object's size", async () => {
  const ranges: (string | null)[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      ranges.push(request.headers.get("range"));
      if (path.endsWith("/empty"))
        return new Response(
          "<Error><Code>InvalidRange</Code><Message>The requested range is not satisfiable</Message></Error>",
          { status: 416, headers: { "content-type": "application/xml" } },
        );
      // This server ignores ranges and sends the whole object.
      if (path.endsWith("/whole")) return new Response("whole object");
      return new Response("obj", {
        status: 206,
        headers: { "content-range": "bytes 0-2/6", "content-length": "3" },
      });
    },
  });
  try {
    const storage = createS3Storage({
      endpoint: server.url.href,
      region: "us-east-1",
      bucket: "test",
      accessKeyId: "test",
      secretAccessKey: "test",
    });
    expect(await storage.readHead("key", 3)).toEqual({
      bytes: new TextEncoder().encode("obj"),
      size: 6,
    });
    expect(await storage.readHead("whole", 5)).toEqual({
      bytes: new TextEncoder().encode("whole"),
      size: 12,
    });
    expect(await storage.readHead("empty", 3)).toEqual({ bytes: new Uint8Array(), size: 0 });
    expect(ranges).toEqual(["bytes=0-2", "bytes=0-4", "bytes=0-2"]);
  } finally {
    await server.stop(true);
  }
});

test("prefix removal deletes every listed page and fails when an object stays", async () => {
  const listed: (string | null)[] = [];
  const deleted: string[][] = [];
  let refuse = "";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      if (request.method === "GET") {
        listed.push(url.searchParams.get("prefix"));
        const second = url.searchParams.get("continuation-token") === "next";
        const keys = second ? ["org/c"] : ["org/a", "org/b"];
        return new Response(
          `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>${!second}</IsTruncated>${second ? "" : "<NextContinuationToken>next</NextContinuationToken>"}${keys.map((key) => `<Contents><Key>${key}</Key></Contents>`).join("")}</ListBucketResult>`,
          { headers: { "content-type": "application/xml" } },
        );
      }
      const keys = [...(await request.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]!);
      deleted.push(keys);
      return new Response(
        `<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">${keys
          .map((key) =>
            key === refuse
              ? `<Error><Key>${key}</Key><Code>AccessDenied</Code></Error>`
              : `<Deleted><Key>${key}</Key></Deleted>`,
          )
          .join("")}</DeleteResult>`,
        { headers: { "content-type": "application/xml" } },
      );
    },
  });
  try {
    const storage = createS3Storage({
      endpoint: server.url.href,
      region: "us-east-1",
      bucket: "test",
      accessKeyId: "test",
      secretAccessKey: "test",
    });
    await storage.removePrefix("org/");
    expect(listed).toEqual(["org/", "org/"]);
    expect(deleted).toEqual([["org/a", "org/b"], ["org/c"]]);
    refuse = "org/b";
    await rejects(storage.removePrefix("org/"), {
      message: "Storage did not remove every object under the prefix.",
    });
  } finally {
    await server.stop(true);
  }
});

test("batch cleanup returns only requested keys whose deletion succeeded", async () => {
  let requests = 0;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      requests++;
      return new Response(
        '<DeleteResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Deleted><Key>one</Key></Deleted><Deleted><Key>unrequested</Key></Deleted><Error><Key>two</Key><Code>AccessDenied</Code></Error></DeleteResult>',
        { headers: { "content-type": "application/xml" } },
      );
    },
  });
  try {
    const storage = createS3Storage({
      endpoint: server.url.href,
      region: "us-east-1",
      bucket: "test",
      accessKeyId: "test",
      secretAccessKey: "test",
    });
    expect(await storage.removeMany([])).toEqual([]);
    expect(requests).toBe(0);
    expect(await storage.removeMany(["one", "two"])).toEqual(["one"]);
    expect(requests).toBe(1);
  } finally {
    await server.stop(true);
  }
});
