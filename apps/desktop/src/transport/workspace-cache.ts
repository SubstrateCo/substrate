import { openWorkspaceCache } from "@substrate/client-storage/workspace-cache";
import {
  cacheDomains,
  workspaceCacheDomain,
  workspaceCacheHeader,
  type CacheDomain,
} from "@substrate/contracts/workspace-cache";

import { settleWithin } from "../app/lifecycle.ts";
import { createHash } from "node:crypto";
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

type Store = Awaited<ReturnType<typeof openWorkspaceCache>>;
const maximumBodyBytes = 2 * 1024 * 1024;

function scopeKey(organizationId: string, domain: CacheDomain) {
  return `${domain}:${organizationId}`;
}

function digest(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

function valid(value: { etag: string; body: string }) {
  return (
    Buffer.byteLength(value.body, "utf8") <= maximumBodyBytes &&
    value.etag === `"${digest(value.body)}"`
  );
}

async function readBody(response: Response, etag: string) {
  if (Number(response.headers.get("content-length")) > maximumBodyBytes) return;
  const reader = response.clone().body?.getReader();
  if (!reader) return;
  const hash = createHash("sha256");
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let body = "";
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > maximumBodyBytes) {
        void reader.cancel().catch(() => {});
        return;
      }
      hash.update(part.value);
      body += decoder.decode(part.value, { stream: true });
    }
    if (etag !== `"${hash.digest("hex")}"`) return;
    body += decoder.decode();
    JSON.parse(body);
    return body;
  } catch {
    // Do not wait for the renderer to consume the other branch of the stream.
    void reader.cancel().catch(() => {});
  }
}

export function createWorkspaceCacheTransport({
  directory,
  backend,
  cookie,
  enabled = true,
  openStore = openWorkspaceCache,
}: {
  directory: string;
  backend: string;
  cookie: () => string;
  enabled?: boolean;
  openStore?: typeof openWorkspaceCache;
}) {
  const origin = new URL(backend).origin;
  const stores = new Map<string, Store>();
  const scopes = new Map<string, number>();
  const reading = new Map<string, { count: number; denied: boolean }>();
  let generation = 0;
  let closed = false;
  let hidden = false;
  let slowStart = false;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let paused = false;
  let pendingWrites = 0;
  const metrics = {
    reads: 0,
    lookupMs: 0,
    timeouts: 0,
    validated: 0,
    decodedBytesReused: 0,
    writes: 0,
    storageErrors: 0,
  };
  let queue = Promise.resolve();

  function serial<T>(action: () => Promise<T>): Promise<T> {
    const result = queue.then(action);
    queue = result.then(scheduleIdle, scheduleIdle);
    return result;
  }

  function current(token: string, epoch: number) {
    return !closed && generation === epoch && cookie() === token;
  }

  async function store(token: string) {
    const account = digest(JSON.stringify([backend, token]));
    let result = stores.get(account);
    if (!result) {
      await mkdir(directory, { recursive: true });
      result = await openStore(join(directory, `workspace-cache-${account}.sqlite`));
      stores.set(account, result);
    }
    return result;
  }

  async function closeStores() {
    clearTimeout(idle);
    idle = undefined;
    const results = await Promise.allSettled([...stores.values()].map((value) => value.close()));
    stores.clear();
    const failure = results.find((result) => result.status === "rejected");
    if (failure?.status === "rejected") throw failure.reason;
  }

  function scheduleIdle() {
    if (!hidden || closed || slowStart) return;
    if (reading.size || !stores.size) return;
    clearTimeout(idle);
    const timer = setTimeout(() => {
      // Drain accepted writes first. A show or another access can cancel this queued close.
      void serial(async () => {
        if (idle === timer && !reading.size) await closeStores();
      }).catch(() => metrics.storageErrors++);
    }, 60_000);
    timer.unref();
    idle = timer;
  }

  // Only explicit storage actions retry after failure. Do not start a broken worker
  // for every page, or let a queued operation reopen it behind a failed write.
  function backgroundStore<T>(action: () => Promise<T>) {
    if (!enabled || paused) return Promise.resolve(undefined);
    return serial(async () => {
      if (paused) return;
      try {
        return await action();
      } catch {
        metrics.storageErrors++;
        paused = true;
        await closeStores().catch(() => {});
      }
    });
  }

  return {
    setHidden(value: boolean) {
      hidden = value;
      clearTimeout(idle);
      idle = undefined;
      if (hidden) scheduleIdle();
    },
    metrics: () => ({ ...metrics }),
    async fetch(
      value: string,
      init: RequestInit,
      upstream: (value: string, init: RequestInit) => Promise<Response>,
    ): Promise<Response> {
      const headers = new Headers(init.headers);
      headers.delete(workspaceCacheHeader);
      headers.delete("if-none-match");
      headers.delete("if-modified-since");
      const request = { ...init, headers };
      const url = new URL(value);
      const domain = workspaceCacheDomain(url.pathname);
      const organizationId = url.searchParams.get("organizationId");
      const token = cookie();
      const epoch = generation;
      const eligibleRequest =
        url.origin === origin && (init.method ?? "GET").toUpperCase() === "GET";
      const uniqueOrganization = url.searchParams.getAll("organizationId").length === 1;
      if (closed || !token || !eligibleRequest) return upstream(value, request);
      if (!domain || !organizationId || !uniqueOrganization) {
        return upstream(value, request);
      }
      const key = digest(url.href);
      // A denial supersedes outstanding replies for the same resource, including other
      // history cursors. A later read must make its own authorization check.
      const resource = JSON.stringify([
        epoch,
        organizationId,
        domain,
        url.searchParams.get("conversationId") ??
          url.searchParams.get("taskEntityId") ??
          url.searchParams.get("projectEntityId") ??
          url.pathname,
      ]);
      const group = reading.get(resource) ?? { count: 0, denied: false };
      group.count++;
      reading.set(resource, group);
      try {
        const scope = scopeKey(organizationId, domain);
        const scopeEpoch = scopes.get(scope) ?? 0;
        const requestCurrent = () =>
          current(token, epoch) && (scopes.get(scope) ?? 0) === scopeEpoch;
        const assertCurrent = (denied = false) => {
          init.signal?.throwIfAborted();
          if (!requestCurrent() || (group.denied && !denied))
            throw new TypeError("Workspace cache request invalidated.");
        };
        const started = performance.now();
        const cold = !stores.size;
        metrics.reads++;
        const lookup = backgroundStore(async () => {
          if (!requestCurrent()) return;
          const database = await store(token);
          const entry = await database.get(key);
          if (!entry) return;
          if (valid(entry)) return entry;
          await database.remove(key);
        });
        // A slow worker may still finish and serve later pages. The current page
        // can always use an unconditional request instead of waiting for it.
        const outcome = await settleWithin(lookup, 250);
        const cached = outcome === "settled" ? await lookup : undefined;
        if (outcome === "timed-out") {
          metrics.timeouts++;
          // Avoid repeating a cold-start timeout and full transfer on each return from tray.
          if (cold && requestCurrent()) slowStart = true;
        }
        metrics.lookupMs += Math.round(performance.now() - started);
        assertCurrent(true);
        if (enabled && !paused) headers.set(workspaceCacheHeader, "1");
        if (cached) headers.set("if-none-match", cached.etag);
        let response = await upstream(value, request);
        if (response.status === 304) {
          assertCurrent();
          if (cached && response.headers.get("etag") === cached.etag) {
            metrics.validated++;
            metrics.decodedBytesReused += Buffer.byteLength(cached.body);
            const responseHeaders = new Headers(response.headers);
            responseHeaders.delete("content-length");
            responseHeaders.delete("content-encoding");
            responseHeaders.set("content-type", "application/json");
            return new Response(cached.body, { status: 200, headers: responseHeaders });
          }
          headers.delete("if-none-match");
          response = await upstream(value, request);
        }
        if ([401, 403, 404].includes(response.status)) {
          assertCurrent(true);
          group.denied = true;
          if (reading.get(resource) === group) reading.delete(resource);
          void backgroundStore(async () => {
            if (requestCurrent()) await (await store(token)).remove(key);
          });
          return response;
        }
        assertCurrent();
        // Bound the number of two-MiB response copies held behind a busy worker.
        const canWrite = enabled && !paused && pendingWrites < 4;
        if (
          canWrite &&
          response.status === 200 &&
          response.headers.get("content-type")?.includes("application/json")
        ) {
          const etag = response.headers.get("etag");
          if (etag && /^"[a-f0-9]{64}"$/.test(etag)) {
            // Validate the actual UTF-8 bytes, not just the decoded JSON.
            // Reserve before cloning. Several upstream streams can be open at once.
            pendingWrites++;
            const body = await readBody(response, etag).catch(() => undefined);
            pendingWrites--;
            assertCurrent();
            if (body !== undefined) {
              const entry = { etag, body };
              // Enqueue before returning: subsequent reads observe this write, but the first
              // render does not have to wait for SQLite to evict old entries and commit.
              pendingWrites++;
              void backgroundStore(async () => {
                if (!requestCurrent() || group.denied) return;
                await (await store(token)).put(key, organizationId, domain, entry);
                metrics.writes++;
              }).finally(() => pendingWrites--);
            }
          }
        }
        return response;
      } finally {
        group.count--;
        if (!group.count && reading.get(resource) === group) reading.delete(resource);
        if (hidden) scheduleIdle();
      }
    },
    async reset() {
      generation++;
      slowStart = false;
      await serial(async () => {
        paused = false;
        try {
          await closeStores();
        } finally {
          const files = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return [];
            throw error;
          });
          await Promise.all(
            files
              .filter((file) =>
                /^workspace-cache-[a-f0-9]{64}\.sqlite(?:-wal|-shm|-journal)?$/.test(file),
              )
              .map((file) => rm(join(directory, file), { force: true })),
          );
        }
      });
    },
    async clear(organizationId: string, domain?: CacheDomain) {
      for (const target of domain ? [domain] : cacheDomains) {
        const scope = scopeKey(organizationId, target);
        scopes.set(scope, (scopes.get(scope) ?? 0) + 1);
      }
      const token = cookie();
      const epoch = generation;
      await serial(async () => {
        if (!token || !current(token, epoch)) return;
        await (await store(token)).clear(organizationId, domain);
        paused = false;
      });
    },
    async stats(organizationId: string) {
      const token = cookie();
      const epoch = generation;
      const unavailable = { messaging: 0, projects: 0, available: false };
      return serial(async () => {
        if (!enabled || !token || !current(token, epoch)) return unavailable;
        const counts = await (await store(token)).stats(organizationId);
        paused = false;
        return current(token, epoch) ? { ...counts, available: true } : unavailable;
      }).catch(() => unavailable);
    },
    async close() {
      closed = true;
      generation++;
      await serial(closeStores);
    },
  };
}
