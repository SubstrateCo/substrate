import { openWorkspaceCache } from "./store.ts";
import { openTestCache } from "./test-support.ts";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { rejects } from "node:assert/strict";
import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const fixtures: Awaited<ReturnType<typeof openTestCache>>[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) await fixture.cleanup();
});

async function fixture() {
  const result = await openTestCache();
  fixtures.push(result);
  return result;
}

const value = { etag: '"v1"', body: '{"text":"こんにちは"}' };

describe("workspace response cache", () => {
  test("persists exact values, scopes clears, and isolates account files", async () => {
    const { store, path } = await fixture();
    const other = await fixture();
    await store.put("a", "org", "messaging", value);
    await store.put("b", "org", "projects", value);
    await store.put("c", "other", "messaging", value);
    expect(await other.store.get("a")).toBeUndefined();
    await store.close();
    const reopened = await openWorkspaceCache(path);
    try {
      expect(await reopened.get("a")).toEqual(value);
      await reopened.clear("org", "messaging");
      expect(await reopened.get("a")).toBeUndefined();
      expect(await reopened.get("b")).toEqual(value);
      expect(await reopened.get("c")).toEqual(value);
      await reopened.clear(undefined, "messaging");
      expect(await reopened.get("c")).toBeUndefined();
      await reopened.remove("b");
      expect(await reopened.stats("org")).toEqual({ messaging: 0, projects: 0 });
    } finally {
      await reopened.close();
    }
  });

  test("expires entries at 24 hours without extending TTL on reads", async () => {
    const { store } = await fixture();
    const now = spyOn(Date, "now").mockReturnValue(1000);
    try {
      await store.put("a", "org", "messaging", value);
      now.mockReturnValue(1000 + 24 * 60 * 60 * 1000 - 1);
      expect(await store.get("a")).toEqual(value);
      now.mockReturnValue(1000 + 24 * 60 * 60 * 1000);
      expect(await store.get("a")).toBeUndefined();
      expect(await store.stats("org")).toEqual({ messaging: 0, projects: 0 });
    } finally {
      now.mockRestore();
    }
  });

  test("keeps under-quota puts free of LRU window scans and repeated newest reads read-only", async () => {
    const { store } = await fixture();
    const observe = spyOn(Database.prototype, "query");
    try {
      for (let i = 0; i < 100; i++) await store.put(`k${i}`, "org", "messaging", value);
      const queries = observe.mock.calls.map(([sql]) => sql);
      const windows = queries.filter((query) => /\bOVER\s*\(/i.test(query)).length;
      const sumScans = queries.filter((query) => /\bSUM\s*\(/i.test(query)).length;
      const expiryWrites = queries.filter((query) =>
        /DELETE FROM workspace_responses WHERE expires_at/i.test(query),
      ).length;
      observe.mockClear();
      for (let i = 0; i < 10; i++) {
        expect(await store.get("k99")).toEqual(value);
        expect(await store.get("missing")).toBeUndefined();
      }
      const writes = observe.mock.calls.filter(([sql]) =>
        /^\s*(UPDATE|DELETE|INSERT|BEGIN|COMMIT)\b/i.test(sql),
      );
      expect({ windows, sumScans, expiryWrites, writes }).toEqual({
        windows: 0,
        sumScans: 1,
        expiryWrites: 0,
        writes: [],
      });
    } finally {
      observe.mockRestore();
    }
  });

  test("digest budget: put and get avoid JSON.stringify copies of cached response bodies", async () => {
    const { store } = await fixture();
    const stringify = spyOn(JSON, "stringify");
    try {
      const large = { etag: '"v-large"', body: '{"items":["' + "x".repeat(64 * 1024) + '"]}' };
      await store.put("large", "org", "messaging", large);
      expect(await store.get("large")).toEqual(large);
      expect(stringify).not.toHaveBeenCalled();
    } finally {
      stringify.mockRestore();
    }
  });

  test("rejects invalid input and remains usable after a failed transaction", async () => {
    const { store } = await fixture();
    await rejects(store.put("", "org", "messaging", value));
    await rejects(store.put("a", "org", "messaging", { ...value, etag: "" }));
    await store.put("a", "org", "messaging", value);
    await store.put("a", "org", "projects", { ...value, body: "" });
    expect(await store.get("a")).toEqual({ ...value, body: "" });
    expect((await store.stats("org")).messaging).toBe(0);
    await store.close();
    await rejects(store.get("a"), /closed/);
  });

  test.each([
    ["key", "tampered"],
    ["etag", "tampered"],
    ["body", "tampered"],
    ["organization_id", "tampered"],
    ["domain", "projects"],
    ["bytes", 9999999999999],
    ["expires_at", 9999999999999],
  ] as const)("discards a response with corrupted %s", async (column, replacement) => {
    const { store, path } = await fixture();
    await store.put("a", "org", "messaging", value);
    const db = new Database(path);
    try {
      db.run(`UPDATE workspace_responses SET ${column} = ?`, [replacement]);
    } finally {
      db.close();
    }
    expect(await store.get(column === "key" ? "tampered" : "a")).toBeUndefined();
    expect(await store.stats("org")).toEqual({ messaging: 0, projects: 0 });
  });

  test("enforces organization LRU quota and counts UTF-8 storage bytes", async () => {
    const { store } = await fixture();
    const body = "é".repeat(6 * 1024 * 1024);
    await store.put("a", "org", "messaging", { etag: "1", body });
    await store.put("b", "org", "projects", { etag: "2", body });
    expect(await store.get("a")).toBeDefined();
    await store.put("c", "org", "messaging", { etag: "3", body });
    expect(await store.get("b")).toBeUndefined();
    expect(await store.get("a")).toBeDefined();
    expect(await store.get("c")).toBeDefined();
    const stats = await store.stats("org");
    expect(stats.messaging).toBeGreaterThan(24 * 1024 * 1024);
    expect(stats.messaging + stats.projects).toBeLessThanOrEqual(32 * 1024 * 1024);
    await store.put("a", "org", "messaging", { etag: "huge", body: "x".repeat(32 * 1024 * 1024) });
    expect(await store.get("a")).toBeUndefined();
  });

  test("enforces account quota across organizations", async () => {
    const { store } = await fixture();
    const body = "x".repeat(18 * 1024 * 1024);
    for (let i = 0; i < 8; i++) await store.put(`k${i}`, `o${i}`, "messaging", { etag: "e", body });
    expect(await store.get("k0")).toBeUndefined();
    expect((await store.get("k1"))?.etag).toBe("e");
    expect(await store.get("k7")).toBeDefined();
    let bytes = 0;
    for (let i = 0; i < 8; i++) bytes += (await store.stats(`o${i}`)).messaging;
    expect(bytes).toBeLessThanOrEqual(128 * 1024 * 1024);
    expect(bytes).toBeGreaterThan(108 * 1024 * 1024);
  });

  test("serializes concurrent puts and clears, and drains operations before close", async () => {
    const { store } = await fixture();
    await Promise.all([
      store.put("a", "org", "messaging", value),
      store.clear("org"),
      store.put("b", "org", "projects", value),
    ]);
    expect(await store.get("a")).toBeUndefined();
    expect(await store.get("b")).toEqual(value);
    const pending = store.put("c", "org", "messaging", value);
    await Promise.all([pending, store.close()]);
  });

  test("recreates a corrupt disposable file once and surfaces filesystem errors", async () => {
    const { store, path } = await fixture();
    await store.close();
    await writeFile(path, "this is not sqlite");
    const recovered = await openWorkspaceCache(path);
    try {
      await recovered.put("a", "org", "messaging", value);
      expect(await recovered.get("a")).toEqual(value);
    } finally {
      await recovered.close();
    }
    await rejects(openWorkspaceCache(join(path, "missing", "cache.sqlite")));
  });

  test("uses the Node SQLite driver used by Electron main", async () => {
    const { store, path } = await fixture();
    await store.put("bun", "org", "messaging", value);
    await store.close();
    const module = fileURLToPath(new URL("./store.ts", import.meta.url));
    const script = `
      import { pathToFileURL } from "node:url";
      import assert from "node:assert/strict";
      const { openWorkspaceCache } = await import(pathToFileURL(${JSON.stringify(module)}));
      const cache = await openWorkspaceCache(${JSON.stringify(path)});
      try {
        assert.deepEqual(await cache.get("bun"), ${JSON.stringify(value)});
        await cache.put("node", "org", "projects", {etag: "e", body: "node body"});
        assert.deepEqual(await cache.get("node"), {etag: "e", body: "node body"});
        assert.ok((await cache.stats("org")).projects > 0);
      } finally { await cache.close(); }
    `;
    // Bound cold Node startup and TypeScript loading separately from fixture cleanup.
    await promisify(execFile)(
      "node",
      ["--experimental-strip-types", "--input-type=module", "-e", script],
      { timeout: 20_000 },
    );
    const reopened = await openWorkspaceCache(path);
    try {
      expect(await reopened.get("node")).toEqual({ etag: "e", body: "node body" });
      await reopened.clear();
      expect(await reopened.stats("org")).toEqual({ messaging: 0, projects: 0 });
    } finally {
      await reopened.close();
    }
  }, 30_000);
});
