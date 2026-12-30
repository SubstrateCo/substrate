import { actors } from "../../core/actors/schema";
import { organizationApps } from "../../core/apps/schema";
import { commit } from "../../core/effects";
import { entities } from "../../core/entities/schema";
import { entityGrants } from "../../core/permissions/schema";
import { RepositoryContext } from "../../core/repository-context";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { createRepositories } from "../../repositories";
import { setupDatabase } from "../../testing/database/database";
import { recordQueries, selectsFrom } from "../../testing/queries";
import { recordFixtures } from "../../testing/records";
import { rejection } from "../../testing/rejection";
import { accountAttentionKeys } from "../attention/summary";
import { notifications } from "../notifications/schema";
import { accessRequestRepository } from "./repository";
import { accessRequests } from "./schema";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function fixture() {
  const alice = await f.forSession("alice");
  const bob = await f.forSession("bob");
  const { result: project } = await alice.projects.create({ name: "Private launch" });
  const input = {
    recordId: project.entityId,
    level: "edit" as const,
    reason: "Prepare the launch.",
  };
  const request = () => bob.accessRequests.request(input);
  return { alice, bob, project, input, request };
}

test("requests reach owners in Focus once, grant only after approval, and notify the requester", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  expect(await rejection(x.bob.projects.get(x.project.entityId))).toBeInstanceOf(AccessDeniedError);
  expect((await x.alice.focus.list()).accessRequests).toMatchObject([
    {
      id: request.accessRequestId,
      title: "Private launch",
      requesterName: "Bob",
      level: "edit",
      reason: x.input.reason,
    },
  ]);
  expect((await x.bob.focus.list()).accessRequests).toEqual([]);
  expect(await accountAttentionKeys(f.db, "alice")).toContainEqual({
    organizationId: f.orgA,
    key: `access:${request.accessRequestId}`,
  });
  expect((await x.alice.feed.list()).map((row) => row.kind)).toEqual(["access_requested"]);
  expect((await x.request()).result).toEqual(request);
  expect(await f.db.select().from(accessRequests)).toHaveLength(1);
  expect(await x.alice.feed.list()).toHaveLength(1);
  const recorded = recordQueries();
  const owner = await createRepositories(recorded.db).forSession({
    userId: "alice",
    organizationId: f.orgA,
  });
  const start = recorded.queries.length;
  const approval = await owner.accessRequests.decide(request.accessRequestId!, "approve");
  expect(approval.result.status).toBe("approved");
  expect(await f.accessLevel(f.bob, x.project.entityId)).toBe("edit");
  expect((await x.alice.focus.list()).accessRequests).toEqual([]);
  expect(await accountAttentionKeys(f.db, "alice")).not.toContainEqual({
    organizationId: f.orgA,
    key: `access:${request.accessRequestId}`,
  });
  expect(await x.bob.feed.list()).toMatchObject([
    {
      kind: "access_granted",
      entityId: x.project.entityId,
      actorName: "Alice",
      accessLevel: "edit",
    },
  ]);
  expect((await x.alice.feed.list())[0]!.readAt).not.toBeNull();
  expect((await x.request()).result).toEqual({ status: "already_granted", accessRequestId: null });
  const directGrantReads = recorded.queries.filter(
    (query, index) =>
      index >= start &&
      selectsFrom(query, "entity_grants") &&
      recorded.parameters[index]!.includes(f.bob) &&
      recorded.parameters[index]!.includes(x.project.entityId),
  );
  expect(directGrantReads.length).toBeLessThanOrEqual(1);
});

test("denial notifies without revealing the inaccessible resource and cannot be decided twice", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  await x.alice.accessRequests.decide(request.accessRequestId!, "deny");
  expect(await rejection(x.bob.projects.get(x.project.entityId))).toBeInstanceOf(AccessDeniedError);
  expect(await x.bob.feed.list()).toMatchObject([
    {
      kind: "access_denied",
      entityId: null,
      entityType: null,
      title: "a resource you can’t open",
      actorName: "Alice",
    },
  ]);
  expect(
    await rejection(x.alice.accessRequests.decide(request.accessRequestId!, "approve")),
  ).toBeInstanceOf(ConflictError);
  expect((await x.alice.focus.list()).accessRequests).toEqual([]);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.recipientActorEntityId, f.bob)),
  ).toHaveLength(1);
});

test("only a current resource owner can decide; workspace admins and other organizations cannot bypass access", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  expect(
    await rejection(x.bob.accessRequests.decide(request.accessRequestId!, "approve")),
  ).toBeInstanceOf(AccessDeniedError);
  const outsider = await f.forSession("outsider", f.orgB);
  expect(
    await rejection(outsider.accessRequests.decide(request.accessRequestId!, "approve")),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await rejection(outsider.accessRequests.request(x.input))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect(
    await rejection(x.bob.accessRequests.request({ ...x.input, recordId: crypto.randomUUID() })),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(x.bob.accessRequests.request({ ...x.input, recordId: f.alice })),
  ).toBeInstanceOf(AccessDeniedError);
  await x.alice.projects.share(x.project.entityId, f.bob, "owner");
  await x.alice.permissions.revoke({ entityId: x.project.entityId, actorEntityId: f.alice });
  // Alice is the workspace owner, but no longer owns this private resource.
  expect((await x.alice.focus.list()).accessRequests).toEqual([]);
  expect(
    await rejection(x.alice.accessRequests.decide(request.accessRequestId!, "approve")),
  ).toBeInstanceOf(AccessDeniedError);
});

test("comment requests use the sharing container's supported levels", async () => {
  const x = await fixture();
  const ctx = new RepositoryContext(f.db, { organizationId: f.orgA, actorEntityId: f.alice });
  const folder = await recordFixtures.file_folder(ctx);
  const request = (recordId: string) =>
    x.bob.accessRequests.request({ ...x.input, recordId, level: "comment" });
  expect(await rejection(request(folder.entityId))).toBeInstanceOf(ValidationError);
  expect(await x.alice.feed.list()).toEqual([]);
  const { result: task } = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Review",
  });
  const { result } = await request(task.entityId);
  await x.alice.accessRequests.decide(result.accessRequestId!, "approve");
  expect(await f.accessLevel(f.bob, x.project.entityId)).toBe("comment");
});

test("child requests resolve to the sharing container and concurrent requests make one pending row", async () => {
  const x = await fixture();
  const { result: task } = await x.alice.tasks.create({
    projectEntityId: x.project.entityId,
    title: "Ship",
  });
  const results = await Promise.all([
    x.bob.accessRequests.request({ ...x.input, recordId: task.entityId }),
    x.request(),
  ]);
  expect(results[0]!.result.accessRequestId).toBe(results[1]!.result.accessRequestId);
  expect(await f.db.select().from(accessRequests)).toMatchObject([
    {
      resourceEntityId: x.project.entityId,
      requesterActorEntityId: f.bob,
    },
  ]);
  await x.alice.accessRequests.decide(results[0]!.result.accessRequestId!, "approve");
  expect(await f.accessLevel(f.bob, task.entityId)).toBe("edit");
});

test("approval never downgrades a grant made while waiting and still sends a result", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  await x.alice.projects.share(x.project.entityId, f.bob, "owner");
  await x.alice.accessRequests.decide(request.accessRequestId!, "approve");
  expect(await f.accessLevel(f.bob, x.project.entityId)).toBe("owner");
  expect((await x.bob.feed.list())[0]).toMatchObject({ kind: "access_granted" });
  expect((await x.bob.feed.list())[0]!.accessLevel).toBe("owner");
  expect(
    await f.db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientActorEntityId, f.bob),
          eq(notifications.eventKey, `${request.accessRequestId}:decision`),
        ),
      ),
  ).toHaveLength(1);
});

test("a second request cannot change the permission level the owner is reviewing", async () => {
  const x = await fixture();
  await x.request();
  expect(
    await rejection(x.bob.accessRequests.request({ ...x.input, level: "owner" })),
  ).toBeInstanceOf(ValidationError);
  expect((await x.alice.focus.list()).accessRequests).toMatchObject([{ level: "edit" }]);
  expect(await x.alice.feed.list()).toHaveLength(1);
});

test("archived resources and disabled apps accept no requests and hide pending decisions", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  await f.db
    .update(entities)
    .set({ archivedAt: new Date() })
    .where(eq(entities.entityId, x.project.entityId));
  expect((await x.alice.focus.list()).accessRequests).toEqual([]);
  expect(await rejection(x.request())).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(x.alice.accessRequests.decide(request.accessRequestId!, "approve")),
  ).toBeInstanceOf(ValidationError);
  await f.db
    .update(entities)
    .set({ archivedAt: null })
    .where(eq(entities.entityId, x.project.entityId));
  await f.db
    .update(organizationApps)
    .set({ enabled: false })
    .where(and(eq(organizationApps.organizationId, f.orgA), eq(organizationApps.appId, "tasks")));
  expect((await x.alice.focus.list()).accessRequests).toEqual([]);
  expect(await rejection(x.request())).toBeInstanceOf(AccessDeniedError);
  expect((await f.db.select().from(accessRequests))[0]!.status).toBe("pending");
});

test("racing decisions commit one outcome and one notification", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  const results = await Promise.allSettled([
    x.alice.accessRequests.decide(request.accessRequestId!, "approve"),
    x.alice.accessRequests.decide(request.accessRequestId!, "deny"),
  ]);
  expect(results.filter((row) => row.status === "fulfilled")).toHaveLength(1);
  const [stored] = await f.db.select().from(accessRequests);
  const grants = await f.db
    .select()
    .from(entityGrants)
    .where(
      and(eq(entityGrants.entityId, x.project.entityId), eq(entityGrants.actorEntityId, f.bob)),
    );
  expect(grants.length).toBe(stored!.status === "approved" ? 1 : 0);
  expect(
    await f.db.select().from(notifications).where(eq(notifications.recipientActorEntityId, f.bob)),
  ).toHaveLength(1);
});

test("rolled-back decisions leave neither a grant nor a result notification", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  const rollback = new Error("rollback");
  expect(
    await rejection(
      commit(f.db, async (tx) => {
        await accessRequestRepository(
          new RepositoryContext(tx, {
            organizationId: f.orgA,
            actorEntityId: f.alice,
          }),
        ).decide(request.accessRequestId!, "approve");
        throw rollback;
      }),
    ),
  ).toBe(rollback);
  expect(await rejection(f.accessLevel(f.bob, x.project.entityId))).toBeInstanceOf(
    AccessDeniedError,
  );
  expect((await f.db.select().from(accessRequests))[0]!.status).toBe("pending");
  expect(await x.bob.feed.list()).toEqual([]);
});

test("owners can deny a pending request after the requester is disabled and read_at is preserved", async () => {
  const x = await fixture();
  const { result: request } = await x.request();
  const priorReadAt = new Date("2025-01-01T00:00:00.000Z");
  await f.db
    .update(notifications)
    .set({ readAt: priorReadAt })
    .where(eq(notifications.eventKey, request.accessRequestId!));
  await f.db.update(actors).set({ disabledAt: new Date() }).where(eq(actors.entityId, f.bob));
  const { result } = await x.alice.accessRequests.decide(request.accessRequestId!, "deny");
  expect(result.status).toBe("denied");
  const [saved] = await f.db
    .select({ readAt: notifications.readAt })
    .from(notifications)
    .where(eq(notifications.eventKey, request.accessRequestId!));
  expect(saved?.readAt?.toISOString()).toBe(priorReadAt.toISOString());
});
