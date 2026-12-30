import { measureDatabaseWork, readOrganizationBilling } from "@substrate/database/trusted";

import { session, user } from "../../../../../packages/database/src/core/authentication/schema";
import { readOperatorBillingAudit } from "../../../../../packages/database/src/core/billing/operator";
import { setupDatabase } from "../../../../../packages/database/src/testing/database/database";
import { withSecurityContext } from "../../shared/security/events";
import { scopeFixture } from "../../test-support";
import { createOperatorService } from "./service";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
test("directory browsing and deletion previews require MFA", async () => {
  const scope = await operator(false);
  const api = service();
  for (const result of [
    await api.lookup(scope, ""),
    await api.management.users(scope, { query: "", offset: 0, status: "all" }),
    await api.management.banImpact(scope, "bob"),
    await api.management.deletionImpact(scope, f.orgA),
    await api.management.ban(scope, "bob", {
      expectedUserId: "alice",
      confirmation: "bob@example.com",
      reason: "Closed",
    }),
    await api.management.deleteOrganization(scope, f.orgA, {
      expectedUserId: "alice",
      confirmation: "a",
      reason: "Closed",
    }),
  ])
    expect(result).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
});

test("destructive operations reject stale operators, old MFA and incorrect confirmation", async () => {
  const scope = await operator();
  const purged: string[] = [];
  const api = createOperatorService({
    db: f.db,
    publish: async (committed) => committed.result,
    organizationPurge: {
      purge: async (id) => {
        purged.push(id);
        return { objectsRemoved: false };
      },
    },
  });
  const input = { expectedUserId: "alice", confirmation: "a", reason: "Closed test workspace" };
  expect(
    await api.management.deleteOrganization(scope, f.orgA, { ...input, expectedUserId: "bob" }),
  ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(
    await api.management.deleteOrganization(scope, f.orgA, { ...input, confirmation: "b" }),
  ).toMatchObject({ success: false, error: { code: "INVALID_INPUT" } });
  await f.db
    .update(session)
    .set({ operatorMfaVerifiedAt: new Date(Date.now() - 11 * 60_000) })
    .where(eq(session.id, "operator-session"));
  expect(await api.management.deleteOrganization(scope, f.orgA, input)).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(
    await api.management.ban(scope, "bob", { ...input, confirmation: "bob@example.com" }),
  ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(purged).toEqual([]);
  await f.db
    .update(session)
    .set({ operatorMfaVerifiedAt: new Date() })
    .where(eq(session.id, "operator-session"));
  expect(await api.management.deleteOrganization(scope, f.orgA, input)).toEqual({
    success: true,
    data: { objectsRemoved: false },
  });
  expect(purged).toEqual([f.orgA]);
});

test("bans bind the operator confirmation and preserve organization memberships", async () => {
  const scope = await operator();
  const api = service();
  const input = { expectedUserId: "alice", confirmation: "bob@example.com", reason: "Closed" };
  expect(
    await api.management.ban(scope, "bob", { ...input, expectedUserId: "previous" }),
  ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(await api.management.ban(scope, "bob", input)).toEqual({ success: true, data: null });
  expect(
    await api.management.users(scope, { query: "bob", offset: 0, status: "all" }),
  ).toMatchObject({
    success: true,
    data: { users: [{ id: "bob", banned: true, memberships: [{ organizationId: f.orgA }] }] },
  });
});
test("feature flags require MFA and the expected operator, including member lookup", async () => {
  const scope = await operator(false);
  const api = service().flags;
  const denied = { success: false, error: { code: "FORBIDDEN" } };
  expect(await api.list(scope)).toMatchObject(denied);
  expect(await api.organization(scope, f.orgA)).toMatchObject(denied);
  const input = {
    expectedUserId: "alice",
    reason: "Pilot",
    change: { action: "create", name: "Timeline", description: "", defaultEnabled: false },
  } as const;
  expect(await api.write(scope, "tasks.timeline", input)).toMatchObject(denied);
  await f.db
    .update(session)
    .set({ operatorMfaVerifiedAt: new Date() })
    .where(eq(session.userId, "alice"));
  expect(
    await api.write(scope, "tasks.timeline", { ...input, expectedUserId: "bob" }),
  ).toMatchObject(denied);
  expect(await api.list(scope)).toEqual({ success: true, data: [] });
  expect(await api.write(scope, "tasks.timeline", input)).toMatchObject({ success: true });
  expect(await api.list(scope)).toMatchObject({
    success: true,
    data: [{ key: "tasks.timeline", memberCount: 0, organizationCount: 0 }],
  });
});
const service = () =>
  createOperatorService({
    db: f.db,
    publish: async (committed) => committed.result,
    organizationPurge: { purge: async () => ({ objectsRemoved: true }) },
  });

async function operator(mfa = true) {
  await f.verifyEmails();
  await f.db
    .update(user)
    .set({ role: "operator", twoFactorEnabled: true })
    .where(eq(user.id, "alice"));
  const scope = scopeFixture();
  scope.userId = "alice";
  scope.session.user.id = "alice";
  scope.session.session.token = "operator-token";
  await f.db.insert(session).values({
    id: "operator-session",
    userId: "alice",
    token: "operator-token",
    expiresAt: new Date(Date.now() + 60_000),
    operatorMfaVerifiedAt: mfa ? new Date() : null,
  });
  return scope;
}

test("an enrolled operator's pre-MFA session can read identity but not workspace metadata or mutate", async () => {
  const scope = await operator(false);
  const api = service();
  expect(await api.me(scope)).toMatchObject({ success: true, data: { mfaVerified: false } });
  expect(await api.lookup(scope, f.orgA)).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(await api.detail(scope, f.orgA)).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  expect(
    await api.change(scope, f.orgA, {
      expectedUserId: scope.userId,
      action: "comp",
      note: "Sponsor",
      until: null,
    }),
  ).toMatchObject({ success: false, error: { code: "FORBIDDEN" } });
  expect(await readOrganizationBilling(f.db, f.orgA)).toBeNull();
  expect(await readOperatorBillingAudit(f.db, f.orgA)).toEqual([]);
});

test("live role revocation and session revocation stop operator access without cache invalidation", async () => {
  const scope = await operator();
  const api = service();
  expect(await api.lookup(scope, f.orgA)).toMatchObject({ success: true });
  await f.db.update(user).set({ role: "user" }).where(eq(user.id, "alice"));
  expect(await api.lookup(scope, f.orgA)).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
  await f.db.update(user).set({ role: "operator" }).where(eq(user.id, "alice"));
  await f.db.delete(session).where(eq(session.id, "operator-session"));
  expect(await api.detail(scope, f.orgA)).toMatchObject({
    success: false,
    error: { code: "FORBIDDEN" },
  });
});

test.each([{ banned: true }, { emailVerified: false }, { twoFactorEnabled: false }])(
  "current user restrictions override an existing MFA proof: %j",
  async (change) => {
    const scope = await operator();
    await f.db.update(user).set(change).where(eq(user.id, "alice"));
    expect(await service().detail(scope, f.orgA)).toMatchObject({
      success: false,
      error: { code: "FORBIDDEN" },
    });
    expect(await readOrganizationBilling(f.db, f.orgA)).toBeNull();
  },
);

test("operator detail initializes billing once and preserves the trial on later reads", async () => {
  const scope = await operator();
  const api = service();
  expect(await readOrganizationBilling(f.db, f.orgA)).toBeNull();
  const first = await api.detail(scope, f.orgA);
  expect(first).toMatchObject({ success: true, data: { organization: { id: f.orgA } } });
  const next = await measureDatabaseWork(() => api.detail(scope, f.orgA));
  expect(next.result).toEqual(first);
  expect(next.statements).toBeLessThanOrEqual(5);
});

test("operator grants are audited with reason and before/after, then uncomp starts a fresh trial", async () => {
  const scope = await operator();
  const api = service();
  expect(
    await api.change(scope, f.orgA, {
      expectedUserId: scope.userId,
      action: "comp",
      note: "Sponsor",
      until: null,
    }),
  ).toMatchObject({ success: true, data: { billing: { state: "complimentary" } } });
  expect(
    await api.change(scope, f.orgA, {
      expectedUserId: scope.userId,
      action: "uncomp",
      note: "Sponsorship ended",
      until: null,
    }),
  ).toMatchObject({ success: true, data: { billing: { state: "trial" } } });
  const history = await readOperatorBillingAudit(f.db, f.orgA);
  expect(history).toHaveLength(2);
  expect(history[0]).toMatchObject({
    operatorUserId: "alice",
    action: "uncomp",
    reason: "Sponsorship ended",
    before: { complimentary: true },
    after: { complimentary: false },
  });
  expect(history[1]).toMatchObject({
    action: "comp",
    before: { complimentary: false },
    after: { complimentary: true },
  });
  expect(await readOrganizationBilling(f.db, f.orgB)).toBeNull();
});

test.each(["comp", "uncomp"] as const)(
  "a stale %s confirmation cannot write under another operator",
  async (action) => {
    const scope = await operator();
    expect(
      await service().change(scope, f.orgA, {
        expectedUserId: "previous-operator",
        action,
        note: "Stale confirmation",
        until: null,
      }),
    ).toMatchObject({
      success: false,
      error: { code: "FORBIDDEN", message: "The signed-in account changed." },
    });
    expect(await readOrganizationBilling(f.db, f.orgA)).toBeNull();
    expect(await readOperatorBillingAudit(f.db, f.orgA)).toEqual([]);
  },
);

test("security evidence records a committed operator change even if publication fails afterward", async () => {
  const scope = await operator();
  const lines: string[] = [];
  const api = createOperatorService({
    db: f.db,
    organizationPurge: { purge: async () => ({ objectsRemoved: true }) },
    publish: async () => {
      throw new Error("publication-secret");
    },
  });
  const result = await withSecurityContext(
    { requestId: "operator-request" },
    () =>
      api.change(scope, f.orgA, {
        expectedUserId: scope.userId,
        action: "comp",
        note: "private billing note",
        until: null,
      }),
    (line) => lines.push(line),
  );
  expect(result).toMatchObject({ success: false, error: { code: "INTERNAL_ERROR" } });
  expect(await readOrganizationBilling(f.db, f.orgA)).toMatchObject({ complimentary: true });
  expect(lines.map((line) => JSON.parse(line))).toContainEqual(
    expect.objectContaining({
      event: "operator.action",
      outcome: "success",
      operation: "billing.comp",
      requestId: "operator-request",
      userId: "alice",
      organizationId: f.orgA,
    }),
  );
  const output = lines.join("\n");
  expect(output).not.toContain("private billing note");
  expect(output).not.toContain("publication-secret");
});

test("rejected operator confirmations emit denial evidence, not successful mutations", async () => {
  const scope = await operator();
  const lines: string[] = [];
  await withSecurityContext(
    { requestId: "stale-request" },
    () =>
      service().change(scope, f.orgA, {
        expectedUserId: "previous-operator",
        action: "comp",
        note: "not stored",
        until: null,
      }),
    (line) => lines.push(line),
  );
  const events = lines.map((line) => JSON.parse(line));
  expect(events).toContainEqual(expect.objectContaining({ event: "access.denied" }));
  expect(events.some((event) => event.event === "operator.action")).toBe(false);
  expect(await readOperatorBillingAudit(f.db, f.orgA)).toEqual([]);
});
