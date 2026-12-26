import { AgentWorkStore } from "./store.ts";
import type { NewTurnRun } from "./turns/turn-runs.ts";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function openTestStore() {
  await mkdir(join(tmpdir(), "opencode"), { recursive: true });
  const root = await mkdtemp(join(tmpdir(), "opencode", "agent-work-store-"));
  const path = join(root, "agent-work.sqlite");
  const statements: string[] = [];
  const store = await AgentWorkStore.open(path, undefined, (query) => statements.push(query));
  return {
    store,
    path,
    /** The statements an operation runs, BEGIN and COMMIT included. */
    measure: async <T>(operation: () => Promise<T>) => {
      statements.length = 0;
      const result = await operation();
      return { result, statements: [...statements] };
    },
    async cleanup() {
      store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export function turnRun(overrides: Partial<NewTurnRun> = {}): NewTurnRun {
  return {
    turnId: crypto.randomUUID(),
    attempt: 1,
    sessionId: crypto.randomUUID(),
    userAgentId: "agent-1",
    epoch: 0,
    envelope: "<turn></turn>",
    prefixHash: "hash",
    memoryCursor: null,
    ...overrides,
  };
}
