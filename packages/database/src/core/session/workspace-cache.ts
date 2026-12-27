import type { DatabaseExecutor } from "../executor";
import type { SessionIdentity } from "./identity";
import { workspaceContext, type ResolvedWorkspace } from "./workspace";

const sweepSize = 5000;

export function createWorkspaceCache(
  db: DatabaseExecutor,
  ttlMs: number,
  now: () => number = Date.now,
  maxEntries = sweepSize,
) {
  const entries = new Map<
    string,
    {
      userId: string;
      organizationId: string;
      until: number;
      resolved: Promise<ResolvedWorkspace>;
    }
  >();
  return {
    resolve(identity: SessionIdentity) {
      if (ttlMs <= 0 || identity.actorEntityId) return workspaceContext(db, identity);
      const key = JSON.stringify([identity.userId, identity.organizationId]);
      const at = now();
      const kept = entries.get(key);
      if (kept && kept.until > at) return kept.resolved;
      if (kept) entries.delete(key);
      if (entries.size >= maxEntries) {
        for (const [other, entry] of entries) if (entry.until <= at) entries.delete(other);
        // Bound the cache even when all entries are live.
        while (entries.size >= maxEntries) {
          const oldest = entries.keys().next().value;
          if (oldest === undefined) break;
          entries.delete(oldest);
        }
      }
      const entry = {
        userId: identity.userId,
        organizationId: identity.organizationId,
        until: at + ttlMs,
        resolved: workspaceContext(db, identity),
      };
      entries.set(key, entry);
      entry.resolved.catch(() => {
        if (entries.get(key) === entry) entries.delete(key);
      });
      return entry.resolved;
    },
    forget(filter?: { userId?: string; organizationId?: string }) {
      if (!filter) return entries.clear();
      for (const [key, entry] of entries)
        if (
          (filter.userId === undefined || entry.userId === filter.userId) &&
          (filter.organizationId === undefined || entry.organizationId === filter.organizationId)
        )
          entries.delete(key);
    },
  };
}
