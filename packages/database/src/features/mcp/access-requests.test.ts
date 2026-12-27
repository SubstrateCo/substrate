import { entityGrants } from "../../core/permissions/schema";
import { AccessDeniedError } from "../../errors";
import { mcpFixture } from "../../testing/agent-work/mcp";
import { dmTurn } from "../../testing/agent-work/turns";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { accessRequests } from "../access-requests/schema";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();

test.each(["interactive", "unattended"] as const)(
  "%s agents request their owner's access without reading the record and retries do not notify twice",
  async (kind) => {
    const x = await mcpFixture(f);
    const bob = await f.forSession("bob");
    const { result: project } = await bob.projects.create({ name: "Bob's private project" });
    const turn = dmTurn(x.dm.id, kind);
    const input = {
      requestId: crypto.randomUUID(),
      recordId: project.entityId,
      level: "view",
      reason: "Review the launch.",
    };
    expect(
      await rejection(x.call("get_records", { recordId: project.entityId }, turn)),
    ).toBeInstanceOf(AccessDeniedError);
    const request = await x.call("request_record_access", input, turn);
    expect(request).toEqual({ status: "pending", accessRequestId: expect.any(String) });
    expect(await x.call("request_record_access", input, turn)).toEqual(request);
    expect(await f.db.select().from(accessRequests)).toMatchObject([
      {
        requesterActorEntityId: f.alice,
        resourceEntityId: project.entityId,
      },
    ]);
    expect(await bob.feed.list()).toHaveLength(1);
    await bob.accessRequests.decide(request.accessRequestId!, "approve");
    expect((await x.call("get_records", { recordId: project.entityId }, turn)).title).toBe(
      "Bob's private project",
    );
    const grants = await f.db
      .select()
      .from(entityGrants)
      .where(eq(entityGrants.entityId, project.entityId));
    expect(grants.map((row) => row.actorEntityId).toSorted()).toEqual([f.alice, f.bob].toSorted());
    expect(grants.some((row) => row.actorEntityId === x.agent.actorId)).toBe(false);
    expect((await (await f.forSession("alice")).feed.list())[0]).toMatchObject({
      kind: "access_granted",
    });
    const granted = { ...input, requestId: crypto.randomUUID() };
    expect(await x.call("request_record_access", granted, turn)).toEqual({
      status: "already_granted",
      accessRequestId: null,
    });
    await bob.projects.revoke(project.entityId, f.alice);
    expect(await rejection(x.call("request_record_access", granted, turn))).toBeInstanceOf(
      AccessDeniedError,
    );
  },
);
