import { setupDatabase } from "../../testing/database/database";
import { explainAnalyze, planNodes } from "../../testing/plans";
import { recordQueries } from "../../testing/queries";
import { commit } from "../effects";
import { claimConnectionMail, finishConnectionMail } from "./mail";
import { connectionRepository } from "./repository";
import { connectionInvitations } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("a single mail claim joins at most one invitation to its organization under backlog", async () => {
  const recorded = recordQueries();
  await claimConnectionMail(recorded.db);
  await f.db.insert(connectionInvitations).values(
    Array.from({ length: 1000 }, (_, i) => ({
      organizationId: f.orgA,
      inviterId: "alice",
      email: `partner${i}@example.com`,
      expiresAt: new Date(Date.now() + 86_400_000),
    })),
  );
  const plan = await explainAnalyze(recorded.queries[0]!, recorded.parameters[0]!);
  expect(plan["Actual Rows"]).toBe(1);
  for (const node of planNodes(plan)) {
    if (/Join|Nested Loop/.test(node["Node Type"]))
      expect(node["Actual Rows"] * node["Actual Loops"]).toBeLessThanOrEqual(1);
  }
  const [leased] = await f.db
    .select()
    .from(connectionInvitations)
    .where(eq(connectionInvitations.deliveryAttempts, 1));
  expect(leased?.organizationId).toBe(f.orgA);
});

test("concurrent claims lease once and abandoned mail can be reclaimed", async () => {
  const repository = connectionRepository(f.db, { userId: "alice", organizationId: f.orgA });
  const invite = await repository.invite("outside@example.com");
  const claims = await Promise.all([claimConnectionMail(f.db), claimConnectionMail(f.db)]);
  expect(claims.filter(Boolean)).toMatchObject([{ id: invite.id, attempt: 1 }]);
  await f.db.update(connectionInvitations).set({ nextDeliveryAt: new Date(0) });
  expect(await claimConnectionMail(f.db)).toMatchObject({ id: invite.id, attempt: 2 });
  await finishConnectionMail(f.db, invite.id, 2, true);
  const [delivered] = await f.db.select().from(connectionInvitations);
  expect(delivered!.deliveredAt).toBeInstanceOf(Date);
  const duplicate = await commit(f.db, (tx) => finishConnectionMail(tx, invite.id, 2, false));
  expect(duplicate.hints).toEqual([]);
  expect(await f.db.select().from(connectionInvitations)).toEqual([delivered!]);
});

test("settlement ignores an invitation that now needs admin approval", async () => {
  const repository = connectionRepository(f.db, { userId: "alice", organizationId: f.orgA });
  const invite = await repository.invite("outside@example.com");
  await claimConnectionMail(f.db);
  await f.db
    .update(connectionInvitations)
    .set({ recipientUserId: "outsider", targetOrganizationId: f.orgB });
  const settled = await commit(f.db, (tx) => finishConnectionMail(tx, invite.id, 1, true));
  expect(settled.hints).toEqual([]);
  expect((await f.db.select().from(connectionInvitations))[0]!.deliveredAt).toBeNull();
});

test("a final failure announces exhaustion without scheduling another delivery", async () => {
  const repository = connectionRepository(f.db, { userId: "alice", organizationId: f.orgA });
  const invite = await repository.invite("outside@example.com");
  await f.db.update(connectionInvitations).set({ deliveryAttempts: 4 });
  expect(await claimConnectionMail(f.db)).toMatchObject({ attempt: 5 });
  const [claimed] = await f.db.select().from(connectionInvitations);
  const settled = await commit(f.db, (tx) => finishConnectionMail(tx, invite.id, 5, false));
  expect(settled.hints.length).toBeGreaterThan(0);
  expect(settled.result).toBeNull();
  expect(await f.db.select().from(connectionInvitations)).toEqual([claimed!]);
  await f.db.update(connectionInvitations).set({ nextDeliveryAt: new Date(0) });
  expect(await claimConnectionMail(f.db)).toBeNull();
});

test("connection email is leased, retried, and never sent after revocation; stale finishes do not change it", async () => {
  const repository = connectionRepository(f.db, { userId: "alice", organizationId: f.orgA });
  const invite = await repository.invite("outside@example.com");
  const first = await claimConnectionMail(f.db);
  expect(first).toMatchObject({
    id: invite.id,
    email: "outside@example.com",
    organizationName: "A",
    connection: true,
    attempt: 1,
  });
  expect(await claimConnectionMail(f.db)).toBeNull();
  await finishConnectionMail(f.db, invite.id, 1, false);
  expect(await claimConnectionMail(f.db)).toBeNull();
  await f.db
    .update(connectionInvitations)
    .set({ nextDeliveryAt: new Date(0) })
    .where(eq(connectionInvitations.id, invite.id));
  expect(await claimConnectionMail(f.db)).toMatchObject({ id: invite.id, attempt: 2 });
  await finishConnectionMail(f.db, invite.id, 1, true);
  expect((await f.db.select().from(connectionInvitations))[0]!.deliveredAt).toBeNull();
  await repository.revoke(invite.id);
  await finishConnectionMail(f.db, invite.id, 2, true);
  expect((await f.db.select().from(connectionInvitations))[0]!.deliveredAt).toBeNull();
  expect(await claimConnectionMail(f.db)).toBeNull();
});
