import { optionalAppIds } from "@substrate/contracts/apps";
import * as schema from "@substrate/database/schema";

import { setupDatabase } from "../../../../packages/database/src/testing/database/database";
import { createE2eSeedService, signE2eSessionCookie } from "./seed-service";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function workspaceState(organizationId: string, userId: string) {
  const [organization, members, actors, apps, user, billing] = await Promise.all([
    f.db.select().from(schema.organization).where(eq(schema.organization.id, organizationId)),
    f.db.select().from(schema.member).where(eq(schema.member.organizationId, organizationId)),
    f.db.select().from(schema.actors).where(eq(schema.actors.organizationId, organizationId)),
    f.db
      .select({ appId: schema.organizationApps.appId, enabled: schema.organizationApps.enabled })
      .from(schema.organizationApps)
      .where(eq(schema.organizationApps.organizationId, organizationId)),
    f.db.select().from(schema.user).where(eq(schema.user.id, userId)),
    f.db
      .select({ organizationId: schema.organizationBilling.organizationId })
      .from(schema.organizationBilling)
      .where(eq(schema.organizationBilling.organizationId, organizationId)),
  ]);
  return { organization, members, actors, apps, user, billing };
}

test("both workspace seed paths provision an owner and actor and honor optional apps", async () => {
  const service = createE2eSeedService(f.db);
  for (const enableOptionalApps of [undefined, false]) {
    const created = await service.seedActor({
      name: "Seed owner",
      email: `${crypto.randomUUID()}@example.com`,
      password: "password",
      workspace: { name: "First", slug: crypto.randomUUID(), enableOptionalApps },
    });
    if (!created.success || !created.sessionToken) throw new Error("Seed actor failed");
    const { userId, organizationId } = created.data;
    const firstState = await workspaceState(organizationId, userId);
    expect(firstState.user).toMatchObject([{ lastOrganizationId: organizationId }]);
    const second = await service.seedWorkspace(signE2eSessionCookie(created.sessionToken), {
      name: "Second",
      slug: crypto.randomUUID(),
      enableOptionalApps,
    });
    if (!second.success || !second.sessionToken) throw new Error("Seed workspace failed");
    const secondState = await workspaceState(second.data.id, userId);
    expect(secondState.user).toMatchObject([{ lastOrganizationId: second.data.id }]);
    for (const [id, name, state] of [
      [organizationId, "First", firstState],
      [second.data.id, "Second", secondState],
    ] as const) {
      expect(state.organization).toMatchObject([{ name }]);
      expect(state.members).toMatchObject([{ userId, role: "owner" }]);
      expect(state.actors).toMatchObject([{ userId, type: "human" }]);
      expect(state.billing).toEqual([{ organizationId: id }]);
      expect(state.apps.toSorted((a, b) => a.appId.localeCompare(b.appId))).toEqual(
        enableOptionalApps === false
          ? []
          : optionalAppIds
              .map((appId) => ({ appId, enabled: true }))
              .toSorted((a, b) => a.appId.localeCompare(b.appId)),
      );
    }
    const sessions = await f.db
      .select({ activeOrganizationId: schema.session.activeOrganizationId })
      .from(schema.session)
      .where(and(eq(schema.session.userId, userId), eq(schema.session.token, second.sessionToken)));
    expect(sessions).toEqual([{ activeOrganizationId: second.data.id }]);
  }
});

test("joining an existing organization creates a member without provisioning a new workspace", async () => {
  const result = await createE2eSeedService(f.db).seedActor({
    name: "Joining user",
    email: "joining@example.com",
    password: "password",
    joinOrganizationId: f.orgA,
  });
  if (!result.success) throw new Error("Seed actor failed");
  const state = await workspaceState(f.orgA, result.data.userId);
  expect(state.members.find((member) => member.userId === result.data.userId)?.role).toBe("member");
  expect(state.actors.find((actor) => actor.userId === result.data.userId)?.type).toBe("human");
  expect(state.user).toMatchObject([{ lastOrganizationId: f.orgA }]);
  expect(await f.db.select({ id: schema.organization.id }).from(schema.organization)).toHaveLength(
    2,
  );
});
