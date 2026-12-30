import { openWorkspaceCache } from "@substrate/client-storage/workspace-cache";

import { createWorkspaceCacheTransport } from "./workspace-cache.ts";
import { afterEach, expect, jest, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const backend = "https://api.test";
const url = `${backend}/api/v1/messaging/messages?organizationId=org&conversationId=one`;
const body = '{"messages":[{"id":"one"}]}';
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const etag = `"${hash(body)}"`;
const resources: { directory: string; cache: ReturnType<typeof createWorkspaceCacheTransport> }[] =
  [];

async function fixture(cookie = () => "session=one") {
  const directory = await mkdtemp(join(tmpdir(), "substrate-workspace-cache-"));
  const cache = createWorkspaceCacheTransport({ directory, backend, cookie });
  resources.push({ directory, cache });
  return { directory, cache };
}

afterEach(async () => {
  const pending = resources.splice(0);
  for (const { cache } of pending) {
    await cache.close();
  }
  for (const directory of new Set(pending.map((value) => value.directory))) {
    await rm(directory, { recursive: true, force: true });
  }
});

function success() {
  return new Response(body, { headers: { etag, "content-type": "application/json" } });
}

function deferredRead(cache: ReturnType<typeof createWorkspaceCacheTransport>, value = url) {
  const started = Promise.withResolvers<void>();
  const reply = Promise.withResolvers<Response>();
  const pending = cache.fetch(value, {}, async () => {
    started.resolve();
    return reply.promise;
  });
  return { pending, ready: started.promise, resolve: reply.resolve };
}

test("a burst of slow responses holds at most four body copies and serves every caller", async () => {
  const { cache } = await fixture();
  const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
  const started = Promise.withResolvers<void>();
  let copies = 0;
  const requests = Array.from({ length: 12 }, (_, i) =>
    cache.fetch(`${url}&page=${i}`, {}, async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          streams.push(controller);
          if (streams.length === 12) started.resolve();
        },
      });
      const response = new Response(stream, {
        headers: { etag, "content-type": "application/json" },
      });
      const clone = response.clone.bind(response);
      response.clone = () => {
        copies++;
        return clone();
      };
      return response;
    }),
  );
  await started.promise;
  await Promise.resolve();
  for (const stream of streams) {
    stream.enqueue(new TextEncoder().encode(body));
    stream.close();
  }
  const results = await Promise.all(requests.map(async (response) => (await response).text()));
  expect(results).toEqual(Array(12).fill(body));
  expect(copies).toBe(4);
  await cache.stats("org");
  expect(cache.metrics().writes).toBe(4);
});

test("a quiet tray releases the store, then reopens on demand and revalidates persisted bytes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-tray-cache-"));
  let opened = 0;
  let closed = 0;
  const cache = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=one",
    openStore: async (path) => {
      const store = await openWorkspaceCache(path);
      opened++;
      return {
        ...store,
        async close() {
          await store.close();
          closed++;
        },
      };
    },
  });
  resources.push({ directory, cache });
  await cache.fetch(url, {}, async () => success());
  expect((await cache.stats("org")).messaging).toBeGreaterThan(0);
  jest.useFakeTimers();
  try {
    cache.setHidden(true);
    jest.advanceTimersByTime(59_999);
    cache.setHidden(false);
    jest.advanceTimersByTime(60_000);
    await cache.stats("org");
    expect([opened, closed]).toEqual([1, 0]);
    cache.setHidden(true);
    jest.advanceTimersByTime(60_000);
  } finally {
    jest.useRealTimers();
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(opened - closed).toBe(0);
  cache.setHidden(false);
  expect(opened).toBe(1);
  const reply = await cache.fetch(url, {}, async (_, init) => {
    expect(new Headers(init.headers).get("if-none-match")).toBe(etag);
    return new Response(null, { status: 304, headers: { etag } });
  });
  expect(await reply.text()).toBe(body);
  expect([opened, closed]).toEqual([2, 1]);
});

test("a hidden cache waits for an in-flight response and its write before counting idle time", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-tray-write-"));
  const writing = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let closes = 0;
  const cache = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=one",
    openStore: async (path) => {
      const store = await openWorkspaceCache(path);
      return {
        ...store,
        async put(...args) {
          writing.resolve();
          await release.promise;
          await store.put(...args);
        },
        async close() {
          closes++;
          await store.close();
        },
      };
    },
  });
  resources.push({ directory, cache });
  await cache.stats("org");
  jest.useFakeTimers();
  try {
    cache.setHidden(true);
    const response = await cache.fetch(url, {}, async () => {
      jest.advanceTimersByTime(61_000);
      return success();
    });
    expect(await response.text()).toBe(body);
    await writing.promise;
    jest.advanceTimersByTime(61_000);
    release.resolve();
    expect((await cache.stats("org")).messaging).toBeGreaterThan(0);
    expect(closes).toBe(0);
    jest.advanceTimersByTime(60_000);
  } finally {
    release.resolve();
    jest.useRealTimers();
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(closes).toBe(1);
});

test("disabled persistence makes no disk reads or writes and requests ordinary JSON", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-storage-disabled-"));
  const cache = createWorkspaceCacheTransport({
    directory,
    backend,
    enabled: false,
    cookie: () => "session=one",
  });
  resources.push({ directory, cache });
  const result = await cache.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).has("x-substrate-cache")).toBe(false);
    return success();
  });
  expect(await result.text()).toBe(body);
  expect((await cache.stats("org")).available).toBe(false);
  expect(await readdir(directory)).toEqual([]);
});

test("a failed disk open costs one attempt until an explicit storage retry", async () => {
  const directory = await mkdtemp(join(tmpdir(), "substrate-storage-failure-"));
  let opens = 0;
  const cache = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=one",
    openStore: async (path) => {
      if (++opens === 1) throw new Error("disk unavailable");
      return openWorkspaceCache(path);
    },
  });
  resources.push({ directory, cache });
  for (let i = 0; i < 3; i++) {
    const response = await cache.fetch(url, {}, async () => success());
    expect(await response.text()).toBe(body);
  }
  expect(opens).toBe(1);
  expect((await cache.stats("org")).available).toBe(true);
  await cache.fetch(url, {}, async () => success());
  expect((await cache.stats("org")).messaging).toBeGreaterThan(0);
});

test.each([1, 65_536])(
  "a matching 304 measures the cached UTF-8 body once (%i emoji)",
  async (count) => {
    const directory = await mkdtemp(join(tmpdir(), "substrate-cache-size-"));
    const text = JSON.stringify({ message: "🌍".repeat(count) });
    const tag = `"${hash(text)}"`;
    const cache = createWorkspaceCacheTransport({
      directory,
      backend,
      cookie: () => "session=one",
      openStore: async () => ({
        get: async () => ({ etag: tag, body: text }),
        put: async () => {},
        remove: async () => {},
        clear: async () => {},
        stats: async () => ({ messaging: 0, projects: 0 }),
        close: async () => {},
      }),
    });
    resources.push({ directory, cache });
    const lengths = spyOn(Buffer, "byteLength");
    try {
      const reply = await cache.fetch(url, {}, async (_, init) => {
        expect(new Headers(init.headers).get("if-none-match")).toBe(tag);
        return new Response(null, { status: 304, headers: { etag: tag } });
      });
      expect(await reply.text()).toBe(text);
      expect(cache.metrics().decodedBytesReused).toBe(new TextEncoder().encode(text).length);
      expect(lengths.mock.calls.filter(([value]) => value === text).length).toBe(1);
    } finally {
      lengths.mockRestore();
    }
  },
);

test("revalidates real persisted JSON before exposing cached bytes, including after reopen", async () => {
  const { cache, directory } = await fixture();
  await cache.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).get("x-substrate-cache")).toBe("1");
    expect(new Headers(init.headers).has("if-none-match")).toBe(false);
    return success();
  });
  const stats = await cache.stats("org");
  expect(stats.messaging).toBeGreaterThanOrEqual(Buffer.byteLength(body));
  expect(stats.projects).toBe(0);
  expect(stats.available).toBe(true);
  await cache.close();
  const reopened = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=one",
  });
  resources.push({ directory, cache: reopened });
  const response = await reopened.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).get("if-none-match")).toBe(etag);
    return new Response(null, { status: 304, headers: { etag } });
  });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe(body);
  expect(reopened.metrics()).toMatchObject({
    validated: 1,
    decodedBytesReused: Buffer.byteLength(body),
    writes: 0,
  });
});

test("never substitutes cached bytes for authorization errors or network failures", async () => {
  const { cache } = await fixture();
  await cache.fetch(url, {}, async () => success());
  for (const status of [401, 403, 404, 500]) {
    await cache.fetch(url, {}, async () => success());
    const storedBytes = (await cache.stats("org")).messaging;
    expect(storedBytes).toBeGreaterThanOrEqual(Buffer.byteLength(body));
    const response = await cache.fetch(url, {}, async () => new Response("denied", { status }));
    expect(response.status).toBe(status);
    expect(await response.text()).toBe("denied");
    expect((await cache.stats("org")).messaging).toBe(status === 500 ? storedBytes : 0);
  }
  await Promise.resolve(
    expect(
      cache.fetch(url, {}, async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline"),
  );
});

test("rejects invalid digests on store and corruption on read", async () => {
  const { cache, directory } = await fixture();
  await cache.fetch(
    url,
    {},
    async () =>
      new Response('{"tampered":true}', { headers: { etag, "content-type": "application/json" } }),
  );
  expect((await cache.stats("org")).messaging).toBe(0);
  await cache.close();
  const path = join(
    directory,
    `workspace-cache-${hash(JSON.stringify([backend, "session=one"]))}.sqlite`,
  );
  const database = await openWorkspaceCache(path);
  await database.put(hash(url), "org", "messaging", { etag, body: '{"tampered":true}' });
  await database.close();
  const reopened = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=one",
  });
  resources.push({ directory, cache: reopened });
  const response = await reopened.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).has("if-none-match")).toBe(false);
    return success();
  });
  expect(await response.text()).toBe(body);
});

test("only caches exact authenticated GET routes and strips renderer conditions", async () => {
  const { cache } = await fixture();
  for (const value of [
    url.replace("/messages?", "/messages/extra?"),
    url.replace(backend, "https://other.test"),
    url.replace("organizationId=org", "other=org"),
  ]) {
    await cache.fetch(
      value,
      { headers: { "x-substrate-cache": "spoof", "if-none-match": etag } },
      async (_value, init) => {
        const headers = new Headers(init.headers);
        expect(headers.has("x-substrate-cache")).toBe(false);
        expect(headers.has("if-none-match")).toBe(false);
        return success();
      },
    );
  }
  await cache.fetch(url, { method: "POST" }, async (_value, init) => {
    expect(new Headers(init.headers).has("x-substrate-cache")).toBe(false);
    return success();
  });
  expect((await cache.stats("org")).messaging).toBe(0);
});

test("reset purges previous account files and fences late 304 and successful responses", async () => {
  let token = "session=one";
  const { cache, directory } = await fixture(() => token);
  await cache.fetch(url, {}, async () => success());
  expect((await cache.stats("org")).messaging).toBeGreaterThanOrEqual(Buffer.byteLength(body));
  token = "session=two";
  await cache.fetch(url, {}, async () => success());
  await writeFile(join(directory, "unrelated.txt"), "preserve");
  for (const response of [new Response(null, { status: 304, headers: { etag } }), success()]) {
    const { pending, ready, resolve } = deferredRead(cache);
    const rejected = pending.then(
      () => "unexpected success",
      (error: Error) => error.message,
    );
    await ready;
    await cache.reset();
    resolve(response);
    expect(await rejected).toBe("Workspace cache request invalidated.");
    expect(await readdir(directory)).toEqual(["unrelated.txt"]);
  }
});

test("clear scopes organization and domain and accounts do not share entries", async () => {
  let token = "session=one";
  const { cache } = await fixture(() => token);
  await cache.fetch(url, {}, async () => success());
  await cache.fetch(url.replace("org&", "other&"), {}, async () => success());
  await cache.fetch(`${backend}/api/v1/tasks/projects?organizationId=org`, {}, async () =>
    success(),
  );
  const before = await cache.stats("org");
  expect(before.messaging).toBeGreaterThanOrEqual(Buffer.byteLength(body));
  expect(before.projects).toBeGreaterThanOrEqual(Buffer.byteLength(body));
  await cache.clear("org", "messaging");
  expect(await cache.stats("org")).toEqual({
    messaging: 0,
    projects: before.projects,
    available: true,
  });
  expect((await cache.stats("other")).messaging).toBeGreaterThanOrEqual(Buffer.byteLength(body));
  token = "session=two";
  expect((await cache.stats("org")).projects).toBe(0);
  token = "";
  expect(await cache.stats("org")).toEqual({ messaging: 0, projects: 0, available: false });
});

test("a 304 without a valid local match retries without a condition", async () => {
  const { cache } = await fixture();
  let requests = 0;
  const response = await cache.fetch(url, {}, async (_value, init) => {
    requests++;
    expect(new Headers(init.headers).has("if-none-match")).toBe(false);
    return requests === 1 ? new Response(null, { status: 304 }) : success();
  });
  expect(requests).toBe(2);
  expect(await response.text()).toBe(body);
});

test("concurrent clears both apply without fencing unrelated reads", async () => {
  const { cache } = await fixture();
  const projects = `${backend}/api/v1/tasks/projects?organizationId=org`;
  const other = url.replace("organizationId=org", "organizationId=other");
  for (const value of [url, projects, other]) await cache.fetch(value, {}, async () => success());
  const { pending, ready, resolve } = deferredRead(cache, other);
  await ready;
  await Promise.all([cache.clear("org", "messaging"), cache.clear("org", "projects")]);
  resolve(new Response(null, { status: 304, headers: { etag } }));
  expect(await (await pending).text()).toBe(body);
  expect(await cache.stats("org")).toEqual({ messaging: 0, projects: 0, available: true });
  expect((await cache.stats("other")).messaging).toBeGreaterThanOrEqual(Buffer.byteLength(body));
});

test("clear fences matching late reads and oversized bodies are not persisted", async () => {
  const { cache } = await fixture();
  await cache.fetch(url, {}, async () => success());
  const { pending, ready, resolve } = deferredRead(cache);
  const rejected = pending.then(
    () => "unexpected success",
    (error: Error) => error.message,
  );
  await ready;
  await cache.clear("org", "messaging");
  resolve(new Response(null, { status: 304, headers: { etag } }));
  expect(await rejected).toBe("Workspace cache request invalidated.");
  const large = JSON.stringify({ data: "x".repeat(2 * 1024 * 1024) });
  const response = await cache.fetch(
    url,
    {},
    async () =>
      new Response(large, {
        headers: { etag: `"${hash(large)}"`, "content-type": "application/json" },
      }),
  );
  expect(await response.text()).toBe(large);
  expect((await cache.stats("org")).messaging).toBe(0);
});

test.each([200, 304])(
  "denial fences a late %i on another cursor without blocking a fresh authorized read",
  async (status) => {
    const { cache } = await fixture();
    await cache.fetch(url, {}, async () => success());
    const { pending, ready, resolve } = deferredRead(cache);
    const rejected = pending.then(
      () => "unexpected success",
      (error: Error) => error.message,
    );
    await ready;
    const denied = await cache.fetch(
      `${url}&before=older`,
      {},
      async () => new Response("Access denied", { status: 403 }),
    );
    expect(denied.status).toBe(403);
    // An independent read after denial must check access again, not inherit the old group.
    const fresh = await cache.fetch(url, {}, async () => success());
    expect(await fresh.text()).toBe(body);
    resolve(status === 304 ? new Response(null, { status, headers: { etag } }) : success());
    expect(await rejected).toBe("Workspace cache request invalidated.");
    await cache.stats("org");
    expect(cache.metrics().writes).toBe(2);
  },
);

test("a session change fences late bytes and stores the new session separately", async () => {
  let token = "session=one";
  const { cache, directory } = await fixture(() => token);
  await cache.fetch(url, {}, async () => success());
  const { pending, ready, resolve } = deferredRead(cache);
  const rejected = pending.then(
    () => "unexpected success",
    (error: Error) => error.message,
  );
  await ready;
  token = "session=two";
  await cache.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).has("if-none-match")).toBe(false);
    return success();
  });
  resolve(success());
  expect(await rejected).toBe("Workspace cache request invalidated.");
  await cache.stats("org");
  const accountFiles = (await readdir(directory)).filter((file) => file.endsWith(".sqlite"));
  expect(accountFiles).toHaveLength(2);
  expect(accountFiles.every((file) => /^workspace-cache-[a-f0-9]{64}\.sqlite$/.test(file))).toBe(
    true,
  );
});

test("backends do not share an account database even for the same token and request URL", async () => {
  const { cache, directory } = await fixture();
  await cache.fetch(url, {}, async () => success());
  await cache.stats("org");
  const other = createWorkspaceCacheTransport({
    directory,
    backend: `${backend}/other-deployment`,
    cookie: () => "session=one",
  });
  resources.push({ directory, cache: other });
  await other.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).has("if-none-match")).toBe(false);
    return success();
  });
  await other.stats("org");
  expect((await readdir(directory)).filter((file) => file.endsWith(".sqlite"))).toHaveLength(2);
});

test("a slow disk lookup falls back to authorized JSON without blocking its response on the write", async () => {
  const { cache, directory } = await fixture();
  await cache.fetch(url, {}, async () => success());
  await cache.stats("org");
  await cache.close();
  const lookup = Promise.withResolvers<void>();
  let opens = 0;
  const slow = createWorkspaceCacheTransport({
    directory,
    backend,
    cookie: () => "session=one",
    openStore: async (path) => {
      opens++;
      const database = await openWorkspaceCache(path);
      return {
        ...database,
        get: async (key) => {
          await lookup.promise;
          return database.get(key);
        },
      };
    },
  });
  resources.push({ directory, cache: slow });
  try {
    const result = await slow.fetch(url, {}, async (_value, init) => {
      expect(new Headers(init.headers).has("if-none-match")).toBe(false);
      return success();
    });
    expect(await result.text()).toBe(body);
    expect(slow.metrics()).toMatchObject({ timeouts: 1, validated: 0, writes: 0 });
  } finally {
    lookup.resolve();
  }
  await slow.stats("org");
  jest.useFakeTimers();
  try {
    slow.setHidden(true);
    jest.advanceTimersByTime(60_000);
  } finally {
    jest.useRealTimers();
  }
  await new Promise<void>((resolve) => setImmediate(resolve));
  slow.setHidden(false);
  const warm = await slow.fetch(url, {}, async (_value, init) => {
    expect(new Headers(init.headers).get("if-none-match")).toBe(etag);
    return new Response(null, { status: 304, headers: { etag } });
  });
  expect(await warm.text()).toBe(body);
  expect(opens).toBe(1);
  expect(slow.metrics()).toMatchObject({ timeouts: 1, validated: 1, writes: 1 });
});

test("a split UTF-8 response revalidates without copying chunks into a second whole byte buffer", async () => {
  const { cache } = await fixture();
  const text = JSON.stringify({ text: "x".repeat(512 * 1024) + "🙂" });
  const bytes = new TextEncoder().encode(text);
  const tag = `"${hash(text)}"`;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.slice(0, -4));
      controller.enqueue(bytes.slice(-4));
      controller.close();
    },
  });
  const result = new Response(stream, {
    headers: { etag: tag, "content-type": "application/json" },
  });
  const copies = spyOn(Uint8Array.prototype, "set");
  let copied = 0;
  let response: Response;
  try {
    response = await cache.fetch(url, {}, async () => result);
    for (const [chunk] of copies.mock.calls) copied += chunk.length;
  } finally {
    copies.mockRestore();
  }
  expect(await response.text()).toBe(text);
  const warm = await cache.fetch(url, {}, async (_, init) => {
    expect(new Headers(init.headers).get("if-none-match")).toBe(tag);
    return new Response(null, { status: 304, headers: { etag: tag } });
  });
  expect(await warm.text()).toBe(text);
  expect(copied).toBe(0);
});

test("invalid UTF-8 in a cacheable stream preserves the caller's bytes without storing replacement characters", async () => {
  const { cache } = await fixture();
  const bytes = Uint8Array.of(34, 0xc3, 34);
  const tag = `"${createHash("sha256").update(bytes).digest("hex")}"`;
  const response = await cache.fetch(
    url,
    {},
    async () =>
      new Response(bytes, {
        headers: { etag: tag, "content-type": "application/json" },
      }),
  );
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
  expect((await cache.stats("org")).messaging).toBe(0);
});

test("declared oversized responses use zero cache body copies and malformed JSON is not stored", async () => {
  const { cache } = await fixture();
  const large = JSON.stringify({ data: "x".repeat(2 * 1024 * 1024) });
  let copies = 0;
  const response = await cache.fetch(url, {}, async () => {
    const result = new Response(large, {
      headers: {
        etag: `"${hash(large)}"`,
        "content-type": "application/json",
        "content-length": String(Buffer.byteLength(large)),
      },
    });
    const clone = result.clone.bind(result);
    result.clone = () => {
      copies++;
      return clone();
    };
    return result;
  });
  expect(await response.text()).toBe(large);
  expect(copies).toBe(0);
  const malformed = '{"incomplete":';
  const invalid = await cache.fetch(
    url,
    {},
    async () =>
      new Response(malformed, {
        headers: { etag: `"${hash(malformed)}"`, "content-type": "application/json" },
      }),
  );
  expect(await invalid.text()).toBe(malformed);
  expect((await cache.stats("org")).messaging).toBe(0);
  expect(cache.metrics().writes).toBe(0);
});

test("a mismatched 304 retries once without serving cached bytes or forwarding a validator", async () => {
  const { cache } = await fixture();
  await cache.fetch(url, {}, async () => success());
  const changed = '{"messages":[{"id":"new"}]}';
  const changedTag = `"${hash(changed)}"`;
  let calls = 0;
  const response = await cache.fetch(url, {}, async (_value, init) => {
    calls++;
    const validator = new Headers(init.headers).get("if-none-match");
    if (calls === 1) {
      expect(validator).toBe(etag);
      return new Response(null, { status: 304, headers: { etag: changedTag } });
    }
    expect(validator).toBeNull();
    return new Response(changed, {
      headers: { etag: changedTag, "content-type": "application/json" },
    });
  });
  expect(await response.text()).toBe(changed);
  expect(calls).toBe(2);
  expect(cache.metrics().validated).toBe(0);
});

test.each(["clear", "reset", "account", "deny"] as const)(
  "%s fences a response whose JSON stream is already being copied",
  async (action) => {
    let token = "session=one";
    const { cache, directory } = await fixture(() => token);
    const copying = Promise.withResolvers<void>();
    let controller!: ReadableStreamDefaultController<Uint8Array>;
    const pending = cache
      .fetch(url, {}, async () => {
        const response = new Response(
          new ReadableStream<Uint8Array>({
            start(value) {
              controller = value;
            },
          }),
          { headers: { etag, "content-type": "application/json" } },
        );
        const clone = response.clone.bind(response);
        response.clone = () => {
          const result = clone();
          copying.resolve();
          return result;
        };
        return response;
      })
      .then(
        () => "unexpected success",
        (error: Error) => error.message,
      );
    await copying.promise;
    if (action === "clear") await cache.clear("org", "messaging");
    if (action === "reset") {
      await cache.reset();
      expect(await readdir(directory)).toEqual([]);
    }
    if (action === "account") token = "session=two";
    if (action === "deny") {
      expect(
        (await cache.fetch(url, {}, async () => new Response(null, { status: 403 }))).status,
      ).toBe(403);
    }
    controller.enqueue(new TextEncoder().encode(body));
    controller.close();
    expect(await pending).toBe("Workspace cache request invalidated.");
    expect((await cache.stats("org")).messaging).toBe(0);
    expect(cache.metrics().writes).toBe(0);
  },
);
