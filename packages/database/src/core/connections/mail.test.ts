import { setupDatabase } from "../../testing/database/database";
import { claimConnectionMail, finishConnectionMail } from "./mail";
import { connectionRepository } from "./repository";
import { connectionInvitations } from "./schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("connection email is leased, retried, and never sent after revocation; stale finishes do not change it", async () => {
  await f.verifyEmails();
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
