import { workspaceContext } from "../../../core/session/workspace";
import { measureDatabaseWork } from "../../../measurement";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { messagingMessages } from "../schema";
import { createMessagingRepository } from "../service";
import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";

const f = setupDatabase();

test("unread IDs return the whole backlog within one read-query budget", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, "root");
  const backlog = Array.from({ length: 4096 }, (_, index) => ({
    id: crypto.randomUUID(),
    authorOrganizationId: f.orgA,
    conversationId: dm.id,
    authorActorEntityId: f.alice,
    body: `Backlog ${index}`,
    threadId: index % 2 ? root.id : null,
  }));
  await f.db.insert(messagingMessages).values(backlog);
  await f.db.execute(sql`analyze ${messagingMessages}`);
  const scope = { userId: "bob", organizationId: f.orgA };
  const resolved = await workspaceContext(f.db, scope);
  const recorded = recordQueries();
  const reader = createMessagingRepository(recorded.db, scope, resolved);
  const measured = await measureDatabaseWork(() => reader.unreadMessageIds());
  expect(new Set(measured.result)).toEqual(new Set([root.id, ...backlog.map((row) => row.id)]));
  expect(measured.result).toHaveLength(backlog.length + 1);
  expect(measured.statements).toBe(1);
  expect(recorded.queries[0]).not.toMatch(/\b(count|array_agg)\s*\(|\border by\b|\bgroup by\b/i);
  if (process.env.READ_STATE_QUERY_PLANS) {
    for (const [index, query] of recorded.queries.entries()) {
      // SAFETY: These parameters were recorded with this exact Drizzle query.
      const plan = await f.db.$client.unsafe(
        `explain (analyze, buffers, format json) ${query}`,
        recorded.parameters[index] as never[],
      );
      console.log(JSON.stringify({ index, plan }));
    }
    console.log(
      JSON.stringify({ statements: measured.statements, durationMs: measured.durationMs }),
    );
  }
});
