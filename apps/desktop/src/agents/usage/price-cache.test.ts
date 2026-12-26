import { advanceTimersAsync } from "@substrate/contracts/testing/timers";

import { createUsagePriceCache } from "./price-cache.ts";
import { parsePrices, selectPrices } from "./pricing.ts";
import { afterEach, expect, jest, test } from "bun:test";
import { watch } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dayMs = 24 * 60 * 60_000;
const raw = {
  openai: {
    name: "Provider metadata must not be cached",
    models: {
      "gpt-6.1-sol": {
        id: "gpt-6.1-sol",
        cost: { input: 20, output: 100, cache_read: 1 },
        description: "Unneeded model details",
        limit: { context: 1_000_000 },
      },
      "gpt-5.4": { cost: { input: 3, output: 15 } },
      "unused-model": { cost: { input: 99, output: 99 } },
    },
  },
};
const directories: string[] = [];
const ids = ["gpt-6.1-sol"];
const selected = selectPrices(parsePrices(raw), ids);
const savedPrices = { fetchedAt: 0, ids, prices: [...selected] };

afterEach(async () => {
  jest.useRealTimers();
  await Promise.all(directories.splice(0).map((directory) => rm(directory, { recursive: true })));
});

async function directory() {
  const root = join(tmpdir(), "opencode");
  await mkdir(root, { recursive: true });
  const path = await mkdtemp(join(root, "usage-prices-"));
  directories.push(path);
  return path;
}

test("cold public prices are deduplicated, persisted and reused without another request", async () => {
  const path = await directory();
  const requests: { url: string; init: RequestInit }[] = [];
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: async (url, init) => {
      requests.push({ url, init });
      return Response.json(raw, { headers: { etag: '"prices-v1"' } });
    },
  });
  const [first, second] = await Promise.all([cache.read(ids), cache.read(ids)]);
  expect(first).toEqual(selected);
  expect(second).toEqual(first);
  expect(requests).toHaveLength(1);
  expect(requests[0]!.url).toBe("https://models.dev/api.json");
  expect(requests[0]!.init).toEqual({
    method: "GET",
    credentials: "omit",
    redirect: "error",
    signal: expect.any(AbortSignal),
  });
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    fetchedAt: dayMs,
    etag: '"prices-v1"',
    ids,
    prices: [["openai/gpt-6.1-sol", { input: 20, output: 100, read: 1 }]],
  });
  let restoredRequests = 0;
  const restored = createUsagePriceCache({
    directory: path,
    now: () => dayMs + 1,
    fetch: async () => {
      restoredRequests++;
      throw new Error("Fresh disk prices must not use the network.");
    },
  });
  const before = await stat(join(path, "models-dev.json"), { bigint: true });
  expect(await restored.read(ids)).toEqual(first);
  expect(restoredRequests).toBe(0);
  expect(await cache.read(ids)).toEqual(first);
  expect(requests).toHaveLength(1);
  expect((await stat(join(path, "models-dev.json"), { bigint: true })).mtimeNs).toBe(
    before.mtimeNs,
  );
});

test("an expired ETag cache uses one conditional request and renews disk freshness on 304", async () => {
  const path = await directory();
  await writeFile(
    join(path, "models-dev.json"),
    JSON.stringify({ ...savedPrices, etag: '"prices-v1"' }),
  );
  const requests: RequestInit[] = [];
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: async (_url, init) => {
      requests.push(init);
      return new Response(null, { status: 304 });
    },
  });
  const persisted = Promise.withResolvers<void>();
  const watcher = watch(path, (event, name) => {
    if (event === "rename" && name === "models-dev.json") persisted.resolve();
  });
  try {
    expect(await cache.read(ids)).toEqual(selected);
    await persisted.promise;
  } finally {
    watcher.close();
  }
  expect(requests).toHaveLength(1);
  expect(requests[0]!.headers).toEqual({ "If-None-Match": '"prices-v1"' });
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    fetchedAt: dayMs,
    etag: '"prices-v1"',
    ids,
    prices: [["openai/gpt-6.1-sol", { input: 20, output: 100, read: 1 }]],
  });
  let restartedRequests = 0;
  const restarted = createUsagePriceCache({
    directory: path,
    now: () => 2 * dayMs - 1,
    fetch: async () => {
      restartedRequests++;
      throw new Error("A 304 must renew the disk cache for another day.");
    },
  });
  expect(await restarted.read(ids)).toEqual(selected);
  expect(await cache.read(ids)).toEqual(selected);
  expect(restartedRequests).toBe(0);
  expect(requests).toHaveLength(1);
});

test("stale disk prices return immediately while one refresh is in flight", async () => {
  const path = await directory();
  await writeFile(join(path, "models-dev.json"), JSON.stringify(savedPrices));
  const pending = Promise.withResolvers<Response>();
  let requests = 0;
  let now = dayMs - 1;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => now,
    fetch: () => {
      requests++;
      return pending.promise;
    },
  });
  const previous = await cache.read(ids);
  expect(requests).toBe(0);
  now = dayMs;
  try {
    const first = await cache.read(ids);
    const second = await cache.read(ids);
    expect(first).toEqual(previous);
    expect(second).toEqual(previous);
    expect(requests).toBe(1);
  } finally {
    pending.resolve(new Response(null, { status: 503 }));
  }
});

test("an offline cold read returns bundled fallback within 250ms and backs off retries", async () => {
  const path = await directory();
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<Response>();
  let requests = 0;
  let now = dayMs;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => now,
    fetch: () => {
      requests++;
      entered.resolve();
      return pending.promise;
    },
  });
  jest.useFakeTimers();
  const report = cache.read(ids);
  await entered.promise;
  await advanceTimersAsync(250);
  expect(await report).toBeUndefined();
  pending.resolve(new Response(null, { status: 503 }));
  expect(await cache.read(ids)).toBeUndefined();
  expect(requests).toBe(1);
  now += 5 * 60_000;
  expect(await cache.read(ids)).toBeUndefined();
  expect(requests).toBe(2);
});

test("invalid disk and network data cannot become the cached price catalog", async () => {
  const path = await directory();
  await writeFile(join(path, "models-dev.json"), "broken JSON");
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: async () => {
      requests++;
      return Response.json({ error: "not a catalog" });
    },
  });
  const first = await cache.read(ids);
  const second = await cache.read(ids);
  expect(first).toBeUndefined();
  expect(second).toBeUndefined();
  expect(requests).toBe(1);
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    ids,
    prices: [],
  });
});

test("failed refresh preserves the last good disk catalog", async () => {
  const path = await directory();
  const saved = JSON.stringify(savedPrices);
  await writeFile(join(path, "models-dev.json"), saved);
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: async () => {
      requests++;
      throw new Error("Offline.");
    },
  });
  const first = await cache.read(ids);
  const second = await cache.read(ids);
  expect(first).toEqual(selected);
  expect(second).toEqual(selected);
  expect(requests).toBe(1);
  expect(await readFile(join(path, "models-dev.json"), "utf8")).toBe(saved);
});

test("empty usage does not fetch or create a price cache", async () => {
  const path = await directory();
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    fetch: async () => {
      requests++;
      return Response.json(raw);
    },
  });
  expect(await cache.read([])).toBeUndefined();
  expect(requests).toBe(0);
  await Promise.resolve(
    expect(readFile(join(path, "models-dev.json"), "utf8")).rejects.toThrow("ENOENT"),
  );
});

test("new and missing IDs persist without fetching until the next day, then all seen rates update", async () => {
  const path = await directory();
  await writeFile(
    join(path, "models-dev.json"),
    JSON.stringify({ ...savedPrices, etag: '"prices-v1"' }),
  );
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs - 1,
    fetch: async () => {
      requests++;
      return Response.json(raw);
    },
  });
  const newIds = ["gpt-5.4", "openrouter/vendor/missing"];
  expect(await cache.read(newIds)).toEqual(selected);
  expect(requests).toBe(0);
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    ...savedPrices,
    ids: [...ids, ...newIds],
  });
  const requestsAfterRestart: { url: string; init: RequestInit }[] = [];
  const updated = {
    openai: {
      models: {
        "gpt-6.1-sol": { cost: { input: 25, output: 110 } },
        "gpt-5.4": { cost: { input: 5, output: 20 } },
        "unused-model": { cost: { input: 99, output: 99 } },
      },
    },
    openrouter: {
      models: {
        "vendor/missing": { cost: { input: 7, output: 8 } },
      },
    },
  };
  const restarted = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: async (url, init) => {
      requestsAfterRestart.push({ url, init });
      return Response.json(updated, { headers: { etag: '"prices-v2"' } });
    },
  });
  const persisted = Promise.withResolvers<void>();
  const watcher = watch(path, (event, name) => {
    if (event === "rename" && name === "models-dev.json") persisted.resolve();
  });
  try {
    expect(await restarted.read(newIds)).toEqual(selected);
    await persisted.promise;
  } finally {
    watcher.close();
  }
  expect(requestsAfterRestart).toHaveLength(1);
  expect(requestsAfterRestart[0]!.url).toBe("https://models.dev/api.json");
  expect(requestsAfterRestart[0]!.init.headers).toBeUndefined();
  const nextPrices = selectPrices(parsePrices(updated), [...ids, ...newIds]);
  expect(await restarted.read(ids)).toEqual(nextPrices);
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    fetchedAt: dayMs,
    etag: '"prices-v2"',
    ids: [...ids, ...newIds],
    prices: [...nextPrices],
  });
  expect(requestsAfterRestart).toHaveLength(1);
});

test("a new alias already covered by the subset keeps the ETag", async () => {
  const path = await directory();
  await writeFile(
    join(path, "models-dev.json"),
    JSON.stringify({ ...savedPrices, etag: '"prices-v1"' }),
  );
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs - 1,
    fetch: async () => {
      requests++;
      return new Response(null, { status: 304 });
    },
  });
  const alias = "openai/gpt-6.1-sol";
  expect(await cache.read([alias])).toEqual(selected);
  expect(requests).toBe(0);
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    ...savedPrices,
    etag: '"prices-v1"',
    ids: [...ids, alias],
  });
});

test("concurrent new IDs join the single in-flight fetch without retaining unrelated rates", async () => {
  const path = await directory();
  const entered = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<Response>();
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: () => {
      requests++;
      entered.resolve();
      return pending.promise;
    },
  });
  const first = cache.read(ids);
  await entered.promise;
  const registered = Promise.withResolvers<void>();
  const watcher = watch(path, (event, name) => {
    if (event === "rename" && name === "models-dev.json") registered.resolve();
  });
  const allIds = [...ids, "gpt-5.4"];
  const second = cache.read(["gpt-5.4"]);
  try {
    await registered.promise;
  } finally {
    watcher.close();
    pending.resolve(Response.json(raw));
  }
  const prices = selectPrices(parsePrices(raw), allIds);
  expect(await first).toEqual(prices);
  expect(await second).toEqual(prices);
  expect(requests).toBe(1);
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    fetchedAt: dayMs,
    ids: allIds,
    prices: [...prices],
  });
});

test("a missing ID added during a conditional refresh cannot restore a stale ETag on 304", async () => {
  const path = await directory();
  await writeFile(
    join(path, "models-dev.json"),
    JSON.stringify({ ...savedPrices, etag: '"prices-v1"' }),
  );
  const pending = Promise.withResolvers<Response>();
  let requests = 0;
  const cache = createUsagePriceCache({
    directory: path,
    now: () => dayMs,
    fetch: async () => {
      requests++;
      return pending.promise;
    },
  });
  expect(await cache.read(ids)).toEqual(selected);
  const newIds = ["gpt-5.4"];
  expect(await cache.read(newIds)).toEqual(selected);
  const persisted = Promise.withResolvers<void>();
  const watcher = watch(path, (event, name) => {
    if (event === "rename" && name === "models-dev.json") persisted.resolve();
  });
  try {
    pending.resolve(new Response(null, { status: 304 }));
    await persisted.promise;
  } finally {
    watcher.close();
  }
  expect(requests).toBe(1);
  expect(JSON.parse(await readFile(join(path, "models-dev.json"), "utf8"))).toEqual({
    fetchedAt: dayMs,
    ids: [...ids, ...newIds],
    prices: [...selected],
  });
});
