import { sessionKeys } from "@substrate/contracts/agent-work";

import { agentSessions, agentSubscriptions } from "../../../../schema";
import { finishInput, hostFixture } from "../../../../testing/agent-work/host";
import { conversationSubscriptionFixture } from "../../../../testing/agent-work/subscriptions";
import { setupDatabase } from "../../../../testing/database/database";
import { recordQueries } from "../../../../testing/queries";
import { admitSubscriptionMatches } from "../../subscriptions/events/match";
import { finishHeldTurn, startTurn } from "../lifecycle/lifecycle";
import { steerTurn } from "../steering/steer";
import { probeHost } from "./reconcile";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("an idle epoch marker costs no turns or scheduled wakeups until its own work is ready", async () => {
  const x = await hostFixture(f);
  const session = await x.session({ kind: "dm", key: sessionKeys.dm(crypto.randomUUID()) });
  const epoch = await x.item(session, { source: "epoch", fromEpoch: 0 });
  const now = new Date();

  // Work budget: a pending context change alone starts zero model turns.
  expect(await x.claim({}, now)).toEqual([]);
  const probe = recordQueries();
  expect(await probeHost(probe.db, x.identity, now)).toEqual({
    work: false,
    nextAvailableAt: null,
  });
  expect(probe.queries).toHaveLength(1);
  expect((await x.itemRow(epoch.id)).status).toBe("pending");

  await x.alice.sendMessage(x.dm.id, "Unrelated conversation");
  const unrelated = await x.claim();
  expect(unrelated).toHaveLength(1);
  expect(unrelated[0]!.turn.handoff).toBe(false);
  expect((await x.itemRow(epoch.id)).status).toBe("pending");

  const due = new Date(+now + 120_000);
  const work = await x.item(
    session,
    {
      source: "routine",
      routineId: crypto.randomUUID(),
      revision: 1,
      scheduledAt: due.toISOString(),
    },
    { availableAt: due },
  );
  expect(await x.claim({}, now)).toEqual([]);
  expect(await probeHost(f.db, x.identity, now)).toMatchObject({
    nextAvailableAt: due.toISOString(),
  });

  const [handoff] = await x.claim({}, due);
  expect(handoff!.turn).toMatchObject({ handoff: true, kind: "unattended" });
  expect(handoff!.items.map(({ id }) => id)).toEqual([epoch.id]);
  expect((await x.itemRow(work.id)).status).toBe("pending");
  await x.run((tx) =>
    startTurn(tx, x.identity, handoff!.turn.id, { attempt: 1, droppedItemIds: [] }, due),
  );
  await x.run((tx) => finishHeldTurn(tx, x.identity, handoff!.turn.id, finishInput("silent"), due));

  const [next] = await x.claim({}, due);
  expect(next!.turn.handoff).toBe(false);
  expect(next!.items.map(({ id }) => id)).toEqual([work.id]);
});

test("a pending epoch blocks steering, waits for the live turn, and runs only for new work", async () => {
  const x = await hostFixture(f);
  const root = await x.alice.sendMessage(x.dm.id, "First");
  const [first] = await x.claim();
  await x.run((tx) =>
    startTurn(tx, x.identity, first!.turn.id, { attempt: 1, droppedItemIds: [] }),
  );
  const session = await x.session({ kind: "dm", key: sessionKeys.dm(root.id) });
  const epoch = await x.item(session, { source: "epoch", fromEpoch: 0 });
  await x.alice.sendMessage(x.dm.id, "Next", root.id);
  const steering = await x.run((tx) =>
    steerTurn(tx, x.identity, first!.turn.id, {
      attempt: 1,
      harnessCanSteer: true,
      awaitingRequestIds: [],
    }),
  );
  expect(steering).toEqual({ items: [], waiting: true });
  expect(await x.claim()).toEqual([]);
  await x.run((tx) => finishHeldTurn(tx, x.identity, first!.turn.id, finishInput("silent")));

  const [handoff] = await x.claim();
  expect(handoff!.turn.handoff).toBe(true);
  expect(handoff!.items.map(({ id }) => id)).toEqual([epoch.id]);
  expect(
    (await x.items()).filter(
      ({ source, status }) => source === "owner_message" && status === "pending",
    ),
  ).toHaveLength(1);
});

test("an epoch marker cannot bypass a subscription's current rate limit", async () => {
  const x = await conversationSubscriptionFixture(f);
  const message = await x.post({ userId: "bob" }, "Report");
  const subscription = await x.subscribeTo();
  const now = new Date();
  await x.run((db) =>
    admitSubscriptionMatches(
      db,
      f.orgA,
      [
        {
          subscription,
          events: [{ messageId: message.id, conversationId: x.channel.id }],
        },
      ],
      now,
    ),
  );
  const [work] = await x.items();
  const [session] = await f.db
    .select()
    .from(agentSessions)
    .where(eq(agentSessions.id, work!.sessionId));
  // A handoff belongs to an already-opened epoch, whose source revision was fixed at start.
  await f.db
    .update(agentSessions)
    .set({ sourceRevision: subscription.revision })
    .where(eq(agentSessions.id, session!.id));
  const epoch = await x.item(session!, { source: "epoch", fromEpoch: 0 });
  await f.db
    .update(agentSubscriptions)
    .set({ burstFullAt: new Date(+now + 9 * 60_000) })
    .where(eq(agentSubscriptions.id, subscription.id));

  expect(await x.claim({}, new Date(+now + 10_000))).toEqual([]);
  expect((await x.itemRow(epoch.id)).status).toBe("pending");
  expect((await x.items())[0]!.availableAt).toEqual(new Date(+now + 3 * 60_000));
  const [handoff] = await x.claim({}, new Date(+now + 3 * 60_000));
  expect(handoff!.turn.handoff).toBe(true);
  expect(handoff!.items.map(({ id }) => id)).toEqual([epoch.id]);
});
