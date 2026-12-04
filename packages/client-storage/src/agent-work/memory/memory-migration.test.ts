import { openLocalDatabase } from "../../database.ts";
import { AgentWorkStore } from "../store.ts";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("memory provenance upgrade preserves existing origins and private flags", async () => {
  const root = await mkdtemp(join(tmpdir(), "memory-upgrade-"));
  try {
    const before = join(root, "before");
    await cp(fileURLToPath(new URL("../../../migrations/", import.meta.url)), before, {
      recursive: true,
    });
    const journalPath = join(before, "meta", "_journal.json");
    const journal = JSON.parse(await readFile(journalPath, "utf8"));
    journal.entries = journal.entries.filter((entry: { idx: number }) => entry.idx <= 8);
    await writeFile(journalPath, JSON.stringify(journal));
    const path = join(root, "agent-work.sqlite");
    const old = await openLocalDatabase(path, before);
    try {
      await old.database.run(sql`INSERT INTO memories
        (id, organization_id, user_agent_id, scope_key, scope_kind, text,
         origin_turn_id, origin_conversation_id, origin_thread_id, origin_private,
         created_at, updated_at)
        VALUES
        ('private', 'org', 'agent', 'profile', 'profile', 'Private preference.',
         'source-turn', 'source-conversation', 'source-thread', 1, 1, 2),
        ('owner', 'org', 'agent', 'profile', 'profile', 'Owner note.',
         NULL, NULL, NULL, 0, 3, 4)`);
    } finally {
      old.close();
    }
    const store = await AgentWorkStore.open(path);
    try {
      const entries = await store.memories.list("org", "agent");
      expect(entries[0]).toMatchObject({
        text: "Private preference.",
        originPrivate: true,
        sources: [
          {
            memoryId: null,
            turnId: "source-turn",
            conversationId: "source-conversation",
            threadId: "source-thread",
            private: true,
          },
        ],
      });
      expect(entries[1]).toMatchObject({ text: "Owner note.", originPrivate: false, sources: [] });
    } finally {
      store.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
