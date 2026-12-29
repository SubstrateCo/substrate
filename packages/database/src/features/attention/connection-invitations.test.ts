import { user } from "../../core/authentication/schema";
import { connectionInvitations } from "../../core/connections/schema";
import { setupDatabase } from "../../testing/database/database";
import { accountAttentionKeys } from "./summary";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("attention and Focus keep an invitation bound to the recipient after an email change", async () => {
  const id = crypto.randomUUID();
  await f.db.insert(connectionInvitations).values({
    id,
    organizationId: f.orgB,
    inviterId: "outsider",
    email: "alice@example.com",
    recipientUserId: "alice",
    expiresAt: new Date(Date.now() + 86_400_000),
  });
  await f.db.update(user).set({ email: "new-alice@example.com" }).where(eq(user.id, "alice"));

  const focus = await (await f.forSession("alice")).focus.list();
  expect(focus.invitations.map((row) => row.id)).toEqual([id]);
  expect([...(await accountAttentionKeys(f.db, "alice"))]).toEqual([
    { organizationId: f.orgA, key: `sharing:${id}` },
  ]);
});

test("attention and Focus use email only for unbound invitations and retain workspace targeting", async () => {
  const invitation = {
    organizationId: f.orgB,
    inviterId: "outsider",
    email: "alice@example.com",
    expiresAt: new Date(Date.now() + 86_400_000),
  };
  const emailId = crypto.randomUUID();
  const workspaceId = crypto.randomUUID();
  await f.db.insert(connectionInvitations).values([
    { ...invitation, id: crypto.randomUUID(), recipientUserId: "bob" },
    { ...invitation, id: emailId },
    {
      ...invitation,
      id: workspaceId,
      recipientUserId: "bob",
      email: "bob@example.com",
      targetOrganizationId: f.orgA,
    },
  ]);

  const expected = [emailId, workspaceId].sort();
  const focus = await (await f.forSession("alice")).focus.list();
  expect(focus.invitations.map((row) => row.id).toSorted()).toEqual(expected);
  expect(
    (await accountAttentionKeys(f.db, "alice")).toSorted((a, b) => a.key.localeCompare(b.key)),
  ).toEqual(expected.map((id) => ({ organizationId: f.orgA, key: `sharing:${id}` })));
});
