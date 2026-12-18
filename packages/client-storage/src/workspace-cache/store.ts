import { cacheDomains, type CacheDomain } from "@substrate/contracts/workspace-cache";

import { openLocalDatabase, type LocalTransaction } from "../database.ts";
import { workspaceResponses } from "../schema/workspace-cache.ts";
import { eq, getTableColumns, sql } from "drizzle-orm";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";

function boundedText(max: number) {
  return z
    .string()
    .min(1)
    .refine((value) => Buffer.byteLength(value) <= max && !value.includes("\0"));
}

const cacheKey = boundedText(4096);
const organization = boundedText(256);
const cacheDomain = z.enum(cacheDomains);
const cacheValue = z.object({ etag: boundedText(1024), body: z.string() });
type Value = z.infer<typeof cacheValue>;

export interface WorkspaceCache {
  get(key: string): Promise<Value | undefined>;
  put(key: string, organizationId: string, domain: CacheDomain, value: Value): Promise<void>;
  remove(key: string): Promise<void>;
  clear(organizationId?: string, domain?: CacheDomain): Promise<void>;
  stats(organizationId: string): Promise<{ messaging: number; projects: number }>;
  close(): Promise<void>;
}

const orgLimit = 32 * 1024 * 1024;
const accountLimit = 128 * 1024 * 1024;
const ttl = 24 * 60 * 60 * 1000;
const sourceMigrations = fileURLToPath(
  new URL("../../workspace-cache-migrations/", import.meta.url),
);
const migrations = existsSync(sourceMigrations)
  ? sourceMigrations
  : fileURLToPath(new URL("./workspace-cache-migrations/", import.meta.url));

function digest(parts: readonly (string | number)[]) {
  const hash = createHash("sha256");
  // Length-prefixed streaming avoids JSON-escaping and copying multi-MiB response bodies.
  for (const part of parts) {
    const text = String(part);
    hash.update(`${Buffer.byteLength(text)}:`);
    hash.update(text);
    hash.update("\0");
  }
  return hash.digest("hex");
}

function corrupt(error: Error): boolean {
  return (
    /database disk image is malformed|file is not a database/i.test(error.message) ||
    (error.cause instanceof Error && corrupt(error.cause))
  );
}

async function checkedConnection(path: string) {
  const connection = await openLocalDatabase(path, migrations);
  try {
    const check = await connection.database.get<[string]>(sql`PRAGMA quick_check`);
    if (check[0] !== "ok") throw new Error("database disk image is malformed");
    return connection;
  } catch (error) {
    connection.close();
    throw error;
  }
}

async function connect(path: string) {
  // Only corruption permits disposal. Permissions, busy databases and disk errors must surface.
  try {
    return await checkedConnection(path);
  } catch (error) {
    if (!(error instanceof Error) || !corrupt(error) || path === ":memory:") throw error;
    for (const suffix of ["", "-wal", "-shm"]) await rm(path + suffix, { force: true });
    return checkedConnection(path);
  }
}

export async function openWorkspaceCache(path: string): Promise<WorkspaceCache> {
  const connection = await connect(path);
  const { database } = connection;
  try {
    await database.run(sql`PRAGMA busy_timeout = 1000`);
    await database.run(sql`PRAGMA journal_size_limit = 1048576`);
    await database.run(sql`PRAGMA wal_autocheckpoint = 256`);
    // Bound the physical database as well as live entries. Freed pages are reused.
    await database.run(sql`PRAGMA max_page_count = 40960`);
  } catch (error) {
    connection.close();
    throw error;
  }
  let closed = false;
  let closing: Promise<void> | undefined;
  let tail: Promise<unknown> = Promise.resolve();
  let countersValid = false;
  let accountBytes = 0;
  let latestAccess = 0;
  const orgBytes = new Map<string, number>();

  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    if (closed) return Promise.reject(new Error("Workspace cache is closed"));
    const result = tail.then(operation);
    tail = result.catch(() => undefined);
    return result;
  }
  function run<T>(operation: (tx: LocalTransaction) => Promise<T>): Promise<T> {
    return enqueue(() =>
      database.transaction(operation).catch((error) => {
        countersValid = false;
        throw error;
      }),
    );
  }
  async function syncCounters(exec: Pick<typeof database, "all" | "get">) {
    const rows = await exec.all<[string, number]>(sql`
      SELECT organization_id, COALESCE(SUM(bytes), 0) AS total
      FROM workspace_responses GROUP BY organization_id`);
    const [maxAccess] = await exec.get<[number]>(sql`
      SELECT COALESCE(MAX(accessed), 0) AS latest FROM workspace_responses`);
    orgBytes.clear();
    accountBytes = 0;
    for (const [orgId, total] of rows) {
      orgBytes.set(orgId, total);
      accountBytes += total;
    }
    latestAccess = maxAccess ?? 0;
    countersValid = true;
  }
  function adjustBytes(organizationId: string, delta: number) {
    if (!countersValid || delta === 0) return;
    const next = (orgBytes.get(organizationId) ?? 0) + delta;
    if (next <= 0) orgBytes.delete(organizationId);
    else orgBytes.set(organizationId, next);
    accountBytes = Math.max(0, accountBytes + delta);
  }
  async function expire(tx: LocalTransaction) {
    const now = Date.now();
    const expired = await tx.get(sql`
      SELECT 1 FROM workspace_responses WHERE expires_at <= ${now} LIMIT 1`);
    if (expired) {
      await tx.run(sql`DELETE FROM workspace_responses WHERE expires_at <= ${now}`);
      countersValid = false;
    }
  }
  async function evict(tx: LocalTransaction, organizationId?: string) {
    const scope = organizationId === undefined ? sql`1` : sql`organization_id = ${organizationId}`;
    const limit = organizationId === undefined ? accountLimit : orgLimit;
    await tx.run(sql`
      DELETE FROM workspace_responses WHERE key IN (
        SELECT key FROM (
          SELECT key, SUM(bytes) OVER (ORDER BY accessed DESC, key DESC) AS retained
          FROM workspace_responses WHERE ${scope}
        ) WHERE retained > ${limit}
      )`);
    countersValid = false;
  }
  return {
    get(key) {
      return enqueue(async () => {
        cacheKey.parse(key);
        const row = await database
          .select(getTableColumns(workspaceResponses))
          .from(workspaceResponses)
          .where(eq(workspaceResponses.key, key))
          .get();
        if (!row) return undefined;
        const parts = [
          row.key,
          row.organizationId,
          row.domain,
          row.etag,
          row.body,
          row.bytes,
          row.expiresAt,
        ];
        if (row.expiresAt <= Date.now() || row.digest !== digest(parts)) {
          await database.run(sql`DELETE FROM workspace_responses WHERE key = ${key}`);
          countersValid = false;
          return undefined;
        }
        if (!countersValid) {
          const [maxAccess] = await database.get<[number]>(sql`
            SELECT COALESCE(MAX(accessed), 0) AS latest FROM workspace_responses`);
          latestAccess = maxAccess ?? 0;
        }
        if (row.accessed < latestAccess) {
          const next = ++latestAccess;
          await database.run(sql`UPDATE workspace_responses SET accessed =
            ${next} WHERE key = ${key}`);
        } else if (row.accessed > latestAccess) {
          latestAccess = row.accessed;
        }
        return { etag: row.etag, body: row.body };
      });
    },
    put(key, organizationId, domain, input) {
      return run(async (tx) => {
        cacheKey.parse(key);
        organization.parse(organizationId);
        cacheDomain.parse(domain);
        const value = cacheValue.parse(input);
        const bytes =
          Buffer.byteLength(key) +
          Buffer.byteLength(organizationId) +
          Buffer.byteLength(domain) +
          Buffer.byteLength(value.etag) +
          Buffer.byteLength(value.body) +
          128;
        await expire(tx);
        if (!countersValid) await syncCounters(tx);
        const existing = await tx.get<[string, number] | undefined>(sql`
          SELECT organization_id, bytes FROM workspace_responses WHERE key = ${key}`);
        if (bytes > orgLimit) {
          await tx.run(sql`DELETE FROM workspace_responses WHERE key = ${key}`);
          if (existing) adjustBytes(existing[0], -existing[1]);
          return;
        }
        const expiresAt = Date.now() + ttl;
        const checksum = digest([
          key,
          organizationId,
          domain,
          value.etag,
          value.body,
          bytes,
          expiresAt,
        ]);
        const accessed = ++latestAccess;
        await tx.run(sql`INSERT OR REPLACE INTO workspace_responses
          (key, organization_id, domain, etag, body, digest, bytes, expires_at, accessed)
          VALUES (${key}, ${organizationId}, ${domain}, ${value.etag}, ${value.body},
            ${checksum}, ${bytes}, ${expiresAt}, ${accessed})`);
        if (existing) adjustBytes(existing[0], -existing[1]);
        adjustBytes(organizationId, bytes);
        const organizationBytes = orgBytes.get(organizationId) ?? 0;
        if (organizationBytes > orgLimit) await evict(tx, organizationId);
        if (accountBytes > accountLimit) {
          if (!countersValid) await syncCounters(tx);
          if (accountBytes > accountLimit) await evict(tx);
        }
      });
    },
    remove(key) {
      return run(async (tx) => {
        cacheKey.parse(key);
        const existing = await tx.get<[string, number] | undefined>(sql`
          SELECT organization_id, bytes FROM workspace_responses WHERE key = ${key}`);
        if (!existing) return;
        await tx.run(sql`DELETE FROM workspace_responses WHERE key = ${key}`);
        adjustBytes(existing[0], -existing[1]);
      });
    },
    clear(organizationId, domain) {
      return run(async (tx) => {
        if (organizationId !== undefined) organization.parse(organizationId);
        if (domain !== undefined) cacheDomain.parse(domain);
        const org =
          organizationId === undefined ? sql`1` : sql`organization_id = ${organizationId}`;
        const area = domain === undefined ? sql`1` : sql`domain = ${domain}`;
        await tx.run(sql`DELETE FROM workspace_responses WHERE ${org} AND ${area}`);
        countersValid = false;
      });
    },
    stats(organizationId) {
      return run(async (tx) => {
        organization.parse(organizationId);
        await expire(tx);
        const rows = await tx
          .select({
            domain: workspaceResponses.domain,
            bytes: sql<number>`SUM(${workspaceResponses.bytes})`,
          })
          .from(workspaceResponses)
          .where(eq(workspaceResponses.organizationId, organizationId))
          .groupBy(workspaceResponses.domain);
        const result = { messaging: 0, projects: 0 };
        for (const row of rows) result[row.domain] = row.bytes;
        return result;
      });
    },
    close() {
      if (closing) return closing;
      closed = true;
      closing = tail.then(() => connection.close());
      return closing;
    },
  };
}
