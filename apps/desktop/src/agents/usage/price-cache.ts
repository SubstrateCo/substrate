import { parsePrices, selectPrices, type PriceCatalog } from "./pricing.ts";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";

const dayMs = 24 * 60 * 60_000;
const retryMs = 5 * 60_000;
const rate = z.number().nonnegative();
const cachedPrices = z.object({
  fetchedAt: z.number().nonnegative().optional(),
  etag: z.string().min(1).optional(),
  ids: z.array(z.string().min(1)),
  prices: z.array(
    z.tuple([
      z.string().regex(/^[^/]+\/.+$/),
      z.object({
        input: rate,
        output: rate,
        read: rate.optional(),
        write: rate.optional(),
      }),
    ]),
  ),
});

/** Public prices are shared across accounts. No authenticated transport belongs here. */
export function createUsagePriceCache(options: {
  directory: string;
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => number;
}) {
  const path = join(options.directory, "models-dev.json");
  const now = options.now ?? Date.now;
  const fetchPublic = options.fetch ?? fetch;
  let catalog: PriceCatalog | undefined;
  const needed = new Set<string>();
  let fetchedAt: number | undefined;
  let etag: string | undefined;
  let nextAttemptAt = 0;
  let loading: Promise<void> | undefined;
  let refreshing: Promise<void> | undefined;
  let writing = Promise.resolve();

  function persist() {
    const data = JSON.stringify({
      fetchedAt,
      etag,
      ids: [...needed],
      prices: [...(catalog ?? [])],
    });
    // A refresh must not overwrite IDs added while its disk write was pending.
    writing = writing
      .then(async () => {
        await mkdir(options.directory, { recursive: true });
        await writeFile(`${path}.tmp`, data);
        await rename(`${path}.tmp`, path);
      })
      .catch(() => {
        // Disk failures must not prevent local usage from opening.
      });
    return writing;
  }

  async function load() {
    try {
      const cached = cachedPrices.parse(JSON.parse(await readFile(path, "utf8")));
      for (const id of cached.ids) needed.add(id);
      catalog = selectPrices(new Map(cached.prices), needed);
      fetchedAt = cached.fetchedAt;
      etag = cached.etag;
      if (fetchedAt !== undefined && fetchedAt <= now()) nextAttemptAt = fetchedAt + dayMs;
    } catch {
      // Missing or invalid disk data leaves the bundled prices in use.
    }
  }

  function refresh() {
    if (refreshing) return refreshing;
    if (now() < nextAttemptAt) return Promise.resolve();
    nextAttemptAt = now() + retryMs;
    refreshing = (async () => {
      try {
        const init: RequestInit = {
          method: "GET",
          credentials: "omit",
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
        };
        if (etag) init.headers = { "If-None-Match": etag };
        const response = await fetchPublic("https://models.dev/api.json", init);
        if (response.status === 304) {
          if (fetchedAt === undefined) throw new Error("Public model prices have no cached data.");
        } else {
          if (!response.ok) throw new Error("Public model prices unavailable.");
          const data: unknown = await response.json();
          const parsed = parsePrices(data);
          if (!parsed.size) throw new Error("Public model prices are empty.");
          catalog = selectPrices(parsed, needed);
          etag = response.headers.get("etag") || undefined;
        }
        fetchedAt = now();
        nextAttemptAt = fetchedAt + dayMs;
        await persist();
      } catch {
        // Keep the last good catalog, including when refresh or persistence fails.
      }
    })().finally(() => {
      refreshing = undefined;
    });
    return refreshing;
  }

  return {
    async read(ids: readonly string[]): Promise<PriceCatalog | undefined> {
      if (!ids.length) return undefined;
      await (loading ??= load());
      let changed = false;
      for (const id of ids) {
        if (needed.has(id)) continue;
        needed.add(id);
        changed = true;
        // A 304 cannot supply models discarded from an earlier full response.
        if (etag && (!catalog || !selectPrices(catalog, [id]).size)) etag = undefined;
      }
      if (changed) await persist();
      const pending = refresh();
      if (fetchedAt === undefined) {
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([
            pending,
            new Promise<void>((resolve) => {
              timer = setTimeout(resolve, 250);
            }),
          ]);
        } finally {
          clearTimeout(timer);
        }
      }
      return catalog?.size ? catalog : undefined;
    },
  };
}
