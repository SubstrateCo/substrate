import { test } from "bun:test";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

function runNode(script: string) {
  const module = fileURLToPath(new URL("./threaded-store.ts", import.meta.url));
  execFileSync(
    "node",
    [
      "--experimental-strip-types",
      "--input-type=module",
      "-e",
      `
        import assert from "node:assert/strict";
        import { mkdtemp, rm, writeFile } from "node:fs/promises";
        import { tmpdir } from "node:os";
        import { join } from "node:path";
        import { pathToFileURL } from "node:url";
        import { DatabaseSync } from "node:sqlite";
        import { Worker } from "node:worker_threads";
        const { openThreadedWorkspaceCache } = await import(pathToFileURL(${JSON.stringify(module)}));
        const directory = await mkdtemp(join(tmpdir(), "threaded-cache-"));
        const path = join(directory, "cache.sqlite");
        const value = { etag: "e", body: "worker body" };
        let cache;
        try {
          ${script}
        } finally {
          if (cache) await cache.close().catch(() => {});
          await rm(directory, { recursive: true, force: true });
        }
      `,
    ],
    { stdio: "pipe", timeout: 20_000 },
  );
}

test("threaded workspace cache opens and runs SQLite outside the calling thread", () => {
  runNode(`
    const prepare = DatabaseSync.prototype.prepare;
    DatabaseSync.prototype.prepare = function () {
      throw new Error("SQLite must not run on the calling thread");
    };
    try {
      cache = await openThreadedWorkspaceCache(path);
      await cache.put("a", "org", "projects", value);
      assert.deepEqual(await cache.get("a"), value);
      assert.ok((await cache.stats("org")).projects > 0);
      await cache.remove("a");
      assert.equal(await cache.get("a"), undefined);
      await cache.put("b", "org", "messaging", value);
      await cache.clear("org", "projects");
      assert.deepEqual(await cache.get("b"), value);
      await cache.clear("org", "messaging");
      assert.deepEqual(await cache.stats("org"), { messaging: 0, projects: 0 });
      const database = new DatabaseSync(path);
      try {
        // Only this observer may query SQLite here. The adapter must use the worker.
        const query = prepare.call(database, "SELECT body FROM workspace_responses WHERE key = ?");
        const pending = cache.put("independent", "org", "projects", value);
        const signal = new Int32Array(new SharedArrayBuffer(4));
        const deadline = Date.now() + 5000;
        let committed = false;
        while (Date.now() < deadline) {
          if (query.get("independent")?.body === value.body) {
            committed = true;
            break;
          }
          Atomics.wait(signal, 0, 0, 10);
        }
        assert.ok(committed, "the worker must commit while the calling event loop is blocked");
        await pending;
      } finally { database.close(); }
    } finally { DatabaseSync.prototype.prepare = prepare; }
  `);
});

test("threaded workspace cache drains accepted writes and closes idempotently", () => {
  runNode(`
    cache = await openThreadedWorkspaceCache(path);
    const writes = Array.from({ length: 10 }, (_, i) => cache.put("key" + i, "org", "projects", value));
    const close = cache.close();
    assert.equal(cache.close(), close);
    await assert.rejects(cache.get("key0"), /closed/);
    await Promise.all([...writes, close]);
    cache = await openThreadedWorkspaceCache(path);
    for (let i = 0; i < 10; i++) assert.deepEqual(await cache.get("key" + i), value);
  `);
});

test("threaded workspace cache recovers after request errors, worker exits and corrupt files", () => {
  runNode(`
    await assert.rejects(openThreadedWorkspaceCache(join(path, "missing.sqlite")));
    cache = await openThreadedWorkspaceCache(path);
    await assert.rejects(cache.put("", "org", "projects", value), Error);
    assert.deepEqual(await cache.stats("org"), { messaging: 0, projects: 0 });
    await cache.put("a", "org", "projects", value);
    assert.deepEqual(await cache.get("a"), value);
    const postMessage = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function () { void this.terminate(); };
    let requests;
    try {
      requests = Promise.allSettled([cache.get("a"), cache.get("missing")]);
    } finally { Worker.prototype.postMessage = postMessage; }
    const results = await requests;
    for (const result of results) {
      assert.equal(result.status, "rejected");
      assert.match(result.reason.message, /worker exited/);
    }
    await assert.rejects(cache.get("a"), /worker exited/);
    await assert.rejects(cache.close(), /worker exited/);
    cache = await openThreadedWorkspaceCache(path);
    assert.deepEqual(await cache.get("a"), value, "a new worker must read committed data after an exit");
    const database = new DatabaseSync(path);
    try { database.prepare("UPDATE workspace_responses SET body = ? WHERE key = ?").run("tampered", "a"); }
    finally { database.close(); }
    assert.equal(await cache.get("a"), undefined, "checksum failure must discard the response");
    assert.deepEqual(await cache.stats("org"), { messaging: 0, projects: 0 });
    await cache.close();
    cache = undefined;
    await writeFile(path, "not a SQLite database");
    cache = await openThreadedWorkspaceCache(path);
    await cache.put("recovered", "org", "projects", value);
    assert.deepEqual(await cache.get("recovered"), value);
  `);
});

test("threaded workspace cache times out lost requests and rejects every waiter", () => {
  runNode(`
    cache = await openThreadedWorkspaceCache(path);
    const postMessage = Worker.prototype.postMessage;
    const schedule = globalThis.setTimeout;
    // Shorten the adapter's deadline, but use a live worker and real timers.
    globalThis.setTimeout = (callback, ms, ...args) => schedule(callback, ms === 30_000 ? 50 : ms, ...args);
    Worker.prototype.postMessage = function () {};
    let requests;
    try {
      requests = Promise.allSettled([cache.get("a"), cache.get("b")]);
    } finally {
      globalThis.setTimeout = schedule;
      Worker.prototype.postMessage = postMessage;
    }
    for (const result of await requests) {
      assert.equal(result.status, "rejected");
      assert.match(result.reason.message, /worker timed out/);
    }
    await assert.rejects(cache.close(), /worker timed out/);
    cache = await openThreadedWorkspaceCache(path);
    await cache.put("recovered", "org", "projects", value);
    assert.deepEqual(await cache.get("recovered"), value);
  `);
});
