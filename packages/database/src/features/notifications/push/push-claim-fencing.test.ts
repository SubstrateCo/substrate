import { session } from "../../../core/authentication/schema";
import { createRepositories } from "../../../repositories";
import { agentRequests } from "../../../schema";
import { ownedAgent } from "../../../testing/agent-work/agents";
import { requestRow } from "../../../testing/agent-work/attention";
import { setupDatabase } from "../../../testing/database/database";
import { notifications } from "../schema";
import { queueAgentPushes } from "./agent-pushes";
import { createPushDeliveryRepository } from "./delivery-repository";
import { claimPushes, deferDesktopMessage, finishPush, loadPushDelivery } from "./push";
import { agentPushes } from "./push.schema";
import { expect, test } from "bun:test";
import { eq, sql } from "drizzle-orm";
import { Effect } from "effect";

const f = setupDatabase();
const webURL = "https://app.example.com/";

async function claim(kind: "notification" | "agent") {
  await f.db.insert(session).values({
    id: "push-owner-session",
    userId: "bob",
    token: "push-owner-token",
    expiresAt: new Date(Date.now() + 60_000),
  });
  const { push } = await createRepositories(f.db).forOwnerSession({ userId: "bob" });
  await push.save("push-owner-session", {
    endpoint: "https://fcm.googleapis.com/fcm/send/claim-fencing",
    keys: { p256dh: "BPublicKey", auth: "secret" },
  });
  if (kind === "agent") {
    const agent = await ownedAgent(f, "bob");
    await f.db.insert(agentRequests).values(requestRow(agent, "claim-fencing"));
    await queueAgentPushes(f.db, ["bob"]);
  } else {
    const alice = f.messaging("alice");
    const dm = await alice.createConversation({ kind: "dm", emails: ["bob@example.com"] });
    await alice.sendMessage(dm.id, "Ready to ship");
  }
  const claimed = (await claimPushes(f.db)).find((row) => row.kind === kind)!;
  expect(await loadPushDelivery(f.db, claimed, webURL)).toMatchObject({
    payload: { id: claimed.id },
  });
  return claimed;
}

for (const kind of ["notification", "agent"] as const) {
  for (const lost of ["reclaimed", "replaced lease", "expired", "finished", "deleted"] as const) {
    test(`${kind} delivery rejects a ${lost} claim`, async () => {
      let claimed = await claim(kind);
      const table = kind === "agent" ? agentPushes : notifications;
      if (lost === "deleted") {
        await f.db.delete(table).where(eq(table.id, claimed.id));
      } else if (lost === "finished") {
        await finishPush(f.db, claimed, false);
      } else {
        const [row] = await f.db
          .update(table)
          .set(
            lost === "reclaimed"
              ? { pushAttempts: claimed.attempt + 1 }
              : {
                  pushDueAt:
                    lost === "expired"
                      ? sql`now() - interval '1 second'`
                      : sql`${table.pushDueAt} + interval '1 second'`,
                },
          )
          .where(eq(table.id, claimed.id))
          .returning({ leaseUntil: sql<string>`${table.pushDueAt}::text` });
        if (lost === "expired") claimed = { ...claimed, leaseUntil: row!.leaseUntil };
      }
      expect(await loadPushDelivery(f.db, claimed, webURL)).toBeNull();
    });
  }
}

test("desktop deferral cannot fall back to sending a claim canceled during presence lookup", async () => {
  const claimed = await claim("notification");
  const repository = createPushDeliveryRepository(f.db, webURL, async () => {
    await finishPush(f.db, claimed, false);
    return true;
  });
  expect(await Effect.runPromise(repository.load(claimed))).toBeNull();
});

test("desktop deferral rejects an expired lease even within the creation grace period", async () => {
  const claimed = await claim("notification");
  const [expired] = await f.db
    .update(notifications)
    .set({ pushDueAt: sql`now() - interval '1 second'` })
    .where(eq(notifications.id, claimed.id))
    .returning({ leaseUntil: sql<string>`${notifications.pushDueAt}::text` });
  expect(
    await deferDesktopMessage(f.db, { ...claimed, leaseUntil: expired!.leaseUntil }),
  ).toBeUndefined();
  const [row] = await f.db
    .select({ attempts: notifications.pushAttempts })
    .from(notifications)
    .where(eq(notifications.id, claimed.id));
  expect(row!.attempts).toBe(1);
});
