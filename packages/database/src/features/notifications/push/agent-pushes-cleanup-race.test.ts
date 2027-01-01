import { session } from "../../../core/authentication/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { agentRequests } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { requestRow } from "../../../testing/agent-work/attention";
import { setupDatabase } from "../../../testing/database/database";
import { deleteSettledAgentPushes, queueAgentPushes } from "./agent-pushes";
import { claimPushes, finishPush } from "./push";
import { agentPushes, pushSubscriptions } from "./push.schema";
import { expect, test } from "bun:test";
import { sql, type SQL } from "drizzle-orm";

const f = setupDatabase();

test.each(["new", "pending"] as const)(
  "cleanup keeps a %s push sent after its alert snapshot",
  async (kind) => {
    const agent = await ownedAgent(f);
    await f.db.insert(session).values({
      id: "cleanup-session",
      userId: "alice",
      token: "cleanup-token",
      expiresAt: new Date(Date.now() + 60_000),
    });
    await f.db.insert(pushSubscriptions).values({
      userId: "alice",
      sessionId: "cleanup-session",
      endpoint: "https://fcm.googleapis.com/fcm/send/cleanup-race",
      p256dh: "public-key",
      auth: "secret",
    });
    const requestId = crypto.randomUUID();
    const key = `request:${requestId}`;
    await f.db.insert(agentPushes).values({
      organizationId: f.orgA,
      userId: "alice",
      key: "request:resolved",
    });
    if (kind === "pending")
      await f.db.insert(agentPushes).values({
        organizationId: f.orgA,
        userId: "alice",
        key,
        pushDueAt: sql`now()`,
      });

    // Pause only the DELETE: every read and write still runs against PostgreSQL.
    const db = new Proxy(f.db, {
      get(target, property: keyof DatabaseExecutor) {
        if (property !== "delete") return target[property];
        return (table: typeof agentPushes) => ({
          where: (condition: SQL | undefined) => ({
            returning: async (fields: { id: typeof agentPushes.id }) => {
              await f.db.insert(agentRequests).values({
                ...requestRow(agent, "cleanup-race"),
                id: requestId,
              });
              expect(await queueAgentPushes(f.db, ["alice"])).toBe(kind === "new" ? 1 : 0);
              const claimed = (await claimPushes(f.db)).filter((push) => push.kind === "agent");
              expect(claimed.map((push) => push.key)).toEqual([key]);
              await finishPush(f.db, claimed[0]!, false);
              return target.delete(table).where(condition).returning(fields);
            },
          }),
        });
      },
    });

    expect(await deleteSettledAgentPushes(db)).toBe(1);
    expect(
      await f.db
        .select({ key: agentPushes.key, pushDueAt: agentPushes.pushDueAt })
        .from(agentPushes),
    ).toEqual([{ key, pushDueAt: null }]);
    expect(await queueAgentPushes(f.db, ["alice"])).toBe(0);
  },
);
