import { recordTypesWith } from "@substrate/contracts/records";

import { organizationApps } from "../../core/apps/schema";
import { entities } from "../../core/entities/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, AppDisabledError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database";
import { mcpFixture } from "../../testing/mcp";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { dmTurn } from "../../testing/turns";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();
const ownerContext = () =>
  new RepositoryContext(f.db, {
    organizationId: f.orgA,
    actorEntityId: f.alice,
    userId: "alice",
  });

for (const type of recordTypesWith("context", "link", "target")) {
  test(`get_record resolves ${type} and preserves its typed detail`, async () => {
    const fixture = await mcpFixture(f);
    const made = await recordFixtures[type](ownerContext());
    const read = await fixture.call(
      "get_record",
      { recordId: made.entityId },
      dmTurn(fixture.dm.id),
    );
    expect(read).toMatchObject({
      recordId: made.entityId,
      type,
      title: made.title,
      archived: false,
    });
    const [entity] = await f.db.select().from(entities).where(eq(entities.entityId, made.entityId));
    expect(read.createdAt).toBe(entity!.createdAt.toISOString());
    expect(read.createdByActorEntityId).toBe(entity!.createdByActorEntityId);
    expect(read.location).toBe(
      entity!.accessEntityId === made.entityId ? null : entity!.accessEntityId,
    );
    expect(read.responsibleActorEntityId).toBe(entity!.responsibleActorEntityId);
  });
}

test("generic reads and search respect disabled apps", async () => {
  const fixture = await mcpFixture(f);
  const made = await recordFixtures.table(ownerContext());
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tables")));
  const turn = dmTurn(fixture.dm.id);
  expect(
    await rejection(fixture.call("get_record", { recordId: made.entityId }, turn)),
  ).toBeInstanceOf(AppDisabledError);
  for (const tool of ["search_names", "search_content"] as const) {
    const result = await fixture.call(tool, { query: made.title, type: "table" }, turn);
    expect(result.items).toEqual([]);
  }
});

for (const type of recordTypesWith("search", true)) {
  test(`both agent searches find ${type} through the shared search`, async () => {
    const fixture = await mcpFixture(f);
    const made = await recordFixtures[type](ownerContext());
    for (const tool of ["search_names", "search_content"] as const) {
      const result = await fixture.call(tool, { query: made.title, type }, dmTurn(fixture.dm.id));
      expect(result.items).toContainEqual(
        expect.objectContaining({
          type,
          id: made.entityId,
          title: made.title,
        }),
      );
    }
  });
}

test("related links need edit on the anchor, view on the other end, and grant no access", async () => {
  const fixture = await mcpFixture(f);
  const own = f.forActor(f.alice);
  const foreign = f.forActor(f.bob);
  const left = await own.projects.create({ name: "Editable" });
  const right = await foreign.projects.create({ name: "View only" });
  const hidden = await foreign.projects.create({ name: "Hidden" });
  await foreign.permissions.grant({
    entityId: right.entityId,
    actorEntityId: f.alice,
    level: "view",
  });
  const turn = dmTurn(fixture.dm.id);
  const pair = {
    recordId: left.entityId,
    otherRecordId: right.entityId,
    requestId: crypto.randomUUID(),
  };
  const linked = await fixture.call("link_records", pair, turn);
  const replayed = await fixture.call("link_records", pair, turn);
  expect(linked).toEqual({ linked: true });
  expect(replayed).toEqual(linked);
  const page = await fixture.call(
    "list_related",
    { recordId: left.entityId, group: "links" },
    turn,
  );
  expect(page.links?.items).toContainEqual(
    expect.objectContaining({
      entityId: right.entityId,
      relation: "related_to",
      direction: "none",
    }),
  );
  expect(
    await rejection(
      fixture.call(
        "link_records",
        {
          ...pair,
          requestId: crypto.randomUUID(),
          recordId: right.entityId,
          otherRecordId: left.entityId,
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(
      fixture.call(
        "link_records",
        {
          ...pair,
          requestId: crypto.randomUUID(),
          otherRecordId: hidden.entityId,
        },
        turn,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(fixture.call("get_record", { recordId: hidden.entityId }, turn)),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await fixture.call("unlink_records", { ...pair, requestId: crypto.randomUUID() }, turn),
  ).toEqual({ linked: false });
  expect(
    (await fixture.call("list_related", { recordId: left.entityId, group: "links" }, turn)).links
      ?.items,
  ).toEqual([]);
});

test("related cursors name their group and generic activity returns record changes", async () => {
  const fixture = await mcpFixture(f);
  const made = await recordFixtures.contact(ownerContext());
  const turn = dmTurn(fixture.dm.id);
  expect(
    await rejection(fixture.call("list_related", { recordId: made.entityId, cursor: "bad" }, turn)),
  ).toBeInstanceOf(ValidationError);
  const activity = await fixture.call("list_activity", { recordId: made.entityId }, turn);
  expect(activity.items).toContainEqual(
    expect.objectContaining({ entityId: made.entityId, action: "created" }),
  );
});
