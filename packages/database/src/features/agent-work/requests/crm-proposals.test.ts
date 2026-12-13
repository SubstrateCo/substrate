import type { WorkspaceApiRequest } from "@substrate/contracts/agent-tools/mcp";
import type { ServerToolName } from "@substrate/contracts/agent-tools/tools";
import { staleProposalError } from "@substrate/contracts/agent-work";

import { AccessDeniedError, ValidationError } from "../../../errors";
import { agentRequests, entities, entityGrants, member } from "../../../schema";
import { agentWorkFixture, ownerAgentWork } from "../../../testing/agent-work/agent-work";
import { dmTurn } from "../../../testing/agent-work/turns";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";

const f = setupDatabase();

async function proposals() {
  const fixture = await agentWorkFixture(f);
  const turn = dmTurn(fixture.dm.id);
  const propose = (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    fixture.propose(tool, { requestId: crypto.randomUUID(), ...input }, turn);
  const work = await ownerAgentWork(f.db, fixture.owner);
  const approve = async (tool: ServerToolName, input: WorkspaceApiRequest["input"]) =>
    (await work.approveProposal(await propose(tool, input))).result.outcome;
  return { ...fixture, propose, approve, work };
}

const deletedAt = async (entityId: string) =>
  (
    await f.db
      .select({ deletedAt: entities.deletedAt })
      .from(entities)
      .where(eq(entities.entityId, entityId))
  )[0]!.deletedAt;

async function interactions() {
  const ada = await f.forActor(f.alice).contacts.create({ displayName: "Ada Park" });
  return (actor: string, summary: string) =>
    f.forActor(actor).contactInteractions.createInteraction({
      participants: [ada.entityId],
      kind: "call",
      occurredAt: new Date("2026-11-12T10:00:00Z"),
      summary,
    });
}

test("an interaction is deleted only when the owner could delete it", async () => {
  const { approve, propose } = await proposals();
  const interaction = await interactions();
  const own = await interaction(f.alice, "Mine");
  const bobs = await interaction(f.bob, "Bob's");
  expect(
    await approve("delete_records", {
      recordType: "contact_interaction",
      recordIds: [own.entityId],
    }),
  ).toMatchObject({
    status: "executed",
    receipt: {
      kind: "done",
      tool: "delete_records",
    },
  });
  expect(await deletedAt(own.entityId)).not.toBeNull();
  await f.db.update(member).set({ role: "member" }).where(eq(member.userId, "alice"));
  expect(
    await rejection(
      propose("delete_records", { recordType: "contact_interaction", recordIds: [bobs.entityId] }),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(await deletedAt(bobs.entityId)).toBeNull();
});

test("a proposed deletion rejects IDs that do not match its record type", async () => {
  const { propose } = await proposals();
  const ada = await f.forActor(f.alice).contacts.create({ displayName: "Ada Park" });
  const error = await rejection(
    propose("delete_records", { recordType: "task", recordIds: [ada.entityId] }),
  );
  expect(error).toBeInstanceOf(ValidationError);
  expect(error.message).toBe("Every record ID must be a task.");
  expect(await f.db.select().from(agentRequests)).toEqual([]);
  expect(await deletedAt(ada.entityId)).toBeNull();
});

test("a proposed deal share grants access only after approval", async () => {
  const { propose, work } = await proposals();
  const alice = f.forActor(f.alice);
  const buyer = await alice.contacts.create({ displayName: "Buyer" });
  const [stage] = await alice.crm.ensurePipeline();
  const northwind = await alice.crm.createDeal({
    title: "Northwind renewal",
    contactEntityIds: [buyer.entityId],
    stageId: stage!.id,
  });
  const proposalId = await propose("share_record", {
    recordId: northwind.entityId,
    actorId: f.bob,
    level: "view",
  });
  const grants = () =>
    f.db
      .select({ level: entityGrants.level })
      .from(entityGrants)
      .where(
        and(eq(entityGrants.entityId, northwind.entityId), eq(entityGrants.actorEntityId, f.bob)),
      );
  expect(await grants()).toEqual([]);
  expect((await work.approveProposal(proposalId)).result.outcome).toMatchObject({
    status: "executed",
    result: { recordId: northwind.entityId, actorId: f.bob, level: "view" },
  });
  expect(await grants()).toEqual([{ level: "view" }]);
});

test("an approval fails when the record changed after it was proposed", async () => {
  const { propose, work } = await proposals();
  const interaction = await interactions();
  const call = await interaction(f.alice, "Intro call");
  const proposalId = await propose("delete_records", {
    recordType: "contact_interaction",
    recordIds: [call.entityId],
  });
  await f.forActor(f.alice).contactInteractions.updateInteraction(call.entityId, {
    summary: "Corrected",
  });
  expect((await work.approveProposal(proposalId)).result.outcome).toEqual({
    status: "failed",
    error: staleProposalError,
  });
  expect(await deletedAt(call.entityId)).toBeNull();
});
