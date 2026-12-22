import { member } from "../../core/organizations/schema";
import { PermissionRequiredError } from "../../errors";
import { ownedAgent } from "../../testing/agent-work/agents";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test("only current owners and admins export contacts and companies", async () => {
  await f.verifyEmails();
  const owner = await f.forSession("alice");
  const bob = await f.forSession("bob");
  await owner.contactRecords.requireExportAccess();
  expect(await rejection(bob.contactRecords.requireExportAccess())).toBeInstanceOf(
    PermissionRequiredError,
  );
  await f.db.update(member).set({ role: "member,admin" }).where(eq(member.id, "bob-a"));
  await bob.contactRecords.requireExportAccess();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "bob-a"));
  expect(await rejection(bob.contactRecords.requireExportAccess())).toBeInstanceOf(
    PermissionRequiredError,
  );
});

test("delegated export follows the owner's current admin role, not agent identity", async () => {
  const alice = await ownedAgent(f, "alice", "Export assistant");
  const bob = await ownedAgent(f, "bob", "Member assistant");
  await f.forActor(alice.actorId).contactRecords.requireExportAccess();
  const delegated = f.forActor(bob.actorId).contactRecords;
  expect(await rejection(delegated.requireExportAccess())).toBeInstanceOf(PermissionRequiredError);
  await f.db.update(member).set({ role: "admin" }).where(eq(member.id, "bob-a"));
  await delegated.requireExportAccess();
  await f.db.update(member).set({ role: "member" }).where(eq(member.id, "bob-a"));
  expect(await rejection(delegated.requireExportAccess())).toBeInstanceOf(PermissionRequiredError);
});
