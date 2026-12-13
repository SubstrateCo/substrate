import { resolveReceiver } from "../../features/realtime/audience";
import { createRepositories } from "../../repositories";
import { agentWorkItems, organization } from "../../schema";
import { agentWorkFixture } from "../../testing/agent-work/agent-work";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { BillingRequiredError } from "../billing/access";
import { organizationBilling } from "../billing/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const day = 24 * 60 * 60_000;
const alice = () => ({ userId: "alice", organizationId: f.orgA });

async function trialEndingIn(days: number, organizationId = f.orgA, now = Date.now()) {
  await f.db
    .insert(organizationBilling)
    .values({ organizationId, trialEndsAt: new Date(now + days * day) });
}

test("a locked workspace refuses its members, and billing still resolves it", async () => {
  await f.verifyEmails();
  await trialEndingIn(-1);
  const repositories = createRepositories(f.db);
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(BillingRequiredError);
  const billing = await repositories.forSession(alice(), { allowLocked: true });
  expect((await billing.billing.view()).state).toBe("locked");
  // Another workspace of the same server is not affected.
  await repositories.forSession({ userId: "outsider", organizationId: f.orgB });
});

test("a workspace without a billing row keeps only its original 14-day trial", async () => {
  await f.verifyEmails();
  const createdAt = new Date();
  await f.db.update(organization).set({ createdAt }).where(eq(organization.id, f.orgA));
  let now = createdAt.getTime();
  const repositories = createRepositories(f.db, { workspaceCacheMs: 30 * day, now: () => now });
  await repositories.forSession(alice());
  now += 14 * day;
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(BillingRequiredError);
  expect(
    await rejection(repositories.forSession({ userId: "bob", organizationId: f.orgA })),
  ).toBeInstanceOf(BillingRequiredError);
});

test("an expired workspace without a billing row is blocked before any billing read", async () => {
  await f.verifyEmails();
  await f.db
    .update(organization)
    .set({ createdAt: new Date(Date.now() - 15 * day) })
    .where(eq(organization.id, f.orgA));
  const repositories = createRepositories(f.db);
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(BillingRequiredError);
  expect(await resolveReceiver(f.db, alice())).toBeNull();
  const billing = await repositories.forSession(alice(), { allowLocked: true });
  expect((await billing.billing.view()).state).toBe("locked");
});

test("a cached workspace locks when its trial ends, without being read again", async () => {
  await f.verifyEmails();
  let now = Date.now();
  await trialEndingIn(1, f.orgA, now);
  const repositories = createRepositories(f.db, { workspaceCacheMs: 30 * day, now: () => now });
  await repositories.forSession(alice());
  now += day;
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(BillingRequiredError);
});

test("a cached locked workspace opens once the organization is forgotten after a billing change", async () => {
  await f.verifyEmails();
  await trialEndingIn(-1);
  const repositories = createRepositories(f.db, { workspaceCacheMs: 30_000 });
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(BillingRequiredError);
  await f.db
    .update(organizationBilling)
    .set({ subscriptionStatus: "active", stripeCustomerId: "cus_1", everPaid: true })
    .where(eq(organizationBilling.organizationId, f.orgA));
  // The resolution is cached: the gate still sees the old facts until a hint forgets them.
  expect(await rejection(repositories.forSession(alice()))).toBeInstanceOf(BillingRequiredError);
  repositories.forgetWorkspaces({ organizationId: f.orgA });
  await repositories.forSession(alice());
});

test.each(["present", "missing"])(
  "the agent host is refused when locked with a %s billing row",
  async (row) => {
    await f.verifyEmails();
    const { agent } = await agentWorkFixture(f);
    const repositories = createRepositories(f.db);
    await repositories.forDeviceSession(agent.identity);
    if (row === "present") await trialEndingIn(-1);
    else
      await f.db
        .update(organization)
        .set({ createdAt: new Date(Date.now() - 15 * day) })
        .where(eq(organization.id, f.orgA));
    expect(await rejection(repositories.forDeviceSession(agent.identity))).toBeInstanceOf(
      BillingRequiredError,
    );
  },
);

test("a locked workspace gets no realtime connection; the account connection stays", async () => {
  await f.verifyEmails();
  expect(await resolveReceiver(f.db, alice())).not.toBeNull();
  await trialEndingIn(-1);
  expect(await resolveReceiver(f.db, alice())).toBeNull();
  expect(await resolveReceiver(f.db, { userId: "alice", organizationId: null })).not.toBeNull();
  expect(
    await resolveReceiver(f.db, { userId: "outsider", organizationId: f.orgB }),
  ).not.toBeNull();
});

test.each(["present", "missing"])(
  "a locked workspace with a %s billing row queues no agent work",
  async (row) => {
    await f.verifyEmails();
    const { alice: owner, dm } = await agentWorkFixture(f);
    await owner.sendMessage(dm.id, "Before the lock");
    expect(await f.db.select().from(agentWorkItems)).toHaveLength(1);
    if (row === "present") await trialEndingIn(-1);
    else
      await f.db
        .update(organization)
        .set({ createdAt: new Date(Date.now() - 15 * day) })
        .where(eq(organization.id, f.orgA));
    await owner.sendMessage(dm.id, "After the lock");
    expect(await f.db.select().from(agentWorkItems)).toHaveLength(1);
  },
);
