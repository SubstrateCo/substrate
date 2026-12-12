import type { WorkspaceCache } from "@substrate/client-storage/workspace-cache";

export type CacheMethod = keyof WorkspaceCache;
export type CacheValue = Awaited<ReturnType<WorkspaceCache[CacheMethod]>>;
export type CacheRequest = {
  [M in CacheMethod]: { id: number; method: M; args: Parameters<WorkspaceCache[M]> };
}[CacheMethod];
export type CacheReply =
  | { id: number; ok: true; value: CacheValue }
  | { id: number; ok: false; error: string };
