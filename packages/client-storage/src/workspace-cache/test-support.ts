import { openWorkspaceCache } from "./store.ts";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function openTestCache() {
  const parent = join(tmpdir(), "opencode");
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, "workspace-cache-"));
  const path = join(root, "responses.sqlite");
  const store = await openWorkspaceCache(path);
  return {
    path,
    store,
    async cleanup() {
      await store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
