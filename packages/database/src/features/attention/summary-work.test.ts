import { measureDatabaseWork } from "../../measurement";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries } from "../../testing/queries";
import { messagingMessages } from "../messaging/schema";
import { accountAttention } from "./summary";
import { expect, test } from "bun:test";

const f = setupDatabase();

test("account attention counts a large unread backlog without transferring its keys", async () => {
  await f.verifyEmails();
  const alice = f.messaging("alice");
  const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
  const root = await alice.sendMessage(dm.id, `@[person:${f.bob}] Review`);
  await f.db.insert(messagingMessages).values(
    Array.from({ length: 4096 }, (_, index) => ({
      authorOrganizationId: f.orgA,
      conversationId: dm.id,
      authorActorEntityId: f.alice,
      body: `Backlog ${index}`,
      threadId: index % 2 ? root.id : null,
    })),
  );
  const recorded = recordQueries();
  const measured = await measureDatabaseWork(() => accountAttention(recorded.db, "bob"));
  expect(measured.result).toEqual({
    count: 4097,
    organizations: [{ organizationId: f.orgA, count: 4097 }],
  });
  let rows = 0;
  // Replay the exact read statements outside the measurement to count transferred rows.
  for (const [index, query] of recorded.queries.entries()) {
    // SAFETY: These parameters were recorded with this exact Drizzle read query.
    rows += (await f.db.$client.unsafe(query, recorded.parameters[index] as never[])).length;
  }
  console.log(JSON.stringify({ attention: { statements: measured.statements, rows } }));
  expect(measured.statements).toBe(recorded.queries.length);
  expect(measured.statements).toBeLessThanOrEqual(7);
  expect(rows).toBeLessThanOrEqual(4);
});
